package app.logo.g2plab

import android.content.Context
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

enum class SpliceZhBase(val label: String) {
    KOKORO("Kokoro FP32"),
    XIAOMI_SYS("小米系统 TTS")
}

sealed class SplicePart {
    data class Chinese(val text: String) : SplicePart()
    data class EnglishWord(val original: String, val cacheKey: String) : SplicePart()
    data class Pause(val durationMs: Int, val reason: String) : SplicePart()
}

data class SpliceWordLog(
    val word: String,
    val cacheHit: Boolean,
    val fetchMs: Long,
    val trimmedDurMs: Long,
    val fileBytes: Long,
    val error: String? = null
)

data class SpliceReport(
    val wavFile: File?,
    val zhBase: SpliceZhBase,
    val totalMs: Long,
    val apiFetchMs: Long,
    val zhSynthMs: Long,
    val dspMs: Long,
    val audioDurationMs: Long,
    val cacheHits: Int,
    val cacheMisses: Int,
    val totalCachedWords: Int,
    val totalCacheBytes: Long,
    val wordLogs: List<SpliceWordLog>,
    val timelineSummary: String,
    val error: String? = null
)

/**
 * Word-level pure audio caching & DSP splicing prototype:
 * 1. Splits mixed Chinese-English text into [Chinese], [EnglishWord], and [Pause] parts.
 * 2. Synthesizes Chinese spans locally (Kokoro FP32 or Xiaomi System TTS) at 1.0x baseline rate.
 * 3. Loads each English word from persistent local WAV cache (`files/word_audio_cache/stella/<word>.wav`);
 *    on cache miss, calls DeepSeek TTS once for that word and saves the WAV permanently.
 * 4. Applies energy-based silence trimming, active-speech RMS loudness matching, and click-free
 *    stitching at unified 24kHz mono WAV (playback speed is applied uniformly by ExoPlayer).
 */
class WordAudioSplicer(private val appContext: Context) {
    companion object {
        private const val TAG = "WordAudioSplicer"
        private const val TARGET_SR = 24_000
        private const val VOICE_ID = "stella"
    }

    val cacheDir: File = File(
        appContext.getExternalFilesDir(null) ?: appContext.filesDir,
        "word_audio_cache/$VOICE_ID"
    ).apply { mkdirs() }

    private val keyFile: File = File(
        appContext.getExternalFilesDir(null) ?: appContext.filesDir,
        "deepseek_key.txt"
    )

    fun cacheStats(): Pair<Int, Long> {
        val files = cacheDir.listFiles { f -> f.isFile && f.name.endsWith(".wav") } ?: emptyArray()
        return files.size to files.sumOf { it.length() }
    }

    fun clearCache(): Int {
        val files = cacheDir.listFiles { f -> f.isFile && f.name.endsWith(".wav") } ?: emptyArray()
        var removed = 0
        for (f in files) if (f.delete()) removed++
        return removed
    }

    /**
     * Tokenize mixed Chinese/English sentence into alternating parts.
     * English tokens containing letters (e.g. GEPA, SkillOpt, Fp32, Excalidraw) become [SplicePart.EnglishWord].
     * Pure punctuation between English words becomes [SplicePart.Pause] instead of sending empty text to TTS.
     */
    fun segmentText(rawText: String): List<SplicePart> {
        // Normalize path separators like apps/mobile/src/App.tsx into space-separated tokens
        val text = rawText
            .replace(Regex("([A-Za-z0-9])[/\\\\]([A-Za-z0-9])"), "$1 $2")
            .replace(Regex("([A-Za-z0-9])[/\\\\]([A-Za-z0-9])"), "$1 $2")
            .replace(Regex("([A-Za-z])\\.([A-Za-z])"), "$1 $2")
            .replace(Regex("([A-Za-z])\\.([A-Za-z])"), "$1 $2")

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
                // Pure punctuation / connectors between English words
                val pauseMs = when {
                    s.any { it in "。！？.!?" } -> 220
                    s.any { it in "，、；,;：:" } -> 105
                    else -> 35
                }
                rawParts.add(SplicePart.Pause(pauseMs, s))
            }
        }

        val tokenRegex = Regex("[A-Za-z][A-Za-z0-9_-]{0,31}")
        var cursor = 0
        for (m in tokenRegex.findAll(text)) {
            if (m.range.first > cursor) {
                zhBuf.append(text.substring(cursor, m.range.first))
            }
            val word = m.value
            // Treat 2+ char English/alphanumeric tokens (e.g., GEPA, SkillOpt, Fp32, SOP) as cached word audio
            if (word.length >= 2) {
                flushZhOrPause()
                val key = word.lowercase().replace(Regex("[^a-z0-9_-]"), "")
                rawParts.add(SplicePart.EnglishWord(word, key))
            } else {
                zhBuf.append(word)
            }
            cursor = m.range.last + 1
        }
        if (cursor < text.length) {
            zhBuf.append(text.substring(cursor))
        }
        flushZhOrPause()

        // Drop leading/trailing pauses
        val trimmed = rawParts.dropWhile { it is SplicePart.Pause }.dropLastWhile { it is SplicePart.Pause }
        return trimmed
    }

    suspend fun synthesizeSpliced(
        rawText: String,
        zhBase: SpliceZhBase,
        kokoroEngine: G2pLabEngine,
        kokoroConfig: LabConfig,
        sysTts: SystemTtsBridge,
        outFile: File
    ): SpliceReport {
        val tTotal = System.nanoTime()
        val parts = segmentText(rawText)
        if (parts.isEmpty()) {
            val (cnt, bytes) = cacheStats()
            return SpliceReport(null, zhBase, 0, 0, 0, 0, 0, 0, 0, cnt, bytes, emptyList(), "", "输入文本为空")
        }

        val apiKey = if (keyFile.exists()) keyFile.readText(Charsets.UTF_8).trim() else ""
        val wordLogs = ArrayList<SpliceWordLog>()
        var cacheHits = 0
        var cacheMisses = 0
        var apiFetchMs = 0L
        var zhSynthMs = 0L

        // Step 0: Concurrently pre-fetch any uncached unique English words (max 4 in flight)
        val distinctWords = parts.filterIsInstance<SplicePart.EnglishWord>().distinctBy { it.cacheKey }
        val fetchResults = HashMap<String, Pair<Long, String?>>() // cacheKey -> (fetchMs, err)
        val uncachedWords = distinctWords.filter { w ->
            val f = File(cacheDir, "${w.cacheKey}.wav")
            !(f.exists() && f.length() > 44L)
        }
        if (uncachedWords.isNotEmpty()) {
            val tApiBatch = System.nanoTime()
            val sem = Semaphore(4)
            val batch = coroutineScope {
                uncachedWords.map { w ->
                    async(Dispatchers.IO) {
                        sem.withPermit {
                            if (apiKey.isEmpty()) {
                                w.cacheKey to (0L to "缺少 DeepSeek Key")
                            } else {
                                val f = File(cacheDir, "${w.cacheKey}.wav")
                                val t0 = System.nanoTime()
                                val res = runCatching { fetchDeepSeekWordWav(w.original, apiKey, f) }
                                val ms = (System.nanoTime() - t0) / 1_000_000L
                                if (res.isFailure) {
                                    f.delete()
                                    w.cacheKey to (ms to (res.exceptionOrNull()?.message ?: "拉取失败"))
                                } else {
                                    w.cacheKey to (ms to null)
                                }
                            }
                        }
                    }
                }.awaitAll()
            }
            for ((k, v) in batch) fetchResults[k] = v
            apiFetchMs = (System.nanoTime() - tApiBatch) / 1_000_000L
        }

        // Step 1: Produce raw float PCM (24kHz) for every segment
        val decodedSegments = ArrayList<Pair<SplicePart, FloatArray>>()
        val zhRmsSamples = ArrayList<Float>()

        for ((idx, part) in parts.withIndex()) {
            val isLastSegment = (idx == parts.lastIndex)
            when (part) {
                is SplicePart.Pause -> {
                    val silence = FloatArray((TARGET_SR * part.durationMs) / 1000)
                    decodedSegments.add(part to silence)
                }

                is SplicePart.Chinese -> {
                    val tZh = System.nanoTime()
                    val speakableChars = part.text.count { isCjk(it) || it in '0'..'9' }
                    val dynSpeed = dynamicSpeedForChinese(kokoroConfig.playbackSpeed, speakableChars, isLastSegment)
                    val pcm24k: FloatArray? = when (zhBase) {
                        SpliceZhBase.KOKORO -> {
                            val baseCfg = kokoroConfig.copy(playbackSpeed = dynSpeed, mergeWholeSentence = true)
                            val rep = kokoroEngine.synthesizeBlocking(part.text, baseCfg)
                            rep.wavFile?.let { readWavAsFloat24k(it) }
                        }
                        SpliceZhBase.XIAOMI_SYS -> {
                            val tmp = File(appContext.cacheDir, "splice_zh_${System.nanoTime()}_$idx.wav")
                            val res = sysTts.synthesizeToWav(part.text, kokoroConfig.playbackSpeed, tmp)
                            val arr = res.wavFile?.let { readWavAsFloat24k(it) }
                            tmp.delete()
                            arr
                        }
                    }
                    zhSynthMs += (System.nanoTime() - tZh) / 1_000_000L
                    if (pcm24k != null && pcm24k.isNotEmpty()) {
                        val trimmed = if (zhBase == SpliceZhBase.KOKORO) {
                            trimChineseAdaptive(pcm24k, TARGET_SR, speakableChars, isLastSegment)
                        } else {
                            trimSilence(pcm24k, TARGET_SR, padHeadMs = 10, padTailMs = 14)
                        }
                        val rms = computeActiveRms(trimmed)
                        if (rms > 0.01f) zhRmsSamples.add(rms)
                        decodedSegments.add(part to trimmed)
                    }
                }

                is SplicePart.EnglishWord -> {
                    val wordFile = File(cacheDir, "${part.cacheKey}.wav")
                    val fetchedInfo = fetchResults[part.cacheKey]
                    val hit = (fetchedInfo == null) && wordFile.exists() && wordFile.length() > 44L
                    val fetchMs = fetchedInfo?.first ?: 0L
                    val errMsg = fetchedInfo?.second
                    if (hit) cacheHits++ else cacheMisses++

                    val rawWordPcm = if (wordFile.exists() && wordFile.length() > 44L) {
                        readWavAsFloat24k(wordFile)
                    } else null

                    if (rawWordPcm != null && rawWordPcm.isNotEmpty()) {
                        val trimmed = trimSilence(rawWordPcm, TARGET_SR, padHeadMs = 10, padTailMs = 14)
                        val durMs = trimmed.size.toLong() * 1000L / TARGET_SR
                        wordLogs.add(SpliceWordLog(part.original, hit, fetchMs, durMs, wordFile.length(), errMsg))
                        decodedSegments.add(part to trimmed)
                    } else {
                        wordLogs.add(SpliceWordLog(part.original, false, fetchMs, 0, 0, errMsg ?: "音频为空"))
                    }
                }
            }
        }

        // Step 2: DSP loudness matching + natural micro-gaps + click-free stitching
        val tDsp = System.nanoTime()
        val targetRms = if (zhRmsSamples.isNotEmpty()) {
            zhRmsSamples.average().toFloat().coerceIn(0.05f, 0.25f)
        } else 0.12f

        val stitched = stitchWithDsp(decodedSegments, targetRms)
        val durMs = writeMonoWav24k(stitched, outFile)
        val dspMs = (System.nanoTime() - tDsp) / 1_000_000L
        val totalMs = (System.nanoTime() - tTotal) / 1_000_000L
        val (cnt, bytes) = cacheStats()

        val timeline = decodedSegments.joinToString(" + ") { (part, pcm) ->
            val ms = pcm.size * 1000 / TARGET_SR
            when (part) {
                is SplicePart.Chinese -> "ZH(\"${part.text}\",${ms}ms)"
                is SplicePart.EnglishWord -> "EN[${part.original},${ms}ms]"
                is SplicePart.Pause -> "PAUSE(${ms}ms)"
            }
        }
        Log.i(TAG, "Spliced (${zhBase.label}): total=${totalMs}ms api=${apiFetchMs}ms zh=${zhSynthMs}ms dsp=${dspMs}ms dur=${durMs}ms hits=$cacheHits misses=$cacheMisses :: $timeline")

        return SpliceReport(
            wavFile = outFile,
            zhBase = zhBase,
            totalMs = totalMs,
            apiFetchMs = apiFetchMs,
            zhSynthMs = zhSynthMs,
            dspMs = dspMs,
            audioDurationMs = durMs,
            cacheHits = cacheHits,
            cacheMisses = cacheMisses,
            totalCachedWords = cnt,
            totalCacheBytes = bytes,
            wordLogs = wordLogs,
            timelineSummary = timeline
        )
    }

    private fun fetchDeepSeekWordWav(word: String, apiKey: String, destFile: File) {
        val url = URL("https://api.deepseek.com/v1/tools/tts")
        val conn = (url.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 30_000
            doOutput = true
            setRequestProperty("Authorization", "Bearer $apiKey")
            setRequestProperty("Content-Type", "application/json")
        }
        val payload = JSONObject().apply {
            put("text", word)
            put("voice_id", VOICE_ID)
            put("format", "wav")
            put("filter_markdown", false)
        }.toString()
        conn.outputStream.use { it.write(payload.toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        if (code !in 200..299) {
            val err = conn.errorStream?.bufferedReader()?.readText()?.take(200) ?: "HTTP $code"
            error("HTTP $code: $err")
        }
        val wavBytes = conn.inputStream.use { it.readBytes() }
        if (wavBytes.size <= 44) error("Empty WAV (${wavBytes.size} B)")
        // Patch streaming 0xFFFFFFFF RIFF/data headers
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
    }

    private fun readWavAsFloat24k(file: File): FloatArray {
        val bytes = file.readBytes()
        if (bytes.size <= 44) return FloatArray(0)
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val channels = bb.getShort(22).toInt().coerceAtLeast(1)
        val sr = bb.getInt(24).coerceAtLeast(8000)

        // Locate 'data' chunk robustly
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
        return if (sr == TARGET_SR) mono else resampleLinear(mono, sr, TARGET_SR)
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

    /**
     * Keep Kokoro's native user playbackSpeed (e.g. 1.25x) instead of downgrading to 1.0x,
     * and boost ultra-short Chinese fragments dynamically to eliminate StyleTTS2 drawl.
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

    /**
     * Peak-relative adaptive trimming for Kokoro Chinese segments:
     * Cuts Kokoro's breathy low-energy trailing drawl (which stays above a fixed 0.012 threshold)
     * and applies a smooth cosine fade-out so spliced transitions stay crisp without clicks.
     */
    private fun trimChineseAdaptive(
        pcm: FloatArray,
        sr: Int,
        speakableChars: Int,
        isLastSegment: Boolean
    ): FloatArray {
        if (pcm.size < 240) return pcm
        val frameSize = (sr * 5) / 1000 // 5ms frames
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

        // Apply smooth half-cosine fade-out on trimmed tail to avoid abrupt vowel cut
        val fadeOutLen = min(sliced.size / 3, (sr * (if (isLastSegment) 14 else 20)) / 1000)
        for (i in 0 until fadeOutLen) {
            val t = i.toFloat() / fadeOutLen.toFloat()
            val gain = (0.5 * (1.0 + cos(PI * t))).toFloat()
            sliced[sliced.size - fadeOutLen + i] *= gain
        }
        return sliced
    }

    private fun trimSilence(pcm: FloatArray, sr: Int, padHeadMs: Int, padTailMs: Int): FloatArray {
        if (pcm.size < 240) return pcm
        val frameSize = (sr * 5) / 1000 // 5ms frames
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

    private fun stitchWithDsp(
        segments: List<Pair<SplicePart, FloatArray>>,
        targetRms: Float
    ): FloatArray {
        val fadeSamples = (TARGET_SR * 8) / 1000 // 8ms edge fade
        val microGapSamples = (TARGET_SR * 22) / 1000 // 22ms natural transition between ZH <-> EN

        val chunks = ArrayList<FloatArray>()
        for (i in segments.indices) {
            val (part, raw) = segments[i]
            val buf = raw.copyOf()

            // Match English word loudness to the Chinese base RMS
            if (part is SplicePart.EnglishWord) {
                val rms = computeActiveRms(buf)
                if (rms > 0.008f) {
                    val gain = (targetRms / rms).coerceIn(0.55f, 1.85f)
                    for (j in buf.indices) {
                        buf[j] = (buf[j] * gain).coerceIn(-0.98f, 0.98f)
                    }
                }
            }

            // Apply smooth 8ms edge fade-in/out on non-pause speech segments to prevent clicks
            if (part !is SplicePart.Pause && buf.size > fadeSamples * 2) {
                for (j in 0 until fadeSamples) {
                    val w = j.toFloat() / fadeSamples
                    buf[j] *= w
                    buf[buf.size - 1 - j] *= w
                }
            }

            // Insert small natural transition gap when directly switching between speech segments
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

    private fun writeMonoWav24k(samples: FloatArray, file: File): Long {
        val pcm = ByteArray(samples.size * 2)
        for (i in samples.indices) {
            val s = (samples[i].coerceIn(-1f, 1f) * 32767f).toInt().coerceIn(-32768, 32767)
            pcm[i * 2] = (s and 0xFF).toByte()
            pcm[i * 2 + 1] = ((s shr 8) and 0xFF).toByte()
        }
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray())
            putInt(36 + pcm.size)
            put("WAVEfmt ".toByteArray())
            putInt(16)
            putShort(1)
            putShort(1)
            putInt(TARGET_SR)
            putInt(TARGET_SR * 2)
            putShort(2)
            putShort(16)
            put("data".toByteArray())
            putInt(pcm.size)
        }.array()
        BufferedOutputStream(FileOutputStream(file)).use { it.write(header); it.write(pcm) }
        return samples.size.toLong() * 1000L / TARGET_SR.toLong()
    }

    private fun isCjk(c: Char) = c.code in 0x4E00..0x9FFF || c.code in 0x3400..0x4DBF
}
