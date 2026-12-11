package app.logo.localaimdreader.tts

import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class LocalMediaTtsModule : Module() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var moduleScope: CoroutineScope? = null
    private var collectJob: Job? = null

    private fun coordinator(): SlidingWindowTtsCoordinator {
        val ctx = appContext.reactContext
            ?: throw IllegalStateException("React context unavailable")
        return ReaderMediaSessionService.getOrCreateCoordinator(ctx)
    }

    override fun definition() = ModuleDefinition {
        Name("LocalMediaTts")

        Events("onTelemetry")

        OnCreate {
            val ctx = appContext.reactContext ?: return@OnCreate
            val coord = ReaderMediaSessionService.getOrCreateCoordinator(ctx)
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
            moduleScope = scope
            collectJob = scope.launch {
                coord.state.collectLatest { st ->
                    sendEvent("onTelemetry", st.toMap())
                }
            }
        }

        OnDestroy {
            collectJob?.cancel()
            moduleScope?.cancel()
            collectJob = null
            moduleScope = null
        }

        Function("ping") {
            "LocalMediaTts:ok:sherpa-2.0.4:media3-session"
        }

        Function("getTelemetry") {
            val coord = coordinator()
            coord.refreshAvailability()
            coord.state.value.toMap()
        }

        Function("setCustomPronunciations") { rawRules: List<Map<String, Any?>> ->
            val coord = coordinator()
            val parsed = rawRules.mapNotNull { m ->
                val pattern = (m["pattern"] as? String)?.trim() ?: return@mapNotNull null
                val replacement = (m["replacement"] as? String)?.trim() ?: return@mapNotNull null
                if (pattern.isEmpty() || replacement.isEmpty()) return@mapNotNull null
                val caseSensitive = (m["caseSensitive"] as? Boolean) ?: true
                CustomPronunciationRule(pattern, replacement, caseSensitive)
            }
            coord.setCustomPronunciations(parsed)
        }

        Function("previewSanitizedText") { text: String ->
            coordinator().previewSanitizedText(text)
        }

        Function("setWordAudioConfig") { enabled: Boolean, apiKey: String, voiceId: String ->
            coordinator().setWordAudioConfig(enabled, apiKey, voiceId)
        }

        Function("listWordAudioCache") {
            coordinator().listWordAudioCache().map { it.toMap() }
        }

        AsyncFunction("regenerateWordAudio") { word: String, promptText: String ->
            val coord = coordinator()
            coord.regenerateWordAudioBlocking(word, promptText).toMap()
        }

        Function("deleteWordAudio") { wordOrFileName: String ->
            coordinator().deleteWordAudio(wordOrFileName)
        }

        Function("clearWordAudioCache") {
            coordinator().clearWordAudioCache()
        }

        Function("auditionWordAudio") { wordOrFileName: String ->
            val coord = coordinator()
            mainHandler.post { coord.auditionWordAudio(wordOrFileName) }
            true
        }

        AsyncFunction("warmup") { modelId: String, numThreads: Int ->
            val coord = coordinator()
            kotlinx.coroutines.runBlocking {
                coord.warmup(modelId, numThreads).toMap()
            }
        }

        AsyncFunction("startStreaming") { options: Map<String, Any?> ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            ReaderMediaSessionService.ensureServiceStarted(ctx)
            val coord = coordinator()

            val rawText = (options["rawText"] as? String) ?: ""
            val modelId = (options["modelId"] as? String) ?: TtsModelKind.KOKORO_V1_1_FP32.id
            val numThreads = (options["numThreads"] as? Number)?.toInt() ?: 6
            val speakerId = (options["speakerId"] as? Number)?.toInt() ?: 45
            val playbackSpeed = (options["playbackSpeed"] as? Number)?.toFloat() ?: 1.25f
            val nativeSpeedMode = (options["nativeSpeedMode"] as? Boolean) ?: true
            val startSegmentIndex = (options["startSegmentIndex"] as? Number)?.toInt() ?: 0
            val title = (options["title"] as? String) ?: "Local AI MD Reader"

            mainHandler.post {
                coord.startStreaming(
                    rawText = rawText,
                    modelId = modelId,
                    numThreads = numThreads,
                    speakerId = speakerId,
                    playbackSpeed = playbackSpeed,
                    nativeSpeedMode = nativeSpeedMode,
                    startSegmentIndex = startSegmentIndex,
                    title = title
                )
            }
        }

        AsyncFunction("startStreamingSegments") { options: Map<String, Any?> ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            ReaderMediaSessionService.ensureServiceStarted(ctx)
            val coord = coordinator()

            val rawList = options["segments"] as? List<*> ?: emptyList<Any>()
            val parsedSegments = ArrayList<DomainSegmentInput>(rawList.size)
            for (entry in rawList) {
                val map = entry as? Map<*, *> ?: continue
                val idx = (map["index"] as? Number)?.toInt() ?: continue
                val txt = (map["text"] as? String) ?: continue
                if (txt.isNotBlank()) {
                    parsedSegments.add(DomainSegmentInput(idx, txt))
                }
            }

            val totalSegments = (options["totalSegments"] as? Number)?.toInt() ?: parsedSegments.size
            val totalChars = (options["totalChars"] as? Number)?.toInt() ?: 0
            val modelId = (options["modelId"] as? String) ?: TtsModelKind.KOKORO_V1_1_FP32.id
            val numThreads = (options["numThreads"] as? Number)?.toInt() ?: 6
            val speakerId = (options["speakerId"] as? Number)?.toInt() ?: 45
            val playbackSpeed = (options["playbackSpeed"] as? Number)?.toFloat() ?: 1.25f
            val nativeSpeedMode = (options["nativeSpeedMode"] as? Boolean) ?: true
            val startSegmentIndex = (options["startSegmentIndex"] as? Number)?.toInt() ?: 0
            val title = (options["title"] as? String) ?: "Local AI MD Reader"

            mainHandler.post {
                coord.startStreamingSegments(
                    domainSegments = parsedSegments,
                    totalSegments = totalSegments,
                    totalChars = totalChars,
                    modelId = modelId,
                    numThreads = numThreads,
                    speakerId = speakerId,
                    playbackSpeed = playbackSpeed,
                    nativeSpeedMode = nativeSpeedMode,
                    startDomainSegmentIndex = startSegmentIndex,
                    title = title
                )
            }
        }

        AsyncFunction("playExternalAudio") { options: Map<String, Any?> ->
            val ctx = appContext.reactContext
                ?: throw IllegalStateException("React context unavailable")
            ReaderMediaSessionService.ensureServiceStarted(ctx)
            val coord = coordinator()

            val uri = (options["uri"] as? String) ?: ""
            val title = (options["title"] as? String) ?: "本地音频"
            val startPositionMs = (options["startPositionMs"] as? Number)?.toLong() ?: 0L
            val playbackSpeed = (options["playbackSpeed"] as? Number)?.toFloat() ?: 1.0f

            mainHandler.post {
                coord.playExternalAudio(
                    uriStr = uri,
                    title = title,
                    startPositionMs = startPositionMs,
                    playbackSpeed = playbackSpeed
                )
            }
        }

        Function("seekExternalAudio") { positionMs: Double ->
            val coord = coordinator()
            mainHandler.post { coord.seekExternalAudio(positionMs.toLong()) }
        }

        Function("seekByDeltaMs") { deltaMs: Double ->
            val coord = coordinator()
            mainHandler.post { coord.seekByDeltaMs(deltaMs.toLong()) }
        }

        Function("togglePauseResume") {
            val coord = coordinator()
            mainHandler.post { coord.togglePauseResume() }
        }

        Function("stop") {
            val coord = coordinator()
            mainHandler.post { coord.stop() }
        }

        Function("skipNext") {
            val coord = coordinator()
            mainHandler.post { coord.skipNext() }
        }

        Function("skipPrev") {
            val coord = coordinator()
            mainHandler.post { coord.skipPrev() }
        }

        Function("jumpToSegment") { index: Int ->
            val coord = coordinator()
            mainHandler.post { coord.jumpToSegment(index) }
        }

        Function("setPlaybackSpeed") { speed: Double ->
            val coord = coordinator()
            mainHandler.post { coord.setPlaybackSpeed(speed.toFloat()) }
        }

        Function("setSleepTimer") { mode: String, durationMinutes: Int ->
            val coord = coordinator()
            mainHandler.post { coord.setSleepTimer(mode, durationMinutes) }
        }

        Function("cancelSleepTimer") {
            val coord = coordinator()
            mainHandler.post { coord.cancelSleepTimer() }
        }

        Function("clearCache") {
            val coord = coordinator()
            mainHandler.post { coord.clearCache() }
        }
    }
}
