package app.logo.g2plab

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

data class SysTtsSynthResult(
    val wavFile: File?,
    val enginePkg: String,
    val voiceName: String,
    val isNetworkVoice: Boolean,
    val synthMs: Long,
    val audioDurationMs: Long,
    val sampleRate: Int,
    val fileBytes: Long,
    val usedDirectSpeakFallback: Boolean = false,
    val error: String? = null
)

class SystemTtsBridge(private val context: Context) {
    companion object {
        private const val TAG = "SystemTtsBridge"
    }

    private var tts: TextToSpeech? = null
    private val initDeferred = CompletableDeferred<Boolean>()
    private val pendingSynth = ConcurrentHashMap<String, CompletableDeferred<Result<Unit>>>()

    @Volatile var ready: Boolean = false
        private set
    @Volatile var defaultEnginePkg: String = ""
        private set
    @Volatile var enginesSummary: String = "未初始化"
        private set
    @Volatile var availableVoices: List<Voice> = emptyList()
        private set
    @Volatile var selectedVoiceIndex: Int = -1
        private set

    fun initAsync(onReady: (String) -> Unit) {
        if (tts != null) {
            onReady(enginesSummary)
            return
        }
        tts = TextToSpeech(context.applicationContext) { status ->
            val engine = tts
            if (status == TextToSpeech.SUCCESS && engine != null) {
                ready = true
                defaultEnginePkg = engine.defaultEngine ?: "unknown"
                val langRes = engine.setLanguage(Locale.SIMPLIFIED_CHINESE)
                val engines = runCatching { engine.engines }.getOrDefault(emptyList())
                val voices = runCatching { engine.voices?.toList().orEmpty() }.getOrDefault(emptyList())
                    .sortedWith(compareBy<Voice> { it.isNetworkConnectionRequired }.thenBy { it.locale.toString() }.thenBy { it.name })
                availableVoices = voices
                val defVoice = runCatching { engine.voice ?: engine.defaultVoice }.getOrNull()
                if (defVoice != null) {
                    selectedVoiceIndex = voices.indexOfFirst { it.name == defVoice.name }
                }

                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        Log.i(TAG, "utterance start: $utteranceId")
                    }

                    override fun onDone(utteranceId: String?) {
                        Log.i(TAG, "utterance done: $utteranceId")
                        if (utteranceId != null) {
                            pendingSynth.remove(utteranceId)?.complete(Result.success(Unit))
                        }
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) {
                        onError(utteranceId, -1)
                    }

                    override fun onError(utteranceId: String?, errorCode: Int) {
                        Log.e(TAG, "utterance error: $utteranceId code=$errorCode")
                        if (utteranceId != null) {
                            pendingSynth.remove(utteranceId)?.complete(Result.failure(RuntimeException("TTS errorCode=$errorCode")))
                        }
                    }
                })

                val engineListStr = engines.joinToString(", ") { "${it.label}(${it.name})" }
                val offlineCount = voices.count { !it.isNetworkConnectionRequired }
                val netCount = voices.count { it.isNetworkConnectionRequired }
                enginesSummary = "系统TTS ✅ $defaultEnginePkg | lang=$langRes | 引擎=[$engineListStr] | 音色=${voices.size}(离线$offlineCount/在线$netCount) | 当前=${defVoice?.name ?: "默认"}"
                Log.i(TAG, enginesSummary)
                voices.take(20).forEachIndexed { idx, v ->
                    Log.i(TAG, "Voice[$idx]: name=${v.name} locale=${v.locale} net=${v.isNetworkConnectionRequired} qual=${v.quality} lat=${v.latency}")
                }
                initDeferred.complete(true)
            } else {
                ready = false
                enginesSummary = "系统TTS ❌ 初始化失败 status=$status"
                Log.e(TAG, enginesSummary)
                initDeferred.complete(false)
            }
            onReady(enginesSummary)
        }
    }

    suspend fun awaitReady(timeoutMs: Long = 8_000L): Boolean {
        return withTimeoutOrNull(timeoutMs) { initDeferred.await() } ?: false
    }

    fun currentVoiceLabel(): String {
        val v = availableVoices.getOrNull(selectedVoiceIndex)
            ?: runCatching { tts?.voice ?: tts?.defaultVoice }.getOrNull()
        return if (v != null) {
            val tag = if (v.isNetworkConnectionRequired) "在线" else "离线"
            "${v.name} (${v.locale}, $tag)"
        } else {
            "系统默认 ($defaultEnginePkg)"
        }
    }

    fun cycleNextVoice(): String {
        val engine = tts ?: return "未就绪"
        if (availableVoices.isEmpty()) return currentVoiceLabel()
        selectedVoiceIndex = (selectedVoiceIndex + 1) % availableVoices.size
        val next = availableVoices[selectedVoiceIndex]
        runCatching { engine.voice = next }
        return currentVoiceLabel()
    }

    fun speakDirect(text: String, speed: Float): Boolean {
        val engine = tts ?: return false
        if (!ready) return false
        engine.setSpeechRate(speed.coerceIn(0.5f, 2.5f))
        val params = Bundle()
        val id = "direct_${System.currentTimeMillis()}"
        return engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, id) == TextToSpeech.SUCCESS
    }

    fun stop() {
        runCatching { tts?.stop() }
    }

    suspend fun synthesizeToWav(text: String, speed: Float, outFile: File): SysTtsSynthResult {
        val engine = tts
        if (!ready || engine == null) {
            return SysTtsSynthResult(null, defaultEnginePkg, currentVoiceLabel(), false, 0, 0, 0, 0, error = "系统 TTS 尚未初始化")
        }

        val voice = runCatching { engine.voice ?: engine.defaultVoice }.getOrNull()
        val voiceName = voice?.name ?: "default"
        val isNet = voice?.isNetworkConnectionRequired ?: false

        engine.setSpeechRate(speed.coerceIn(0.5f, 2.5f))
        val id = "synth_${System.nanoTime()}"
        val deferred = CompletableDeferred<Result<Unit>>()
        pendingSynth[id] = deferred

        val t0 = System.nanoTime()
        if (outFile.exists()) outFile.delete()
        val ret = engine.synthesizeToFile(text, Bundle(), outFile, id)
        if (ret != TextToSpeech.SUCCESS) {
            pendingSynth.remove(id)
            // Fallback to direct speak
            val spoke = speakDirect(text, speed)
            return SysTtsSynthResult(
                wavFile = null,
                enginePkg = defaultEnginePkg,
                voiceName = voiceName,
                isNetworkVoice = isNet,
                synthMs = (System.nanoTime() - t0) / 1_000_000L,
                audioDurationMs = 0,
                sampleRate = 0,
                fileBytes = 0,
                usedDirectSpeakFallback = spoke,
                error = if (spoke) null else "synthesizeToFile 返回 $ret 且 speak 失败"
            )
        }

        val waited = withTimeoutOrNull(20_000L) { deferred.await() }
        pendingSynth.remove(id)
        val synthMs = (System.nanoTime() - t0) / 1_000_000L

        if (waited == null) {
            return SysTtsSynthResult(null, defaultEnginePkg, voiceName, isNet, synthMs, 0, 0, 0, error = "系统 TTS 合成超时 (20s)")
        }
        if (waited.isFailure) {
            return SysTtsSynthResult(null, defaultEnginePkg, voiceName, isNet, synthMs, 0, 0, 0, error = waited.exceptionOrNull()?.message ?: "合成失败")
        }
        if (!outFile.exists() || outFile.length() <= 44L) {
            val spoke = speakDirect(text, speed)
            return SysTtsSynthResult(
                wavFile = null,
                enginePkg = defaultEnginePkg,
                voiceName = voiceName,
                isNetworkVoice = isNet,
                synthMs = synthMs,
                audioDurationMs = 0,
                sampleRate = 0,
                fileBytes = outFile.length(),
                usedDirectSpeakFallback = spoke,
                error = if (spoke) null else "WAV 文件为空 (${outFile.length()} B)"
            )
        }

        val (sr, durMs) = parseWavInfo(outFile)
        return SysTtsSynthResult(
            wavFile = outFile,
            enginePkg = defaultEnginePkg,
            voiceName = voiceName,
            isNetworkVoice = isNet,
            synthMs = synthMs,
            audioDurationMs = durMs,
            sampleRate = sr,
            fileBytes = outFile.length()
        )
    }

    private fun parseWavInfo(file: File): Pair<Int, Long> {
        return runCatching {
            val header = ByteArray(44)
            file.inputStream().use { it.read(header) }
            val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
            val channels = bb.getShort(22).toInt().coerceAtLeast(1)
            val sr = bb.getInt(24).coerceAtLeast(8000)
            val bits = bb.getShort(34).toInt().coerceAtLeast(8)
            val byteRate = sr * channels * (bits / 8)
            val dataBytes = (file.length() - 44L).coerceAtLeast(0L)
            val durMs = if (byteRate > 0) dataBytes * 1000L / byteRate else 0L
            sr to durMs
        }.getOrDefault(0 to 0L)
    }

    fun release() {
        runCatching {
            tts?.stop()
            tts?.shutdown()
        }
        tts = null
        ready = false
    }
}
