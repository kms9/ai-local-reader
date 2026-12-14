package app.logo.localaimdreader.tts

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

sealed class SplicePart {
    data class Chinese(val text: String) : SplicePart()
    data class EnglishWord(
        val displayWord: String,
        val promptText: String,
        val cacheKey: String
    ) : SplicePart()
    data class Pause(val durationMs: Int) : SplicePart()
}

data class WordAudioCacheEntry(
    val word: String,
    val fileName: String,
    val spokenPrompt: String,
    val voiceId: String,
    val sizeBytes: Long,
    val durationMs: Long,
    val updatedAt: Long
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "word" to word,
        "fileName" to fileName,
        "spokenPrompt" to spokenPrompt,
        "voiceId" to voiceId,
        "sizeBytes" to sizeBytes.toDouble(),
        "durationMs" to durationMs.toDouble(),
        "updatedAt" to updatedAt.toDouble()
    )
}

/**
 * Production Plan-A Word-Level Pure Audio Cache + DSP Splicer:
 * - Extracts all English words (len >= 2) and resolves them from persistent local 24kHz WAV cache
 *   (`files/word_audio_cache/<voiceId>/<key>.wav`), fetching missing words concurrently (up to 4 threads)
 *   from DeepSeek TTS (`POST /v1/tools/tts`).
 * - Synthesizes Chinese spans locally via Kokoro FP32 at native user speed (e.g. 1.25x) with Option-1
 *   anti-drawl (dynamic speed boost for 1-5 char connectors + peak-relative adaptive tail trim + cosine fade-out).
 * - Gracefully degrades any uncached word when offline or without API key back to Kokoro's built-in
 *   178k English lexicon so playback never blocks or drops words.
 */
class WordAudioCacheSplicer(private val appContext: Context) {
    companion object {
        private const val TAG = "WordAudioCacheSplicer"
        const val TARGET_SAMPLE_RATE = 24_000
        private const val DEFAULT_VOICE_ID = "stella"
        private const val TTS_ENDPOINT = "https://api.deepseek.com/v1/tools/tts"

        private val PATH_SLASH = Regex("([A-Za-z0-9])[/\\\\]([A-Za-z0-9])")
        private val DOT_BETWEEN_LETTERS = Regex("([A-Za-z])\\.([A-Za-z])")
        private val EN_WORD_REGEX = Regex("[A-Za-z][A-Za-z0-9_-]{1,31}")
        private val SHORT_PREFIX_DIGITS = Regex("^([A-Za-z]{1,4})(\\d+[A-Za-z0-9]*)$")
    }

    private val metaLock = Any()
    private val promptMetaCache = HashMap<String, String>() // fileName -> spokenPrompt
    @Volatile private var metaLoadedForVoice: String? = null

    private val fetchExecutor = Executors.newFixedThreadPool(4) { r ->
        Thread(r, "word-audio-fetch").apply { isDaemon = true }
    }

    private val cacheVersion = AtomicInteger(1)
    private val hitCounter = AtomicInteger(0)
    private val fetchCounter = AtomicInteger(0)
    private val consecutiveFetchFailures = AtomicInteger(0)
    @Volatile private var fetchBackoffUntilMs: Long = 0L

    private val statsLock = Any()
    @Volatile private var statsLoadedVoice: String? = null
    private val trackedWordCount = AtomicInteger(0)
    private val trackedWordBytes = AtomicLong(0L)

    @Volatile var enabled: Boolean = true
        private set
    @Volatile private var configuredApiKey: String = ""
    @Volatile var voiceId: String = DEFAULT_VOICE_ID
        private set
    @Volatile private var customRules: List<CustomPronunciationRule> = emptyList()

    private val extBaseDir: File
        get() = appContext.getExternalFilesDir(null) ?: appContext.filesDir

    private val fallbackKeyFile: File
        get() = File(extBaseDir, "deepseek_key.txt")

    fun cacheDir(): File = File(extBaseDir, "word_audio_cache/$voiceId").apply { mkdirs() }

    private fun metaFile(): File = File(cacheDir(), "index.json")

    private fun ensureMetaLoaded() {
        val curVoice = voiceId
        if (metaLoadedForVoice == curVoice) return
        synchronized(metaLock) {
            if (metaLoadedForVoice == curVoice) return
            promptMetaCache.clear()
            val mf = metaFile()
            if (mf.exists()) {
                runCatching {
                    val obj = JSONObject(mf.readText(Charsets.UTF_8))
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        promptMetaCache[k] = obj.optString(k, "")
                    }
                }
            }
            metaLoadedForVoice = curVoice
        }
    }

    private fun recordPromptMeta(fileName: String, spokenPrompt: String) {
        ensureMetaLoaded()
        synchronized(metaLock) {
            promptMetaCache[fileName] = spokenPrompt
            runCatching {
                val obj = JSONObject()
                for ((k, v) in promptMetaCache) obj.put(k, v)
                metaFile().writeText(obj.toString(), Charsets.UTF_8)
            }
        }
    }

    private fun removePromptMeta(fileName: String) {
        ensureMetaLoaded()
        synchronized(metaLock) {
            if (promptMetaCache.remove(fileName) != null) {
                runCatching {
                    val obj = JSONObject()
                    for ((k, v) in promptMetaCache) obj.put(k, v)
                    metaFile().writeText(obj.toString(), Charsets.UTF_8)
                }
            }
        }
    }

    /**
     * Normalize ambiguous casing on first encounter so fp32 / Fp32 / FP32 all fetch the crisp
     * uppercase form "FP32" into shared cache key `fp32.wav`.
     */
    private fun normalizePromptForDeepSeek(rawWord: String): String {
        val w = rawWord.trim()
        val m = SHORT_PREFIX_DIGITS.matchEntire(w)
        if (m != null) {
            val prefix = m.groupValues[1]
            val rest = m.groupValues[2]
            val hasVowel = prefix.lowercase().any { it in "aeiouy" }
            if (!hasVowel || prefix.length <= 2) {
                return prefix.uppercase() + rest.uppercase()
            }
        }
        return w
    }

    fun effectiveApiKey(): String {
        val k = configuredApiKey.trim()
        if (k.isNotEmpty()) return k
        val f = fallbackKeyFile
        if (f.exists()) {
            return runCatching { f.readText(Charsets.UTF_8).trim() }.getOrDefault("")
        }
        return ""
    }

    fun hasApiKey(): Boolean = effectiveApiKey().isNotEmpty()

    fun configure(enabled: Boolean, apiKey: String, voiceId: String) {
        this.enabled = enabled
        this.configuredApiKey = apiKey.trim()
        val nextVoice = voiceId.trim().ifEmpty { DEFAULT_VOICE_ID }
        if (this.voiceId != nextVoice) {
            this.voiceId = nextVoice
            statsLoadedVoice = null
        }
        consecutiveFetchFailures.set(0)
        fetchBackoffUntilMs = 0L
        cacheVersion.incrementAndGet()
    }

    fun setCustomRules(rules: List<CustomPronunciationRule>) {
        customRules = rules
            .filter { it.pattern.isNotBlank() && it.replacement.isNotBlank() }
            .sortedByDescending { it.pattern.length }
        cacheVersion.incrementAndGet()
    }

    fun signatureHash(): String {
        val rulesSig = if (customRules.isEmpty()) "0" else {
            Integer.toHexString(
                customRules.joinToString("|") { "${it.pattern}=${it.replacement}:${it.caseSensitive}" }.hashCode()
            )
        }
        return "wa:${if (enabled) 1 else 0}:$voiceId:${cacheVersion.get()}:$rulesSig"
    }

    fun wordHitsCount(): Int = hitCounter.get()
    fun wordFetchesCount(): Int = fetchCounter.get()

    private fun refreshStatsCacheIfNeeded(force: Boolean = false) {
        val curVoice = voiceId
        if (!force && statsLoadedVoice == curVoice) return
        synchronized(statsLock) {
            if (!force && statsLoadedVoice == curVoice) return
            val files = cacheDir().listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() > 44L }
                ?: emptyArray()
            trackedWordCount.set(files.size)
            trackedWordBytes.set(files.sumOf { it.length() })
            statsLoadedVoice = curVoice
        }
    }

    /** O(1) cached stats safe for Android main-thread telemetry updates. */
    fun cacheStats(): Pair<Int, Long> {
        refreshStatsCacheIfNeeded(force = false)
        return trackedWordCount.get() to trackedWordBytes.get()
    }

    fun listCachedEntries(): List<WordAudioCacheEntry> {
        ensureMetaLoaded()
        val files = cacheDir().listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() > 44L }
            ?: return emptyList()
        val curVoice = voiceId
        return files
            .sortedByDescending { it.lastModified() }
            .map { f ->
                val rawKey = f.name.removeSuffix(".wav")
                val display = rawKey.substringBefore("__")
                val prompt = synchronized(metaLock) { promptMetaCache[f.name] }
                    ?.takeIf { it.isNotBlank() } ?: display
                WordAudioCacheEntry(
                    word = display,
                    fileName = f.name,
                    spokenPrompt = prompt,
                    voiceId = curVoice,
                    sizeBytes = f.length(),
                    durationMs = WavWriter.readWavDurationMs(f),
                    updatedAt = f.lastModified()
                )
            }
    }

    fun getCachedWordFile(wordOrFileName: String): File? {
        val dir = cacheDir()
        val exact = File(dir, if (wordOrFileName.endsWith(".wav")) wordOrFileName else "${sanitizeKey(wordOrFileName)}.wav")
        if (exact.exists() && exact.length() > 44L) return exact
        val prefix = sanitizeKey(wordOrFileName)
        return dir.listFiles { f ->
            f.isFile && f.name.endsWith(".wav") &&
                (f.name == "$prefix.wav" || f.name.startsWith("${prefix}__"))
        }?.maxByOrNull { it.lastModified() }
    }

    fun deleteWord(wordOrFileName: String): Boolean {
        val dir = cacheDir()
        var deleted = false
        val exact = File(dir, if (wordOrFileName.endsWith(".wav")) wordOrFileName else "${sanitizeKey(wordOrFileName)}.wav")
        if (exact.exists() && exact.delete()) {
            removePromptMeta(exact.name)
            deleted = true
        }
        if (!wordOrFileName.endsWith(".wav")) {
            val prefix = sanitizeKey(wordOrFileName)
            dir.listFiles { f -> f.isFile && f.name.startsWith("${prefix}__") && f.name.endsWith(".wav") }
                ?.forEach {
                    if (it.delete()) {
                        removePromptMeta(it.name)
                        deleted = true
                    }
                }
        }
        if (deleted) {
            refreshStatsCacheIfNeeded(force = true)
            cacheVersion.incrementAndGet()
        }
        return deleted
    }

    fun clearAllCachedWords(): Int {
        val files = cacheDir().listFiles { f -> f.isFile && f.name.endsWith(".wav") } ?: emptyArray()
        var removed = 0
        for (f in files) if (f.delete()) removed++
        synchronized(metaLock) {
            promptMetaCache.clear()
            metaFile().delete()
        }
        synchronized(statsLock) {
            trackedWordCount.set(0)
            trackedWordBytes.set(0L)
            statsLoadedVoice = voiceId
        }
        cacheVersion.incrementAndGet()
        return removed
    }

    fun regenerateWordBlocking(word: String, promptText: String): WordAudioCacheEntry {
        val key = sanitizeKey(word)
        require(key.isNotEmpty()) { "词条为空" }
        val apiKey = effectiveApiKey()
        require(apiKey.isNotEmpty()) { "未配置 DeepSeek API Key，请先在设置中填写" }

        val targetPrompt = promptText.trim().ifEmpty { normalizePromptForDeepSeek(word) }
        // Remove stale override variants for this word
        val dir = cacheDir()
        dir.listFiles { f ->
            f.isFile && (f.name == "$key.wav" || f.name.startsWith("${key}__"))
        }?.forEach {
            it.delete()
            removePromptMeta(it.name)
        }

        val dest = File(dir, "$key.wav")
        fetchDeepSeekWordWav(targetPrompt, apiKey, dest)
        recordPromptMeta(dest.name, targetPrompt)
        refreshStatsCacheIfNeeded(force = true)
        cacheVersion.incrementAndGet()
        return WordAudioCacheEntry(
            word = key,
            fileName = dest.name,
            spokenPrompt = targetPrompt,
            voiceId = voiceId,
            sizeBytes = dest.length(),
            durationMs = WavWriter.readWavDurationMs(dest),
            updatedAt = dest.lastModified()
        )
    }

    fun previewSegmentation(rawText: String): String {
        val parts = segmentText(rawText)
        return parts.joinToString(" | ") { p ->
            when (p) {
                is SplicePart.Chinese -> "中:${p.text}"
                is SplicePart.EnglishWord -> {
                    val custom = if (p.promptText != p.displayWord) "→${p.promptText}" else ""
                    "英:${p.displayWord}$custom"
                }
                is SplicePart.Pause -> "停${p.durationMs}ms"
            }
        }
    }

    fun containsEnglishWords(rawText: String): Boolean {
        return segmentText(rawText).any { it is SplicePart.EnglishWord }
    }

    /**
     * Plan-A tokenizer:
     * 1) Applies custom pronunciation rules first (pure Chinese replacement flows into Kokoro;
     *    ASCII replacement overrides the DeepSeek prompt text for that cached word).
     * 2) Splits glued paths/dots (apps/mobile/src/App.tsx -> space separated).
     * 3) Every English word len >= 2 becomes [SplicePart.EnglishWord]; pure punctuation between
     *    English words becomes [SplicePart.Pause] instead of sending empty text to Kokoro.
     */
    fun segmentText(rawText: String): List<SplicePart> {
        if (rawText.isBlank()) return emptyList()

        // Apply pure-Chinese custom rules directly to text, and record English custom overrides by lowercase key
        var text = rawText
        val wordOverrides = HashMap<String, String>()
        for (rule in customRules) {
            val pat = rule.pattern.trim()
            val rep = rule.replacement.trim()
            val repHasAsciiLetters = rep.any { it in 'a'..'z' || it in 'A'..'Z' }
            val patIsSingleWord = pat.matches(EN_WORD_REGEX)
            if (patIsSingleWord && repHasAsciiLetters) {
                wordOverrides[pat.lowercase()] = rep
            } else {
                val escaped = Regex.escape(pat)
                val isAsciiAlnum = pat.all { it.code < 128 && (it.isLetterOrDigit() || it == '_' || it == '-') }
                val expr = if (isAsciiAlnum) "(?<![A-Za-z0-9])$escaped(?![A-Za-z0-9])" else escaped
                val opts = if (rule.caseSensitive) emptySet() else setOf(RegexOption.IGNORE_CASE)
                text = Regex(expr, opts).replace(text, Regex.escapeReplacement(rep))
            }
        }

        // Split path slashes & dots cleanly
        text = PATH_SLASH.replace(text, "$1 $2")
        text = PATH_SLASH.replace(text, "$1 $2")
        text = DOT_BETWEEN_LETTERS.replace(text, "$1 $2")
        text = DOT_BETWEEN_LETTERS.replace(text, "$1 $2")

        val rawParts = ArrayList<SplicePart>()
        val zhBuf = StringBuilder()

        fun flushZhOrPause() {
            if (zhBuf.isEmpty()) return
            val s = zhBuf.toString().trim()
            zhBuf.setLength(0)
            if (s.isEmpty()) return
            val hasSpeakable = s.any { isCjk(it) || it in '0'..'9' }
            if (hasSpeakable) {
                rawParts.add(SplicePart.Chinese(s))
            } else {
                val pauseMs = when {
                    s.any { it in "。！？.!?" } -> 220
                    s.any { it in "，、；,;：:" } -> 105
                    else -> 35
                }
                rawParts.add(SplicePart.Pause(pauseMs))
            }
        }

        var cursor = 0
        for (m in EN_WORD_REGEX.findAll(text)) {
            if (m.range.first > cursor) {
                zhBuf.append(text.substring(cursor, m.range.first))
            }
            val word = m.value
            val baseKey = sanitizeKey(word)
            if (baseKey.length >= 2) {
                flushZhOrPause()
                val overridePrompt = wordOverrides[word.lowercase()]
                val prompt = overridePrompt ?: normalizePromptForDeepSeek(word)
                val cacheKey = if (overridePrompt != null) {
                    "${baseKey}__${Integer.toHexString(overridePrompt.hashCode())}"
                } else {
                    baseKey
                }
                rawParts.add(SplicePart.EnglishWord(word, prompt, cacheKey))
            } else {
                zhBuf.append(word)
            }
            cursor = m.range.last + 1
        }
        if (cursor < text.length) {
            zhBuf.append(text.substring(cursor))
        }
        flushZhOrPause()

        return rawParts.dropWhile { it is SplicePart.Pause }.dropLastWhile { it is SplicePart.Pause }
    }

    /**
     * Synthesizes a mixed segment into 24kHz mono FloatArray PCM:
     * - Concurrently prefetches uncached English words (max 4 in flight) from DeepSeek TTS.
     * - Synthesizes Chinese spans locally via [synthChineseFn] with Option-1 anti-drawl dynamic speed & adaptive tail trim.
     * - If an English word fails to fetch (offline / no key), falls back gracefully to [synthOfflineFallbackEnFn].
     */
    fun synthesizeMixedBlocking(
        rawText: String,
        baseSpeed: Float,
        cancelled: AtomicBoolean,
        synthChineseFn: (text: String, speed: Float) -> FloatArray?,
        synthOfflineFallbackEnFn: (fallbackText: String, speed: Float) -> FloatArray?
    ): FloatArray? {
        val parts = segmentText(rawText)
        if (parts.isEmpty()) return null

        val dir = cacheDir()
        val apiKey = effectiveApiKey()

        // Step 0: Concurrently pre-fetch missing English word WAVs (bounded timeout + circuit breaker)
        val nowMs = System.currentTimeMillis()
        if (enabled && apiKey.isNotEmpty() && nowMs >= fetchBackoffUntilMs) {
            val distinctUncached = parts
                .filterIsInstance<SplicePart.EnglishWord>()
                .distinctBy { it.cacheKey }
                .filter { w ->
                    val f = File(dir, "${w.cacheKey}.wav")
                    !(f.exists() && f.length() > 44L)
                }

            if (distinctUncached.isNotEmpty() && !cancelled.get()) {
                val tasks = distinctUncached.map { w ->
                    Callable {
                        if (cancelled.get()) return@Callable false
                        val target = File(dir, "${w.cacheKey}.wav")
                        if (target.exists() && target.length() > 44L) return@Callable true
                        val tmp = File(dir, "${w.cacheKey}.${System.nanoTime()}.part")
                        runCatching {
                            fetchDeepSeekWordWav(w.promptText, apiKey, tmp)
                            if (tmp.exists() && tmp.length() > 44L) {
                                if (!tmp.renameTo(target)) {
                                    tmp.copyTo(target, overwrite = true)
                                    tmp.delete()
                                }
                                recordPromptMeta(target.name, w.promptText)
                                trackedWordCount.incrementAndGet()
                                trackedWordBytes.addAndGet(target.length())
                                fetchCounter.incrementAndGet()
                                consecutiveFetchFailures.set(0)
                                true
                            } else {
                                tmp.delete()
                                false
                            }
                        }.onFailure { e ->
                            tmp.delete()
                            val fails = consecutiveFetchFailures.incrementAndGet()
                            if (fails >= 3) {
                                fetchBackoffUntilMs = System.currentTimeMillis() + 45_000L
                            }
                            Log.w(TAG, "DeepSeek word fetch failed for '${w.displayWord}' (fails=$fails): ${e.message}")
                        }.getOrDefault(false)
                    }
                }
                val deadlineMs = System.currentTimeMillis() + 5_500L
                val futures = tasks.map { fetchExecutor.submit(it) }
                for (f in futures) {
                    if (cancelled.get()) {
                        f.cancel(true)
                        continue
                    }
                    val remaining = (deadlineMs - System.currentTimeMillis()).coerceAtLeast(1L)
                    runCatching {
                        f.get(remaining, TimeUnit.MILLISECONDS)
                    }.onFailure {
                        f.cancel(true)
                        val fails = consecutiveFetchFailures.incrementAndGet()
                        if (fails >= 3) {
                            fetchBackoffUntilMs = System.currentTimeMillis() + 45_000L
                        }
                    }
                }
            }
        }
        if (cancelled.get()) return null

        // Step 1: Assemble PCM segments
        val decodedSegments = ArrayList<Pair<SplicePart, FloatArray>>(parts.size)
        val zhRmsSamples = ArrayList<Float>()

        for ((idx, part) in parts.withIndex()) {
            if (cancelled.get()) return null
            val isLastSegment = (idx == parts.lastIndex)

            when (part) {
                is SplicePart.Pause -> {
                    decodedSegments.add(part to FloatArray((TARGET_SAMPLE_RATE * part.durationMs) / 1000))
                }

                is SplicePart.Chinese -> {
                    val speakableChars = part.text.count { isCjk(it) || it in '0'..'9' }
                    val dynSpeed = dynamicSpeedForChinese(baseSpeed, speakableChars, isLastSegment)
                    val rawPcm = synthChineseFn(part.text, dynSpeed)
                    if (rawPcm != null && rawPcm.isNotEmpty()) {
                        val trimmed = trimChineseAdaptive(rawPcm, TARGET_SAMPLE_RATE, speakableChars, isLastSegment)
                        val rms = computeActiveRms(trimmed)
                        if (rms > 0.01f) zhRmsSamples.add(rms)
                        decodedSegments.add(part to trimmed)
                    }
                }

                is SplicePart.EnglishWord -> {
                    val cachedFile = File(dir, "${part.cacheKey}.wav")
                    val cachedPcm = if (enabled && cachedFile.exists() && cachedFile.length() > 44L) {
                        hitCounter.incrementAndGet()
                        readWavAsFloat24k(cachedFile)
                    } else null

                    if (cachedPcm != null && cachedPcm.isNotEmpty()) {
                        val trimmed = trimSilenceFixed(cachedPcm, TARGET_SAMPLE_RATE, padHeadMs = 10, padTailMs = 14)
                        decodedSegments.add(part to trimmed)
                    } else {
                        // Graceful offline fallback: Kokoro built-in 178k English lexicon (minimal acronym guard)
                        val fallbackText = formatOfflineFallbackWord(part.promptText)
                        val fbPcm = synthOfflineFallbackEnFn(fallbackText, baseSpeed)
                        if (fbPcm != null && fbPcm.isNotEmpty()) {
                            val trimmed = trimSilenceFixed(fbPcm, TARGET_SAMPLE_RATE, padHeadMs = 10, padTailMs = 14)
                            decodedSegments.add(SplicePart.Chinese(fallbackText) to trimmed)
                        }
                    }
                }
            }
        }

        if (cancelled.get() || decodedSegments.isEmpty()) return null

        // Step 2: RMS loudness matching + click-free edge fades + 22ms transition micro-gaps
        val targetRms = if (zhRmsSamples.isNotEmpty()) {
            zhRmsSamples.average().toFloat().coerceIn(0.05f, 0.25f)
        } else 0.12f

        return stitchWithDsp(decodedSegments, targetRms)
    }

    /**
     * Minimal 6-line offline fallback when a word isn't cached and network/key is unavailable:
     * spell short all-uppercase acronyms (e.g. GEPA -> "g, e, p, a") so Kokoro doesn't swallow them.
     */
    private fun formatOfflineFallbackWord(word: String): String {
        val w = word.trim()
        if (w.length in 2..6 && w.all { it in 'A'..'Z' }) {
            return w.lowercase().toCharArray().joinToString(", ")
        }
        return w.lowercase()
    }

    /**
     * Option-1 anti-drawl: keep native user speed (e.g. 1.25x) and dynamically boost
     * ultra-short Chinese fragments (1-5 chars) so StyleTTS2 never stretches connectors like "和"/"在".
     */
    private fun dynamicSpeedForChinese(baseSpeed: Float, speakableChars: Int, isLastSegment: Boolean): Float {
        if (isLastSegment && speakableChars >= 3) return baseSpeed
        val factor = when {
            speakableChars <= 1 -> 1.40f
            speakableChars == 2 -> 1.22f
            speakableChars == 3 -> 1.12f
            speakableChars <= 5 -> 1.05f
            else -> 1.0f
        }
        return (baseSpeed * factor).coerceIn(0.8f, 2.0f)
    }

    private fun trimChineseAdaptive(
        pcm: FloatArray,
        sr: Int,
        speakableChars: Int,
        isLastSegment: Boolean
    ): FloatArray {
        if (pcm.size < 240) return pcm
        val frameSize = (sr * 5) / 1000
        var peakRms = 0f
        var off = 0
        while (off + frameSize <= pcm.size) {
            val r = frameRms(pcm, off, frameSize)
            if (r > peakRms) peakRms = r
            off += frameSize
        }
        if (peakRms < 0.015f) return pcm

        val headThresh = max(0.014f, peakRms * 0.08f)
        val tailRatio = when {
            isLastSegment -> 0.06f
            speakableChars <= 1 -> 0.28f
            speakableChars <= 2 -> 0.22f
            speakableChars <= 4 -> 0.16f
            else -> 0.12f
        }
        val tailThresh = max(0.018f, peakRms * tailRatio)

        var start = 0
        while (start + frameSize < pcm.size) {
            if (frameRms(pcm, start, frameSize) >= headThresh) break
            start += frameSize
        }
        var end = pcm.size
        while (end - frameSize > start) {
            if (frameRms(pcm, end - frameSize, frameSize) >= tailThresh) break
            end -= frameSize
        }
        if (end <= start) return pcm

        val padHead = (sr * 10) / 1000
        val padTailMs = if (isLastSegment) 24 else if (speakableChars <= 2) 16 else 18
        val padTail = (sr * padTailMs) / 1000
        val s = (start - padHead).coerceAtLeast(0)
        val e = (end + padTail).coerceAtMost(pcm.size)
        val sliced = pcm.copyOfRange(s, e)

        // Smooth half-cosine fade-out on trimmed tail
        val fadeOutLen = min(sliced.size / 3, (sr * (if (isLastSegment) 14 else 20)) / 1000)
        for (i in 0 until fadeOutLen) {
            val t = i.toFloat() / fadeOutLen.toFloat()
            val gain = (0.5 * (1.0 + cos(PI * t))).toFloat()
            sliced[sliced.size - fadeOutLen + i] *= gain
        }
        return sliced
    }

    private fun trimSilenceFixed(pcm: FloatArray, sr: Int, padHeadMs: Int, padTailMs: Int): FloatArray {
        if (pcm.size < 240) return pcm
        val frameSize = (sr * 5) / 1000
        val thresh = 0.012f
        var start = 0
        while (start + frameSize < pcm.size) {
            if (frameRms(pcm, start, frameSize) >= thresh) break
            start += frameSize
        }
        var end = pcm.size
        while (end - frameSize > start) {
            if (frameRms(pcm, end - frameSize, frameSize) >= thresh) break
            end -= frameSize
        }
        if (end <= start) return pcm
        val padHead = (sr * padHeadMs) / 1000
        val padTail = (sr * padTailMs) / 1000
        val s = (start - padHead).coerceAtLeast(0)
        val e = (end + padTail).coerceAtMost(pcm.size)
        return pcm.copyOfRange(s, e)
    }

    private fun stitchWithDsp(
        segments: List<Pair<SplicePart, FloatArray>>,
        targetRms: Float
    ): FloatArray {
        val fadeSamples = (TARGET_SAMPLE_RATE * 8) / 1000
        val microGapSamples = (TARGET_SAMPLE_RATE * 22) / 1000

        val chunks = ArrayList<FloatArray>(segments.size * 2)
        for (i in segments.indices) {
            val (part, raw) = segments[i]
            val buf = raw.copyOf()

            if (part is SplicePart.EnglishWord) {
                val rms = computeActiveRms(buf)
                if (rms > 0.008f) {
                    val gain = (targetRms / rms).coerceIn(0.55f, 1.85f)
                    for (j in buf.indices) {
                        buf[j] = (buf[j] * gain).coerceIn(-0.98f, 0.98f)
                    }
                }
            }

            if (part !is SplicePart.Pause && buf.size > fadeSamples * 2) {
                for (j in 0 until fadeSamples) {
                    val w = j.toFloat() / fadeSamples
                    buf[j] *= w
                    buf[buf.size - 1 - j] *= w
                }
            }

            if (i > 0 && part !is SplicePart.Pause && segments[i - 1].first !is SplicePart.Pause) {
                chunks.add(FloatArray(microGapSamples))
            }
            chunks.add(buf)
        }

        val totalLen = chunks.sumOf { it.size }
        val out = FloatArray(totalLen)
        var offset = 0
        for (c in chunks) {
            System.arraycopy(c, 0, out, offset, c.size)
            offset += c.size
        }
        return out
    }

    private fun fetchDeepSeekWordWav(promptText: String, apiKey: String, destFile: File) {
        val url = URL(TTS_ENDPOINT)
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 3_500
            readTimeout = 5_000
            doOutput = true
            setRequestProperty("Authorization", "Bearer $apiKey")
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            val payload = JSONObject().apply {
                put("text", promptText)
                put("voice_id", voiceId)
                put("format", "wav")
                put("filter_markdown", false)
            }.toString()
            conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val err = conn.errorStream?.bufferedReader()?.readText()?.take(180) ?: "HTTP $code"
                error("HTTP $code: $err")
            }
            val wavBytes = conn.inputStream.use { it.readBytes() }
            if (wavBytes.size <= 44) error("空音频 (${wavBytes.size} B)")
            // Patch streaming 0xFFFFFFFF RIFF/data sizes so ExoPlayer & readers parse duration cleanly
            if (wavBytes[0] == 'R'.code.toByte() && wavBytes[1] == 'I'.code.toByte()) {
                val riffSize = wavBytes.size - 8
                wavBytes[4] = (riffSize and 0xFF).toByte()
                wavBytes[5] = ((riffSize shr 8) and 0xFF).toByte()
                wavBytes[6] = ((riffSize shr 16) and 0xFF).toByte()
                wavBytes[7] = ((riffSize shr 24) and 0xFF).toByte()
                val dataSize = wavBytes.size - 44
                wavBytes[40] = (dataSize and 0xFF).toByte()
                wavBytes[41] = ((dataSize shr 8) and 0xFF).toByte()
                wavBytes[42] = ((dataSize shr 16) and 0xFF).toByte()
                wavBytes[43] = ((dataSize shr 24) and 0xFF).toByte()
            }
            destFile.writeBytes(wavBytes)
        } finally {
            conn.disconnect()
        }
    }

    private fun readWavAsFloat24k(file: File): FloatArray {
        val bytes = file.readBytes()
        if (bytes.size <= 44) return FloatArray(0)
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val channels = bb.getShort(22).toInt().coerceAtLeast(1)
        val sr = bb.getInt(24).coerceAtLeast(8000)

        var pos = 12
        var dataStart = 44
        var dataLen = bytes.size - 44
        while (pos + 8 <= bytes.size) {
            val id = String(bytes, pos, 4, Charsets.US_ASCII)
            val sz = bb.getInt(pos + 4)
            if (id == "data") {
                dataStart = pos + 8
                dataLen = if (sz > 0 && dataStart + sz <= bytes.size) sz else bytes.size - dataStart
                break
            }
            if (sz <= 0) break
            pos += 8 + sz
        }

        val sampleCount = dataLen / (2 * channels)
        val mono = FloatArray(sampleCount)
        var off = dataStart
        for (i in 0 until sampleCount) {
            var sum = 0f
            for (ch in 0 until channels) {
                val lo = bytes[off].toInt() and 0xFF
                val hi = bytes[off + 1].toInt()
                val s = (hi shl 8) or lo
                sum += s / 32768f
                off += 2
            }
            mono[i] = sum / channels
        }
        return if (sr == TARGET_SAMPLE_RATE) mono else resampleLinear(mono, sr, TARGET_SAMPLE_RATE)
    }

    private fun resampleLinear(src: FloatArray, srcSr: Int, dstSr: Int): FloatArray {
        if (src.isEmpty() || srcSr == dstSr) return src
        val dstLen = ((src.size.toLong() * dstSr) / srcSr).toInt().coerceAtLeast(1)
        val out = FloatArray(dstLen)
        val ratio = srcSr.toDouble() / dstSr.toDouble()
        val last = src.size - 1
        for (i in 0 until dstLen) {
            val pos = i * ratio
            val idx = pos.toInt().coerceAtMost(last)
            val next = (idx + 1).coerceAtMost(last)
            val frac = (pos - idx).toFloat()
            out[i] = src[idx] * (1f - frac) + src[next] * frac
        }
        return out
    }

    private fun frameRms(pcm: FloatArray, offset: Int, len: Int): Float {
        var sumSq = 0.0
        val end = min(pcm.size, offset + len)
        for (i in offset until end) {
            val v = pcm[i].toDouble()
            sumSq += v * v
        }
        return sqrt(sumSq / max(1, end - offset)).toFloat()
    }

    private fun computeActiveRms(pcm: FloatArray): Float {
        var sumSq = 0.0
        var count = 0
        for (v in pcm) {
            if (abs(v) > 0.015f) {
                sumSq += v.toDouble() * v.toDouble()
                count++
            }
        }
        return if (count > 0) sqrt(sumSq / count).toFloat() else 0f
    }

    private fun sanitizeKey(raw: String): String =
        raw.trim().lowercase().replace(Regex("[^a-z0-9_-]"), "")

    private fun isCjk(c: Char) = c.code in 0x4E00..0x9FFF || c.code in 0x3400..0x4DBF

    fun shutdown() {
        fetchExecutor.shutdownNow()
    }
}
