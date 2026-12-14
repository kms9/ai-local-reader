package app.logo.localaimdreader.tts

import android.content.Context
import android.util.Log
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlin.math.min

data class TextSegment(
    val index: Int,
    val text: String,
    val startOffset: Int,
    val endOffset: Int,
    val domainIndex: Int = index
)

object SegmentChunker {
    private val strongBreaks = setOf('。', '！', '？', '!', '?', '\n')
    private val semiBreaks = setOf('；', ';')
    private val weakBreaks = setOf('，', '：', '、', ',', ':')

    fun chunk(
        rawText: String,
        firstSegmentMaxChars: Int = 32,
        regularMaxChars: Int = 68,
        hardMaxChars: Int = 96
    ): List<TextSegment> {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return emptyList()

        val result = ArrayList<TextSegment>(maxOf(8, trimmed.length / 60))
        val len = trimmed.length
        var pos = 0

        while (pos < len) {
            while (pos < len && trimmed[pos].isWhitespace()) pos++
            if (pos >= len) break

            val isFirst = result.isEmpty()
            val targetMax = if (isFirst) firstSegmentMaxChars else regularMaxChars
            val hardMax = if (isFirst) firstSegmentMaxChars + 16 else hardMaxChars

            val end = findBestCut(trimmed, pos, targetMax, hardMax, preferWeakForFirst = isFirst)
            val slice = trimmed.substring(pos, end).trim()
            if (slice.isNotEmpty()) {
                result.add(TextSegment(result.size, slice, pos, end))
            }
            pos = end
        }
        return result
    }

    private fun findBestCut(
        text: String,
        start: Int,
        targetMax: Int,
        hardMax: Int,
        preferWeakForFirst: Boolean
    ): Int {
        val len = text.length
        if (start + targetMax >= len) return len

        val searchLimit = minOf(len, start + hardMax)
        val softLimit = minOf(len, start + targetMax)
        val minLen = if (preferWeakForFirst) 12 else 22

        var lastStrong = -1
        var lastSemi = -1
        var lastWeak = -1
        var lastSpace = -1

        for (i in start until searchLimit) {
            val c = text[i]
            val dist = i - start + 1
            val isSentenceDot = c == '.' && (i + 1 >= len || text[i + 1].isWhitespace())

            if (c in strongBreaks || isSentenceDot) {
                if (dist >= minLen) {
                    lastStrong = i + 1
                    if (dist >= targetMax * 2 / 3) return lastStrong
                }
            } else if (c in semiBreaks) {
                if (dist >= minLen) {
                    lastSemi = i + 1
                    if (preferWeakForFirst && dist >= 16) return lastSemi
                }
            } else if (c in weakBreaks) {
                if (dist >= minLen) {
                    lastWeak = i + 1
                    if (preferWeakForFirst && dist >= 16) return lastWeak
                }
            } else if (c == ' ') {
                if (dist >= minLen) lastSpace = i + 1
            }

            if (i + 1 >= softLimit) {
                if (lastStrong != -1) return lastStrong
                if (lastSemi != -1) return lastSemi
            }
        }

        if (lastStrong != -1) return lastStrong
        if (lastSemi != -1) return lastSemi
        if (lastWeak != -1) return lastWeak
        if (lastSpace != -1) return lastSpace
        return minOf(len, start + targetMax)
    }
}

object WavWriter {
    fun writeMonoWav(samples: FloatArray, sampleRate: Int, targetTmpFile: File): Long {
        targetTmpFile.parentFile?.mkdirs()

        val fadeSamples = min(samples.size / 4, (sampleRate * 0.004f).toInt().coerceAtLeast(1))
        val pcmDataBytes = samples.size.toLong() * 2L
        val pcmBytes = ByteArray(samples.size * 2)

        for (i in samples.indices) {
            var v = samples[i].coerceIn(-1.0f, 1.0f)
            if (i < fadeSamples) {
                v *= (i.toFloat() / fadeSamples)
            } else if (i >= samples.size - fadeSamples) {
                v *= ((samples.size - 1 - i).toFloat() / fadeSamples)
            }
            val s = (v * 32767.0f).toInt()
            pcmBytes[i * 2] = (s and 0xFF).toByte()
            pcmBytes[i * 2 + 1] = ((s ushr 8) and 0xFF).toByte()
        }

        val header = buildWavHeader(pcmDataBytes, sampleRate)
        BufferedOutputStream(FileOutputStream(targetTmpFile), 32 * 1024).use { out ->
            out.write(header)
            out.write(pcmBytes)
            out.flush()
        }
        return (samples.size.toLong() * 1000L) / sampleRate.toLong()
    }

    fun readWavDurationMs(wavFile: File): Long {
        if (!wavFile.exists() || wavFile.length() <= 44L) return 0L
        val header = ByteArray(44)
        wavFile.inputStream().use { fis ->
            if (fis.read(header) < 44) return 0L
        }
        val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        val sampleRate = bb.getInt(24)
        val dataBytes = bb.getInt(40).toLong() and 0xFFFFFFFFL
        if (sampleRate <= 0) return 0L
        return ((dataBytes / 2L) * 1000L) / sampleRate.toLong()
    }

    fun isValidWav(wavFile: File): Boolean {
        if (!wavFile.exists() || wavFile.length() <= 44L) return false
        val header = ByteArray(12)
        wavFile.inputStream().use { fis ->
            if (fis.read(header) < 12) return false
        }
        val riff = String(header, 0, 4, Charsets.US_ASCII)
        val wave = String(header, 8, 4, Charsets.US_ASCII)
        return riff == "RIFF" && wave == "WAVE"
    }

    private fun buildWavHeader(pcmDataBytes: Long, sampleRate: Int): ByteArray {
        val byteRate = sampleRate * 2
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt((36 + pcmDataBytes).toInt())
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16)
            putShort(1)
            putShort(1)
            putInt(sampleRate)
            putInt(byteRate)
            putShort(2)
            putShort(16)
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(pcmDataBytes.toInt())
        }.array()
    }
}

class EphemeralWavCache(
    baseDir: File,
    private val maxBytes: Long = 1024L * 1024L * 1024L // 1 GB LRU cache
) {
    private val cacheDir = File(baseDir, "ephemeral_wav_cache").apply { mkdirs() }
    private val tmpDir = File(baseDir, "tmp").apply { mkdirs() }
    private val protectedFiles = ConcurrentHashMap.newKeySet<String>()
    private val trackedSizes = ConcurrentHashMap<String, Long>()
    private val cachedTotalBytes = AtomicLong(0L)
    @Volatile private var sizeIndexInitialized = false

    init {
        cleanupOrphanTmpFiles()
    }

    private fun ensureSizeIndexInitialized() {
        if (sizeIndexInitialized) return
        synchronized(this) {
            if (sizeIndexInitialized) return
            var total = 0L
            cacheDir.listFiles()?.forEach { f ->
                if (f.isFile && f.name.endsWith(".wav")) {
                    val len = f.length()
                    trackedSizes[f.name] = len
                    total += len
                }
            }
            cachedTotalBytes.set(total)
            sizeIndexInitialized = true
        }
    }

    fun cleanupOrphanTmpFiles() {
        tmpDir.listFiles()?.forEach { file ->
            if (file.name.endsWith(".part")) file.delete()
        }
    }

    fun computeKey(
        modelId: String,
        speakerId: Int,
        ttsSpeed: Float,
        text: String,
        pipelineSig: String = ""
    ): String {
        val payload = "v7|$pipelineSig|$modelId|$speakerId|${"%.2f".format(ttsSpeed)}|$text"
        val digest = MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun getCachedFile(key: String): File? {
        ensureSizeIndexInitialized()
        val file = File(cacheDir, "$key.wav")
        if (WavWriter.isValidWav(file)) {
            file.setLastModified(System.currentTimeMillis())
            return file
        }
        return null
    }

    fun createTempPartFile(): File = File(tmpDir, "${UUID.randomUUID()}.part")

    fun commitAtomically(tmpPartFile: File, key: String): File {
        ensureSizeIndexInitialized()
        require(WavWriter.isValidWav(tmpPartFile)) { "Invalid WAV tmp file" }
        val target = File(cacheDir, "$key.wav")
        if (target.exists() && WavWriter.isValidWav(target)) {
            tmpPartFile.delete()
            target.setLastModified(System.currentTimeMillis())
            return target
        }
        if (target.exists()) {
            val oldLen = trackedSizes.remove(target.name) ?: target.length()
            if (target.delete()) {
                cachedTotalBytes.addAndGet(-oldLen)
            }
        }
        if (!tmpPartFile.renameTo(target)) {
            tmpPartFile.copyTo(target, overwrite = true)
            tmpPartFile.delete()
        }
        target.setLastModified(System.currentTimeMillis())
        val newLen = target.length()
        val prevLen = trackedSizes.put(target.name, newLen) ?: 0L
        cachedTotalBytes.addAndGet(newLen - prevLen)
        if (cachedTotalBytes.get() > maxBytes) {
            evictIfNeeded()
        }
        return target
    }

    fun protect(file: File) {
        protectedFiles.add(file.name)
    }

    fun unprotect(fileName: String) {
        protectedFiles.remove(fileName)
    }

    fun clearProtection() {
        protectedFiles.clear()
    }

    /** O(1) lock-free size lookup safe for Android main-thread telemetry. */
    fun totalSizeBytes(): Long {
        if (!sizeIndexInitialized) ensureSizeIndexInitialized()
        return cachedTotalBytes.get().coerceAtLeast(0L)
    }

    fun clearAll() {
        cacheDir.listFiles()?.forEach { it.delete() }
        trackedSizes.clear()
        cachedTotalBytes.set(0L)
        sizeIndexInitialized = true
        protectedFiles.clear()
        cleanupOrphanTmpFiles()
    }

    private fun evictIfNeeded() {
        val files = cacheDir.listFiles()?.filter { it.isFile && it.name.endsWith(".wav") } ?: return
        var total = files.sumOf { it.length() }
        if (total <= maxBytes) {
            cachedTotalBytes.set(total)
            return
        }

        for (file in files.sortedBy { it.lastModified() }) {
            if (total <= maxBytes * 85 / 100) break
            if (file.name in protectedFiles) continue
            val len = file.length()
            if (file.delete()) {
                trackedSizes.remove(file.name)
                total -= len
            }
        }
        cachedTotalBytes.set(total.coerceAtLeast(0L))
    }
}

enum class TtsModelKind(val id: String) {
    KOKORO_V1_1_FP32("kokoro-fp32-multi-lang-v1_1");

    companion object {
        fun fromId(@Suppress("UNUSED_PARAMETER") id: String?): TtsModelKind = KOKORO_V1_1_FP32
    }
}

data class SynthesisResult(
    val wavFile: File,
    val sampleRate: Int,
    val audioDurationMs: Long,
    val elapsedMs: Long,
    val rtf: Float,
    val cacheHit: Boolean
)

data class CustomPronunciationRule(
    val pattern: String,
    val replacement: String,
    val caseSensitive: Boolean = true
)

/**
 * Streamlined single-model offline TTS engine:
 * - Chinese & pure offline fallback: Kokoro v1.1 FP32 (sherpa-onnx 2.0.4, Apache-2.0, CPU 6T, 1.25x native speed).
 * - English words (Plan A): persistent pure-audio word WAV cache + DSP splicing via [WordAudioCacheSplicer].
 * - Zero OpenPhonemizer JNI, zero CMUdict diff, zero DP/CamelCase G2P heuristics, zero Matcha, zero GPL.
 */
class SherpaTtsEngine(
    private val appContext: Context,
    val modelsRootDir: File,
    private val wavCache: EphemeralWavCache
) {
    companion object {
        private const val TAG = "SherpaTtsEngine"
        private val MERGE_SENTENCE_EXTRA = mapOf(
            "min_words_in_sentence" to "300",
            "max_words_in_sentence" to "500"
        )
    }

    val inferenceExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "local-reader-tts-cpu").apply {
            priority = Thread.NORM_PRIORITY + 1
        }
    }

    val wordSplicer = WordAudioCacheSplicer(appContext)

    private var tts: OfflineTts? = null
    private var loadedThreads: Int = -1
    @Volatile var lastModelLoadMs: Long = 0L
        private set
    @Volatile var currentSampleRate: Int = WordAudioCacheSplicer.TARGET_SAMPLE_RATE
        private set

    fun setCustomPronunciations(rules: List<CustomPronunciationRule>) {
        wordSplicer.setCustomRules(rules)
    }

    fun setWordAudioConfig(enabled: Boolean, apiKey: String, voiceId: String) {
        wordSplicer.configure(enabled, apiKey, voiceId)
    }

    fun previewSanitizedText(text: String): String {
        return wordSplicer.previewSegmentation(text)
    }

    fun isKokoroAvailable(): Boolean = File(modelsRootDir, "kokoro-int8-multi-lang-v1_1/model.onnx").exists()

    fun isLoaded(numThreads: Int): Boolean {
        return tts != null && loadedThreads == numThreads
    }

    fun ensureLoadedBlocking(numThreads: Int) {
        if (isLoaded(numThreads)) return
        releaseBlocking()

        val t0 = System.nanoTime()
        val config = buildKokoroConfig(numThreads)
        val instance = OfflineTts(assetManager = null, config = config)
        tts = instance
        loadedThreads = numThreads
        currentSampleRate = instance.sampleRate()
        lastModelLoadMs = (System.nanoTime() - t0) / 1_000_000L
        Log.i(
            TAG,
            "Loaded Kokoro FP32 in ${lastModelLoadMs}ms (sr=$currentSampleRate, threads=$numThreads, wordCache=${wordSplicer.cacheStats().first} words)"
        )
    }

    fun synthesizeSegmentBlocking(
        numThreads: Int,
        speakerId: Int,
        ttsSpeed: Float,
        text: String,
        cancelled: AtomicBoolean
    ): SynthesisResult? {
        if (cancelled.get()) return null
        ensureLoadedBlocking(numThreads)
        if (cancelled.get()) return null

        val key = wavCache.computeKey(
            modelId = TtsModelKind.KOKORO_V1_1_FP32.id,
            speakerId = speakerId,
            ttsSpeed = ttsSpeed,
            text = text,
            pipelineSig = wordSplicer.signatureHash()
        )
        wavCache.getCachedFile(key)?.let { cached ->
            val durMs = WavWriter.readWavDurationMs(cached)
            return SynthesisResult(cached, currentSampleRate, durMs, 0L, 0f, cacheHit = true)
        }

        val engine = tts ?: return null
        val sampleRate = engine.sampleRate()
        val t0 = System.nanoTime()

        val pcm: FloatArray? = if (wordSplicer.enabled && wordSplicer.containsEnglishWords(text)) {
            wordSplicer.synthesizeMixedBlocking(
                rawText = text,
                baseSpeed = ttsSpeed,
                cancelled = cancelled,
                synthChineseFn = { zhText, dynSpeed ->
                    runKokoroBlocking(engine, zhText, speakerId, dynSpeed, cancelled)
                },
                synthOfflineFallbackEnFn = { enFallback, speed ->
                    runKokoroBlocking(engine, enFallback, speakerId, speed, cancelled)
                }
            )
        } else {
            runKokoroBlocking(engine, text, speakerId, ttsSpeed, cancelled)
        }

        if (cancelled.get() || pcm == null || pcm.isEmpty()) return null

        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
        val tmpFile = wavCache.createTempPartFile()
        val audioDurationMs = try {
            WavWriter.writeMonoWav(pcm, sampleRate, tmpFile)
        } catch (e: Exception) {
            tmpFile.delete()
            throw e
        }

        val finalWav = wavCache.commitAtomically(tmpFile, key)
        val rtf = if (audioDurationMs > 0L) elapsedMs.toFloat() / audioDurationMs.toFloat() else 0f
        return SynthesisResult(finalWav, sampleRate, audioDurationMs, elapsedMs, rtf, cacheHit = false)
    }

    private fun runKokoroBlocking(
        engine: OfflineTts,
        text: String,
        speakerId: Int,
        speed: Float,
        cancelled: AtomicBoolean
    ): FloatArray? {
        if (text.isBlank() || cancelled.get()) return null
        val collected = ArrayList<FloatArray>()
        var totalSamples = 0
        val genCfg = GenerationConfig(
            sid = speakerId,
            speed = speed,
            extra = MERGE_SENTENCE_EXTRA
        )
        engine.generateWithConfigAndCallback(text = text, config = genCfg) { chunk ->
            if (cancelled.get()) return@generateWithConfigAndCallback 0
            if (chunk.isNotEmpty()) {
                collected.add(chunk.copyOf())
                totalSamples += chunk.size
            }
            1
        }
        if (cancelled.get() || totalSamples == 0) return null
        val merged = FloatArray(totalSamples)
        var offset = 0
        for (part in collected) {
            System.arraycopy(part, 0, merged, offset, part.size)
            offset += part.size
        }
        return merged
    }

    fun releaseBlocking() {
        tts?.let { runCatching { it.release() } }
        tts = null
        loadedThreads = -1
    }

    fun shutdown() {
        wordSplicer.shutdown()
        inferenceExecutor.execute {
            releaseBlocking()
        }
        inferenceExecutor.shutdown()
    }

    private fun buildKokoroConfig(numThreads: Int): OfflineTtsConfig {
        val dir = File(modelsRootDir, "kokoro-int8-multi-lang-v1_1")
        val modelFile = File(dir, "model.onnx")
        require(modelFile.exists()) { "缺少 Kokoro FP32 模型: ${modelFile.absolutePath}" }
        val fsts = listOf("date-zh.fst", "number-zh.fst", "phone-zh.fst")
            .map { File(dir, it) }.filter { it.exists() }.joinToString(",") { it.absolutePath }
        val lexicons = listOf(
            File(dir, "lexicon-us-en.txt"),
            File(dir, "lexicon-zh.txt")
        ).filter { it.exists() }.joinToString(",") { it.absolutePath }

        return OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                kokoro = OfflineTtsKokoroModelConfig(
                    model = modelFile.absolutePath,
                    voices = File(dir, "voices.bin").absolutePath,
                    tokens = File(dir, "tokens.txt").absolutePath,
                    dataDir = "",
                    lexicon = lexicons,
                    lang = "",
                    dictDir = File(dir, "dict").absolutePath,
                    lengthScale = 1.0f
                ),
                numThreads = numThreads,
                debug = false,
                provider = "cpu"
            ),
            ruleFsts = fsts,
            maxNumSentences = 1
        )
    }
}
