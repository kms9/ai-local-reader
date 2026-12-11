package app.localaireader.ttsdemo.engine

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

enum class PlayUiStatus(val label: String) {
    IDLE("待机"),
    WARMING_UP("后台预热模型中..."),
    READY("模型已预热就绪"),
    LOADING_MODEL("加载模型中..."),
    BUFFERING("合成缓冲中..."),
    PLAYING("流式播放中"),
    PAUSED("已暂停"),
    COMPLETED("播放完成"),
    ERROR("出错")
}

data class TelemetryState(
    val status: PlayUiStatus = PlayUiStatus.IDLE,
    val modelKind: TtsModelKind = TtsModelKind.KOKORO_V1_1_FP32,
    val numThreads: Int = 6,
    val provider: String = "cpu",
    val speakerId: Int = 45,
    val playbackSpeed: Float = 1.25f,
    val nativeSpeedMode: Boolean = true,
    val sampleRate: Int = 24000,
    val modelLoadMs: Long = 0L,
    val firstAudioLatencyMs: Long = 0L,
    val currentSegmentIndex: Int = 0,
    val totalSegments: Int = 0,
    val totalChars: Int = 0,
    val queuedUpToSegment: Int = -1,
    val bufferedAheadSegments: Int = 0,
    val lastSegmentRtf: Float = 0f,
    val avgRtf: Float = 0f,
    val cacheHits: Int = 0,
    val synthCount: Int = 0,
    val cacheSizeMb: Float = 0f,
    val currentSegmentText: String = "",
    val errorMessage: String? = null
)

/**
 * Layer 2 & 3 of the 3-layer anti-stutter architecture:
 * - Decoupled Producer (single-thread sherpa-onnx) + Consumer (AndroidX Media3 ExoPlayer).
 * - Bounded sliding lookahead window (maxPrefetchAhead = 4 segments) for O(1) 100k-char book playback.
 * - Real-time pitch-preserved speed via Media3 PlaybackParameters (zero re-synthesis).
 * - Ephemeral 150 MB LRU WAV cache for instant rewind / repeat without permanent bloat.
 */
class SlidingWindowTtsCoordinator(
    context: Context,
    private val modelsRootDir: File,
    cacheBaseDir: File,
    private val maxPrefetchAhead: Int = 6
) {
    companion object {
        private const val TAG = "SlidingWindowTts"
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val wavCache = EphemeralWavCache(cacheBaseDir)
    private val engine = SherpaTtsEngine(modelsRootDir, wavCache)
    private val inferenceDispatcher = engine.inferenceExecutor.asCoroutineDispatcher()

    private val exoPlayer: ExoPlayer = ExoPlayer.Builder(context.applicationContext)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                .build(),
            /* handleAudioFocus = */ true
        )
        .setHandleAudioBecomingNoisy(true)
        .build()

    private val _state = MutableStateFlow(TelemetryState())
    val state: StateFlow<TelemetryState> = _state.asStateFlow()

    private var segments: List<TextSegment> = emptyList()
    private var windowStartIndex: Int = 0
    @Volatile private var currentPlayingSegmentIndex: Int = 0
    private var queuedCountInPlayer: Int = 0
    private var allSegmentsQueued: Boolean = false
    private var waitingForNextSegment: Boolean = false
    private var userPaused: Boolean = false

    private var producerJob: Job? = null
    private var warmupJob: Job? = null
    private var currentCancelFlag = AtomicBoolean(false)
    private var windowWakeSignal = Channel<Unit>(Channel.CONFLATED)

    private var sessionStartNano: Long = 0L
    private var firstAudioRecorded: Boolean = false
    private var playbackStartedForWindow: Boolean = false
    private var bufferedInitialAudioMs: Long = 0L
    private var activeSynthSpeed: Float = 1.0f
    private var totalSynthElapsedMs: Long = 0L
    private var totalSynthAudioMs: Long = 0L

    init {
        exoPlayer.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                val playerIdx = exoPlayer.currentMediaItemIndex
                if (playerIdx >= 0) {
                    val segIdx = windowStartIndex + playerIdx
                    currentPlayingSegmentIndex = segIdx
                    windowWakeSignal.trySend(Unit)
                    updateCurrentSegmentUi(segIdx)
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                when (playbackState) {
                    Player.STATE_READY -> {
                        if (exoPlayer.playWhenReady && !userPaused) {
                            _state.update { it.copy(status = PlayUiStatus.PLAYING) }
                        } else if (userPaused) {
                            _state.update { it.copy(status = PlayUiStatus.PAUSED) }
                        }
                    }
                    Player.STATE_BUFFERING -> {
                        if (!userPaused) {
                            _state.update { it.copy(status = PlayUiStatus.BUFFERING) }
                        }
                    }
                    Player.STATE_ENDED -> {
                        if (allSegmentsQueued) {
                            _state.update {
                                it.copy(
                                    status = PlayUiStatus.COMPLETED,
                                    bufferedAheadSegments = 0
                                )
                            }
                        } else if (!userPaused) {
                            // Producer is still working; never falsely report ENDED!
                            waitingForNextSegment = true
                            _state.update {
                                it.copy(
                                    status = PlayUiStatus.BUFFERING,
                                    bufferedAheadSegments = 0
                                )
                            }
                            windowWakeSignal.trySend(Unit)
                        }
                    }
                    else -> Unit
                }
            }
        })
    }

    /**
     * Async app-launch model preloading: loads default model on dedicated inference thread
     * immediately after UI mounts so first playback has 0ms model-load wait (~1s time-to-first-audio).
     */
    fun warmup(modelKind: TtsModelKind, numThreads: Int) {
        if (producerJob?.isActive == true) return
        warmupJob?.cancel()
        _state.update {
            it.copy(
                status = PlayUiStatus.WARMING_UP,
                modelKind = modelKind,
                numThreads = numThreads,
                errorMessage = null
            )
        }
        warmupJob = scope.launch {
            try {
                withContext(inferenceDispatcher) {
                    engine.ensureLoadedBlocking(modelKind, numThreads, "cpu")
                }
                if (producerJob?.isActive != true) {
                    _state.update {
                        it.copy(
                            status = PlayUiStatus.READY,
                            modelKind = modelKind,
                            numThreads = numThreads,
                            sampleRate = engine.currentSampleRate,
                            modelLoadMs = engine.lastModelLoadMs,
                            cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
                        )
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Warmup failed", e)
                _state.update {
                    it.copy(status = PlayUiStatus.ERROR, errorMessage = "预热失败: ${e.message}")
                }
            }
        }
    }

    /**
     * Memory guardrail: release native model if OS signals low memory while idle.
     */
    fun releaseModelIfIdle() {
        if (producerJob?.isActive == true || exoPlayer.isPlaying) return
        warmupJob?.cancel()
        scope.launch {
            withContext(inferenceDispatcher) {
                engine.releaseBlocking()
            }
            _state.update { it.copy(status = PlayUiStatus.IDLE, modelLoadMs = 0L) }
        }
    }

    fun setPlaybackSpeed(speed: Float) {
        val clamped = speed.coerceIn(0.5f, 2.5f)
        val effectivePlayerSpeed = (clamped / activeSynthSpeed).coerceIn(0.5f, 2.5f)
        exoPlayer.setPlaybackParameters(PlaybackParameters(effectivePlayerSpeed, 1.0f))
        _state.update { it.copy(playbackSpeed = clamped) }
    }

    fun startStreaming(
        rawText: String,
        modelKind: TtsModelKind,
        numThreads: Int,
        provider: String,
        speakerId: Int,
        playbackSpeed: Float,
        nativeSpeedMode: Boolean = true,
        startSegmentIndex: Int = 0
    ) {
        stopInternal(resetToIdle = false)

        val chunked = SegmentChunker.chunk(rawText)
        if (chunked.isEmpty()) {
            _state.update { it.copy(status = PlayUiStatus.ERROR, errorMessage = "请输入待朗读文本") }
            return
        }

        segments = chunked
        val clampedStart = startSegmentIndex.coerceIn(0, chunked.lastIndex)
        startWindowFrom(
            startIdx = clampedStart,
            totalChars = rawText.length,
            modelKind = modelKind,
            numThreads = numThreads,
            provider = provider,
            speakerId = speakerId,
            playbackSpeed = playbackSpeed,
            nativeSpeedMode = nativeSpeedMode
        )
    }

    fun jumpToSegment(targetSegmentIndex: Int) {
        if (segments.isEmpty()) return
        val clamped = targetSegmentIndex.coerceIn(0, segments.lastIndex)

        // Fast path: already queued in ExoPlayer window -> instant seek!
        val playerIdx = clamped - windowStartIndex
        if (playerIdx in 0 until exoPlayer.mediaItemCount) {
            userPaused = false
            exoPlayer.seekTo(playerIdx, 0L)
            exoPlayer.playWhenReady = true
            if (exoPlayer.playbackState == Player.STATE_ENDED || exoPlayer.playbackState == Player.STATE_IDLE) {
                exoPlayer.prepare()
            }
            exoPlayer.play()
            currentPlayingSegmentIndex = clamped
            windowWakeSignal.trySend(Unit)
            updateCurrentSegmentUi(clamped)
            return
        }

        // Far jump (e.g., jump to segment #800 in a 100k-char book) -> shift sliding window!
        val cur = _state.value
        stopInternal(resetToIdle = false)
        startWindowFrom(
            startIdx = clamped,
            totalChars = cur.totalChars,
            modelKind = cur.modelKind,
            numThreads = cur.numThreads,
            provider = cur.provider,
            speakerId = cur.speakerId,
            playbackSpeed = cur.playbackSpeed,
            nativeSpeedMode = cur.nativeSpeedMode
        )
    }

    fun skipNext() = jumpToSegment(currentPlayingSegmentIndex + 1)
    fun skipPrev() = jumpToSegment(currentPlayingSegmentIndex - 1)

    fun togglePauseResume() {
        if (exoPlayer.isPlaying) {
            userPaused = true
            exoPlayer.pause()
            _state.update { it.copy(status = PlayUiStatus.PAUSED) }
        } else if (exoPlayer.mediaItemCount > 0) {
            userPaused = false
            exoPlayer.play()
            _state.update { it.copy(status = PlayUiStatus.PLAYING) }
        }
    }

    fun stop() {
        stopInternal(resetToIdle = true)
    }

    fun clearCache() {
        wavCache.clearAll()
        _state.update { it.copy(cacheSizeMb = 0f, cacheHits = 0) }
    }

    fun release() {
        stopInternal(resetToIdle = true)
        exoPlayer.release()
        engine.shutdown()
        scope.cancel()
    }

    private fun startWindowFrom(
        startIdx: Int,
        totalChars: Int,
        modelKind: TtsModelKind,
        numThreads: Int,
        provider: String,
        speakerId: Int,
        playbackSpeed: Float,
        nativeSpeedMode: Boolean
    ) {
        windowStartIndex = startIdx
        currentPlayingSegmentIndex = startIdx
        queuedCountInPlayer = 0
        allSegmentsQueued = false
        waitingForNextSegment = false
        userPaused = false
        firstAudioRecorded = false
        playbackStartedForWindow = false
        bufferedInitialAudioMs = 0L
        totalSynthElapsedMs = 0L
        totalSynthAudioMs = 0L
        sessionStartNano = System.nanoTime()

        val ttsSynthSpeed = if (nativeSpeedMode) playbackSpeed else 1.0f
        activeSynthSpeed = ttsSynthSpeed
        val playerSpeed = if (nativeSpeedMode) 1.0f else playbackSpeed

        val cancelFlag = AtomicBoolean(false)
        currentCancelFlag = cancelFlag
        windowWakeSignal = Channel(Channel.CONFLATED)
        wavCache.clearProtection()

        exoPlayer.setPlaybackParameters(PlaybackParameters(playerSpeed, 1.0f))

        val alreadyHot = engine.isLoaded(modelKind, numThreads)
        _state.update {
            TelemetryState(
                status = if (alreadyHot) PlayUiStatus.BUFFERING else PlayUiStatus.LOADING_MODEL,
                modelKind = modelKind,
                numThreads = numThreads,
                provider = provider,
                speakerId = speakerId,
                playbackSpeed = playbackSpeed,
                nativeSpeedMode = nativeSpeedMode,
                sampleRate = engine.currentSampleRate,
                modelLoadMs = if (alreadyHot) 0L else it.modelLoadMs,
                totalSegments = segments.size,
                totalChars = totalChars,
                currentSegmentIndex = startIdx,
                currentSegmentText = segments[startIdx].text,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }

        producerJob = scope.launch {
            try {
                // Step 1: Ensure model is loaded (instant no-op if app-launch warmup finished!)
                val wasHot = engine.isLoaded(modelKind, numThreads)
                if (!wasHot) {
                    withContext(inferenceDispatcher) {
                        engine.ensureLoadedBlocking(modelKind, numThreads, provider)
                    }
                }
                if (cancelFlag.get()) return@launch

                _state.update {
                    it.copy(
                        status = PlayUiStatus.BUFFERING,
                        sampleRate = engine.currentSampleRate,
                        modelLoadMs = if (wasHot) 0L else engine.lastModelLoadMs
                    )
                }

                // Step 2: Bounded sliding-window synthesis loop
                var nextIdx = startIdx
                while (nextIdx < segments.size && !cancelFlag.get()) {
                    // Enforce O(1) sliding window: sleep at 0% CPU when lookahead buffer is full!
                    while ((nextIdx - currentPlayingSegmentIndex) >= maxPrefetchAhead && !cancelFlag.get()) {
                        windowWakeSignal.receive()
                    }
                    if (cancelFlag.get()) break

                    val seg = segments[nextIdx]
                    val res = withContext(inferenceDispatcher) {
                        engine.synthesizeSegmentBlocking(
                            modelKind = modelKind,
                            numThreads = numThreads,
                            provider = provider,
                            speakerId = speakerId,
                            ttsSpeed = ttsSynthSpeed,
                            text = seg.text,
                            cancelled = cancelFlag
                        )
                    }
                    if (cancelFlag.get()) break
                    if (res == null) {
                        nextIdx++
                        continue
                    }

                    wavCache.protect(res.wavFile)
                    enqueueSegmentToPlayer(nextIdx, res)
                    nextIdx++
                }

                if (!cancelFlag.get()) {
                    allSegmentsQueued = true
                    if (exoPlayer.playbackState == Player.STATE_ENDED) {
                        _state.update { it.copy(status = PlayUiStatus.COMPLETED) }
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Streaming error", e)
                if (!cancelFlag.get()) {
                    _state.update {
                        it.copy(
                            status = PlayUiStatus.ERROR,
                            errorMessage = e.message ?: e.javaClass.simpleName
                        )
                    }
                }
            }
        }
    }

    private fun enqueueSegmentToPlayer(segIndex: Int, res: SynthesisResult) {
        val item = MediaItem.Builder()
            .setMediaId("seg_$segIndex")
            .setUri(Uri.fromFile(res.wavFile))
            .build()

        val wasWaitingEnded = waitingForNextSegment || exoPlayer.playbackState == Player.STATE_ENDED

        exoPlayer.addMediaItem(item)
        queuedCountInPlayer = exoPlayer.mediaItemCount

        if (!playbackStartedForWindow) {
            // Kokoro FP32 runs at RTF ~0.50 (2x real-time) & Matcha at 0.05 (20x),
            // so we play Segment 0 IMMEDIATELY (~0.8-1.2s hot start!) while background
            // producer effortlessly fills the 6-segment lookahead window!
            playbackStartedForWindow = true
            if (!firstAudioRecorded) {
                firstAudioRecorded = true
                val firstLatency = (System.nanoTime() - sessionStartNano) / 1_000_000L
                _state.update { it.copy(firstAudioLatencyMs = firstLatency) }
            }
            exoPlayer.prepare()
            if (!userPaused) {
                exoPlayer.playWhenReady = true
                exoPlayer.play()
            }
        } else if (wasWaitingEnded && !userPaused) {
            val newlyAddedIdx = exoPlayer.mediaItemCount - 1
            exoPlayer.seekTo(newlyAddedIdx, 0L)
            exoPlayer.prepare()
            exoPlayer.playWhenReady = true
            exoPlayer.play()
            waitingForNextSegment = false
        }

        if (!res.cacheHit) {
            totalSynthElapsedMs += res.elapsedMs
            totalSynthAudioMs += res.audioDurationMs
        }
        val avgRtf = if (totalSynthAudioMs > 0L) {
            totalSynthElapsedMs.toFloat() / totalSynthAudioMs.toFloat()
        } else 0f

        val ahead = ((windowStartIndex + queuedCountInPlayer - 1) - currentPlayingSegmentIndex).coerceAtLeast(0)
        _state.update { cur ->
            cur.copy(
                sampleRate = res.sampleRate,
                queuedUpToSegment = segIndex,
                bufferedAheadSegments = ahead,
                lastSegmentRtf = if (res.cacheHit) cur.lastSegmentRtf else res.rtf,
                avgRtf = avgRtf,
                cacheHits = cur.cacheHits + if (res.cacheHit) 1 else 0,
                synthCount = cur.synthCount + if (res.cacheHit) 0 else 1,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }
    }

    private fun updateCurrentSegmentUi(segIdx: Int) {
        val ahead = ((windowStartIndex + exoPlayer.mediaItemCount - 1) - segIdx).coerceAtLeast(0)
        val txt = segments.getOrNull(segIdx)?.text ?: ""
        _state.update {
            it.copy(
                currentSegmentIndex = segIdx,
                bufferedAheadSegments = ahead,
                currentSegmentText = txt
            )
        }
    }

    private fun stopInternal(resetToIdle: Boolean) {
        currentCancelFlag.set(true)
        windowWakeSignal.trySend(Unit)
        producerJob?.cancel()
        producerJob = null

        exoPlayer.stop()
        exoPlayer.clearMediaItems()
        queuedCountInPlayer = 0
        allSegmentsQueued = false
        waitingForNextSegment = false
        userPaused = false

        if (resetToIdle) {
            _state.update {
                it.copy(
                    status = PlayUiStatus.IDLE,
                    bufferedAheadSegments = 0,
                    errorMessage = null
                )
            }
        }
    }
}
