package app.localaireader.ttsdemo.engine

import android.util.Log
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsMatchaModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

enum class TtsModelKind(val id: String, val displayName: String) {
    KOKORO_V1_1_FP32("kokoro-fp32-multi-lang-v1_1", "Kokoro FP32 (24kHz · 默认主力)"),
    MATCHA_ZH_EN("matcha-icefall-zh-en", "Matcha Zh-En (16kHz · 极速备选)")
}

data class VoicePreset(
    val speakerId: Int,
    val label: String
)

data class SynthesisResult(
    val wavFile: File,
    val sampleRate: Int,
    val audioDurationMs: Long,
    val elapsedMs: Long,
    val rtf: Float,
    val cacheHit: Boolean
)

/**
 * Single-thread isolated wrapper around sherpa-onnx 2.0.4 OfflineTts (100% GPL-free).
 * - Dedicated single-thread executor guarantees thread affinity and zero concurrent JNI calls.
 * - Dynamically reads tts.sampleRate() (never hardcodes sample rate).
 * - Supports cooperative cancellation per segment.
 */
class SherpaTtsEngine(
    private val modelsRootDir: File,
    private val wavCache: EphemeralWavCache
) {
    companion object {
        private const val TAG = "SherpaTtsEngine"

        val KOKORO_VOICES = listOf(
            VoicePreset(45, "45 · 中文女声(清澈 zf_043)"),
            VoicePreset(3, "3 · 中文女声(温柔 zf_001)"),
            VoicePreset(18, "18 · 中文女声(知性 zf_016)"),
            VoicePreset(50, "50 · 中文女声(播客 zf_048)"),
            VoicePreset(60, "60 · 中文男声(沉稳 zm_003)"),
            VoicePreset(75, "75 · 中文男声(自然 zm_018)"),
            VoicePreset(90, "90 · 中文男声(磁性 zm_033)"),
            VoicePreset(0, "0 · 英文女声(美式 af)")
        )

        val MATCHA_VOICES = listOf(
            VoicePreset(0, "0 · Matcha 默认中英双语女声")
        )
    }

    val inferenceExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "sherpa-tts-inference").apply {
            priority = Thread.NORM_PRIORITY + 1
        }
    }

    private var tts: OfflineTts? = null
    private var loadedModel: TtsModelKind? = null
    private var loadedThreads: Int = -1
    private var loadedProvider: String = ""
    @Volatile var lastModelLoadMs: Long = 0L
        private set
    @Volatile var currentSampleRate: Int = 24000
        private set

    fun isLoaded(modelKind: TtsModelKind, numThreads: Int): Boolean {
        return tts != null && loadedModel == modelKind && loadedThreads == numThreads
    }

    fun ensureLoadedBlocking(modelKind: TtsModelKind, numThreads: Int, provider: String = "cpu") {
        if (tts != null && loadedModel == modelKind && loadedThreads == numThreads && loadedProvider == provider) {
            return
        }
        releaseBlocking()

        val t0 = System.nanoTime()
        val config = buildConfig(modelKind, numThreads, provider)
        Log.i(TAG, "Loading model=${modelKind.id}, threads=$numThreads, provider=$provider")
        val instance = OfflineTts(assetManager = null, config = config)
        tts = instance
        loadedModel = modelKind
        loadedThreads = numThreads
        loadedProvider = provider
        currentSampleRate = instance.sampleRate()
        lastModelLoadMs = (System.nanoTime() - t0) / 1_000_000L
        Log.i(TAG, "Loaded ${modelKind.id} in ${lastModelLoadMs}ms, sampleRate=$currentSampleRate, speakers=${instance.numSpeakers()}")
    }

    fun synthesizeSegmentBlocking(
        modelKind: TtsModelKind,
        numThreads: Int,
        provider: String,
        speakerId: Int,
        ttsSpeed: Float,
        text: String,
        cancelled: AtomicBoolean
    ): SynthesisResult? {
        if (cancelled.get()) return null

        val key = wavCache.computeKey(modelKind.id, speakerId, ttsSpeed, text)
        wavCache.getCachedFile(key)?.let { cached ->
            val durMs = WavWriter.readWavDurationMs(cached)
            return SynthesisResult(
                wavFile = cached,
                sampleRate = currentSampleRate,
                audioDurationMs = durMs,
                elapsedMs = 0L,
                rtf = 0f,
                cacheHit = true
            )
        }

        ensureLoadedBlocking(modelKind, numThreads, provider)
        if (cancelled.get()) return null

        val engine = tts ?: return null
        val sampleRate = engine.sampleRate()
        val t0 = System.nanoTime()
        val collected = ArrayList<FloatArray>()
        var totalSamples = 0

        engine.generateWithCallback(text = text, sid = speakerId, speed = ttsSpeed) { chunk ->
            if (cancelled.get()) {
                return@generateWithCallback 0
            }
            if (chunk.isNotEmpty()) {
                collected.add(chunk.copyOf())
                totalSamples += chunk.size
            }
            1
        }

        if (cancelled.get() || totalSamples == 0) {
            return null
        }

        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L
        val merged = FloatArray(totalSamples)
        var offset = 0
        for (part in collected) {
            System.arraycopy(part, 0, merged, offset, part.size)
            offset += part.size
        }

        val tmpFile = wavCache.createTempPartFile()
        val audioDurationMs = try {
            WavWriter.writeMonoWav(merged, sampleRate, tmpFile)
        } catch (e: Exception) {
            tmpFile.delete()
            throw e
        }

        val finalWav = wavCache.commitAtomically(tmpFile, key)
        val rtf = if (audioDurationMs > 0) elapsedMs.toFloat() / audioDurationMs.toFloat() else 0f

        Log.i(
            TAG,
            "Synth [${modelKind.id}] len=${text.length}ch -> ${audioDurationMs}ms audio in ${elapsedMs}ms (RTF=${"%.2f".format(rtf)})"
        )
        return SynthesisResult(
            wavFile = finalWav,
            sampleRate = sampleRate,
            audioDurationMs = audioDurationMs,
            elapsedMs = elapsedMs,
            rtf = rtf,
            cacheHit = false
        )
    }

    fun releaseBlocking() {
        tts?.let {
            runCatching { it.release() }
        }
        tts = null
        loadedModel = null
        loadedThreads = -1
        loadedProvider = ""
    }

    fun shutdown() {
        inferenceExecutor.execute { releaseBlocking() }
        inferenceExecutor.shutdown()
    }

    private fun buildConfig(modelKind: TtsModelKind, numThreads: Int, provider: String): OfflineTtsConfig {
        return when (modelKind) {
            TtsModelKind.KOKORO_V1_1_FP32 -> {
                val dir = File(modelsRootDir, "kokoro-int8-multi-lang-v1_1")
                val modelFile = File(dir, "model.onnx")
                require(modelFile.exists()) {
                    "缺少 Kokoro FP32 模型文件: ${modelFile.absolutePath}"
                }
                val fsts = listOf("date-zh.fst", "number-zh.fst", "phone-zh.fst")
                    .map { File(dir, it) }
                    .filter { it.exists() }
                    .joinToString(",") { it.absolutePath }

                OfflineTtsConfig(
                    model = OfflineTtsModelConfig(
                        kokoro = OfflineTtsKokoroModelConfig(
                            model = modelFile.absolutePath,
                            voices = File(dir, "voices.bin").absolutePath,
                            tokens = File(dir, "tokens.txt").absolutePath,
                            dataDir = "", // 100% GPL-free in sherpa-onnx 2.0.4!
                            lexicon = "${File(dir, "lexicon-us-en.txt").absolutePath},${File(dir, "lexicon-zh.txt").absolutePath}",
                            lang = "",
                            dictDir = File(dir, "dict").absolutePath,
                            lengthScale = 1.0f
                        ),
                        numThreads = numThreads,
                        debug = false,
                        provider = provider
                    ),
                    ruleFsts = fsts,
                    maxNumSentences = 1
                )
            }

            TtsModelKind.MATCHA_ZH_EN -> {
                val dir = File(modelsRootDir, "matcha-icefall-zh-en")
                val kokoroDictDir = File(modelsRootDir, "kokoro-int8-multi-lang-v1_1/dict")
                val vocoder = File(modelsRootDir, "vocos-16khz-univ.onnx")
                val mergedLexicon = File(dir, "lexicon-zh-en.txt").let {
                    if (it.exists()) it else File(dir, "lexicon.txt")
                }
                require(File(dir, "model-steps-3.onnx").exists() && vocoder.exists()) {
                    "缺少 Matcha 模型或 Vocoder 文件: ${dir.absolutePath}"
                }
                val fsts = listOf("date-zh.fst", "number-zh.fst", "phone-zh.fst")
                    .map { File(dir, it) }
                    .filter { it.exists() }
                    .joinToString(",") { it.absolutePath }

                OfflineTtsConfig(
                    model = OfflineTtsModelConfig(
                        matcha = OfflineTtsMatchaModelConfig(
                            acousticModel = File(dir, "model-steps-3.onnx").absolutePath,
                            vocoder = vocoder.absolutePath,
                            lexicon = mergedLexicon.absolutePath,
                            tokens = File(dir, "tokens.txt").absolutePath,
                            dataDir = "", // 100% GPL-free via merged zh+en lexicon!
                            dictDir = if (kokoroDictDir.exists()) kokoroDictDir.absolutePath else "",
                            noiseScale = 0.667f,
                            lengthScale = 1.0f
                        ),
                        numThreads = numThreads,
                        debug = false,
                        provider = provider
                    ),
                    ruleFsts = fsts,
                    maxNumSentences = 1
                )
            }
        }
    }
}
