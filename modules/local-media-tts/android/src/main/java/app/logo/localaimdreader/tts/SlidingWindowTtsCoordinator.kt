package app.logo.localaimdreader.tts

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

data class DomainSegmentInput(
    val index: Int,
    val text: String
)

data class TelemetryState(
    val status: String = "IDLE",
    val mode: String = "tts",
    val activeTitle: String = "",
    val modelId: String = TtsModelKind.KOKORO_V1_1_FP32.id,
    val numThreads: Int = 6,
    val speakerId: Int = 45,
    val playbackSpeed: Float = 1.25f,
    val nativeSpeedMode: Boolean = true,
    val sampleRate: Int = 24000,
    val modelLoadMs: Long = 0L,
    val firstAudioLatencyMs: Long = 0L,
    val currentSegmentIndex: Int = 0,
    val totalSegments: Int = 0,
    val totalChars: Int = 0,
    val bufferedAheadSegments: Int = 0,
    val lastSegmentRtf: Float = 0f,
    val avgRtf: Float = 0f,
    val cacheHits: Int = 0,
    val synthCount: Int = 0,
    val cacheSizeMb: Float = 0f,
    val currentSegmentText: String = "",
    val audioPositionMs: Long = 0L,
    val audioDurationMs: Long = 0L,
    val modelsDirPath: String = "",
    val kokoroReady: Boolean = false,
    val wordAudioEnabled: Boolean = true,
    val wordAudioHasKey: Boolean = false,
    val wordAudioCachedCount: Int = 0,
    val wordAudioCacheSizeKb: Int = 0,
    val wordAudioHits: Int = 0,
    val wordAudioFetches: Int = 0,
    val sleepTimerMode: String = "off",
    val sleepTimerRemainingMs: Long = 0L,
    val errorMessage: String? = null
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "status" to status,
        "mode" to mode,
        "activeTitle" to activeTitle,
        "modelId" to modelId,
        "numThreads" to numThreads,
        "speakerId" to speakerId,
        "playbackSpeed" to playbackSpeed.toDouble(),
        "nativeSpeedMode" to nativeSpeedMode,
        "sampleRate" to sampleRate,
        "modelLoadMs" to modelLoadMs.toDouble(),
        "firstAudioLatencyMs" to firstAudioLatencyMs.toDouble(),
        "currentSegmentIndex" to currentSegmentIndex,
        "totalSegments" to totalSegments,
        "totalChars" to totalChars,
        "bufferedAheadSegments" to bufferedAheadSegments,
        "lastSegmentRtf" to lastSegmentRtf.toDouble(),
        "avgRtf" to avgRtf.toDouble(),
        "cacheHits" to cacheHits,
        "synthCount" to synthCount,
        "cacheSizeMb" to cacheSizeMb.toDouble(),
        "currentSegmentText" to currentSegmentText,
        "audioPositionMs" to audioPositionMs.toDouble(),
        "audioDurationMs" to audioDurationMs.toDouble(),
        "modelsDirPath" to modelsDirPath,
        "kokoroReady" to kokoroReady,
        "wordAudioEnabled" to wordAudioEnabled,
        "wordAudioHasKey" to wordAudioHasKey,
        "wordAudioCachedCount" to wordAudioCachedCount,
        "wordAudioCacheSizeKb" to wordAudioCacheSizeKb,
        "wordAudioHits" to wordAudioHits,
        "wordAudioFetches" to wordAudioFetches,
        "sleepTimerMode" to sleepTimerMode,
        "sleepTimerRemainingMs" to sleepTimerRemainingMs.toDouble(),
        "errorMessage" to errorMessage
    )
}

/**
 * Hosted inside ReaderMediaSessionService (MediaSessionService + FOREGROUND_SERVICE_MEDIA_PLAYBACK)
 * so HyperOS / Android 14-17 never kills background prefetching and lock-screen/Bluetooth
 * media controls work natively for both offline streaming TTS and local external audio files.
 */
class SlidingWindowTtsCoordinator(
    context: Context,
    private val maxPrefetchAhead: Int = 4,
    private val maxKeepBehind: Int = 4
) {
    companion object {
        private const val TAG = "SlidingWindowTts"
    }

    private data class QueuedMediaEntry(
        val chunkIdx: Int,
        val fileName: String
    )

    private val appCtx = context.applicationContext
    private val modelsDir: File = run {
        val extModels = appCtx.getExternalFilesDir(null)?.let { File(it, "models").apply { mkdirs() } }
        val intModels = File(appCtx.filesDir, "models").apply { mkdirs() }
        if (extModels != null && File(extModels, "kokoro-int8-multi-lang-v1_1/model.onnx").exists()) {
            extModels
        } else if (File(intModels, "kokoro-int8-multi-lang-v1_1/model.onnx").exists()) {
            intModels
        } else {
            extModels ?: intModels
        }
    }
    val wavCache = EphemeralWavCache(appCtx.filesDir)
    private val engine = SherpaTtsEngine(appCtx, modelsDir, wavCache)
    private val inferenceDispatcher = engine.inferenceExecutor.asCoroutineDispatcher()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    val exoPlayer: ExoPlayer = ExoPlayer.Builder(appCtx)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
                .build(),
            true
        )
        .setHandleAudioBecomingNoisy(true)
        .setWakeMode(C.WAKE_MODE_LOCAL)
        .build()

    @Volatile private var sleepTimerMode: String = "off"
    @Volatile private var sleepTimerDeadlineElapsedMs: Long = 0L

    private val _state = MutableStateFlow(
        run {
            val (wcCount, wcBytes) = engine.wordSplicer.cacheStats()
            TelemetryState(
                modelsDirPath = modelsDir.absolutePath,
                kokoroReady = engine.isKokoroAvailable(),
                wordAudioEnabled = engine.wordSplicer.enabled,
                wordAudioHasKey = engine.wordSplicer.hasApiKey(),
                wordAudioCachedCount = wcCount,
                wordAudioCacheSizeKb = (wcBytes / 1024L).toInt(),
                wordAudioHits = engine.wordSplicer.wordHitsCount(),
                wordAudioFetches = engine.wordSplicer.wordFetchesCount(),
                sleepTimerMode = sleepTimerMode,
                sleepTimerRemainingMs = if (sleepTimerMode == "fixed") {
                    (sleepTimerDeadlineElapsedMs - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
                } else 0L,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }
    )
    val state: StateFlow<TelemetryState> = _state.asStateFlow()

    private var activeMode: String = "tts"
    private var currentTitle: String = "Local AI MD Reader"
    private var segments: List<TextSegment> = emptyList()
    private var reportedTotalSegments: Int = 0
    private val queuedItems = ArrayList<QueuedMediaEntry>(16)
    @Volatile private var queuedAheadCount: Int = 0
    @Volatile private var currentPlayingChunkIndex: Int = 0
    private var allSegmentsQueued: Boolean = false
    private var waitingForNextSegment: Boolean = false
    private var userPaused: Boolean = false
    private var playbackStartedForWindow: Boolean = false
    private var activeSynthSpeed: Float = 1.25f

    private var producerJob: Job? = null
    private var warmupJob: Job? = null
    private var audioTickerJob: Job? = null
    private var sleepTimerJob: Job? = null
    private var currentCancelFlag = AtomicBoolean(false)
    private var windowWakeSignal = Channel<Unit>(Channel.CONFLATED)

    private var sessionStartNano: Long = 0L
    private var firstAudioRecorded: Boolean = false
    private var totalSynthElapsedMs: Long = 0L
    private var totalSynthAudioMs: Long = 0L

    init {
        exoPlayer.addListener(object : Player.Listener {
            override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
                if (activeMode != "tts") return
                val playerIdx = exoPlayer.currentMediaItemIndex
                val entry = queuedItems.getOrNull(playerIdx) ?: return
                val chunkIdx = entry.chunkIdx
                val prevDomain = segments.getOrNull(currentPlayingChunkIndex)?.domainIndex ?: -1
                val nextDomain = segments.getOrNull(chunkIdx)?.domainIndex ?: -1
                currentPlayingChunkIndex = chunkIdx
                evictPlayedItemsIfNeeded()
                val ahead = recomputeQueuedAhead()
                windowWakeSignal.trySend(Unit)
                updateCurrentSegmentUi(chunkIdx, ahead)

                // Stop cleanly at end of current segment if sleep timer is set to "end_of_segment"
                if (
                    sleepTimerMode == "end_of_segment" &&
                    reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO &&
                    nextDomain != prevDomain
                ) {
                    triggerSleepPause(resetSeekToZero = true)
                }
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                if (activeMode == "external_audio") {
                    val dur = exoPlayer.duration.let { if (it == C.TIME_UNSET || it < 0) 0L else it }
                    val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
                    when (playbackState) {
                        Player.STATE_READY -> {
                            val status = if (exoPlayer.playWhenReady && !userPaused) "PLAYING" else "PAUSED"
                            _state.update {
                                it.copy(status = status, audioPositionMs = pos, audioDurationMs = dur)
                            }
                        }
                        Player.STATE_BUFFERING -> {
                            if (!userPaused) _state.update { it.copy(status = "BUFFERING") }
                        }
                        Player.STATE_ENDED -> {
                            if (sleepTimerMode == "end_of_segment") cancelSleepTimer()
                            _state.update {
                                it.copy(
                                    status = "COMPLETED",
                                    audioPositionMs = if (dur > 0L) dur else pos,
                                    audioDurationMs = dur
                                )
                            }
                        }
                        else -> Unit
                    }
                    return
                }

                if (activeMode == "audition") {
                    when (playbackState) {
                        Player.STATE_ENDED, Player.STATE_IDLE -> {
                            _state.update { it.copy(status = "IDLE", bufferedAheadSegments = 0) }
                        }
                        else -> Unit
                    }
                    return
                }

                when (playbackState) {
                    Player.STATE_READY -> {
                        val status = if (exoPlayer.playWhenReady && !userPaused) "PLAYING" else "PAUSED"
                        _state.update { it.copy(status = status) }
                    }
                    Player.STATE_BUFFERING -> {
                        if (!userPaused) _state.update { it.copy(status = "BUFFERING") }
                    }
                    Player.STATE_ENDED -> {
                        if (allSegmentsQueued) {
                            if (sleepTimerMode == "end_of_segment") cancelSleepTimer()
                            queuedAheadCount = 0
                            _state.update { it.copy(status = "COMPLETED", bufferedAheadSegments = 0) }
                        } else if (!userPaused) {
                            waitingForNextSegment = true
                            queuedAheadCount = 0
                            _state.update { it.copy(status = "BUFFERING", bufferedAheadSegments = 0) }
                            windowWakeSignal.trySend(Unit)
                        }
                    }
                    else -> Unit
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                if (activeMode == "audition") return
                if (exoPlayer.playbackState == Player.STATE_READY) {
                    val status = if (isPlaying) "PLAYING" else "PAUSED"
                    _state.update { it.copy(status = status) }
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                Log.e(TAG, "ExoPlayer error in mode=$activeMode: ${error.errorCodeName} ${error.message}", error)
                if (activeMode == "tts") {
                    val nextPlayerIdx = exoPlayer.currentMediaItemIndex + 1
                    if (nextPlayerIdx in 0 until exoPlayer.mediaItemCount) {
                        exoPlayer.seekTo(nextPlayerIdx, 0L)
                        exoPlayer.prepare()
                        if (!userPaused) {
                            exoPlayer.playWhenReady = true
                            exoPlayer.play()
                        }
                        recomputeQueuedAhead()
                        windowWakeSignal.trySend(Unit)
                        return
                    }
                    if (!allSegmentsQueued && !userPaused) {
                        waitingForNextSegment = true
                        queuedAheadCount = 0
                        _state.update { it.copy(status = "BUFFERING", bufferedAheadSegments = 0) }
                        windowWakeSignal.trySend(Unit)
                        return
                    }
                }
                _state.update {
                    it.copy(
                        status = "ERROR",
                        bufferedAheadSegments = 0,
                        errorMessage = error.localizedMessage ?: error.errorCodeName
                    )
                }
            }
        })
    }

    fun setCustomPronunciations(rules: List<CustomPronunciationRule>) {
        engine.setCustomPronunciations(rules)
        refreshAvailability()
    }

    fun setWordAudioConfig(enabled: Boolean, apiKey: String, voiceId: String) {
        engine.setWordAudioConfig(enabled, apiKey, voiceId)
        refreshAvailability()
    }

    fun listWordAudioCache(): List<WordAudioCacheEntry> {
        return engine.wordSplicer.listCachedEntries()
    }

    fun regenerateWordAudioBlocking(word: String, promptText: String): WordAudioCacheEntry {
        val entry = engine.wordSplicer.regenerateWordBlocking(word, promptText)
        refreshAvailability()
        return entry
    }

    fun deleteWordAudio(wordOrFileName: String): Boolean {
        val ok = engine.wordSplicer.deleteWord(wordOrFileName)
        refreshAvailability()
        return ok
    }

    fun clearWordAudioCache(): Int {
        val removed = engine.wordSplicer.clearAllCachedWords()
        refreshAvailability()
        return removed
    }

    fun auditionWordAudio(wordOrFileName: String): Boolean {
        val file = engine.wordSplicer.getCachedWordFile(wordOrFileName) ?: return false
        stopInternal(resetToIdle = false)
        activeMode = "audition"
        allSegmentsQueued = true
        activeSynthSpeed = 1.0f
        userPaused = false
        exoPlayer.setPlaybackParameters(PlaybackParameters(1.0f, 1.0f))
        val item = MediaItem.Builder()
            .setMediaId("word_audition_${file.name}")
            .setUri(Uri.fromFile(file))
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle("词音试听 · ${file.name.removeSuffix(".wav").substringBefore("__")}")
                    .build()
            )
            .build()
        exoPlayer.setMediaItem(item)
        exoPlayer.prepare()
        exoPlayer.playWhenReady = true
        exoPlayer.play()
        return true
    }

    fun previewSanitizedText(text: String): String {
        return engine.previewSanitizedText(text)
    }

    fun refreshAvailability() {
        val (wcCount, wcBytes) = engine.wordSplicer.cacheStats()
        _state.update {
            it.copy(
                kokoroReady = engine.isKokoroAvailable(),
                wordAudioEnabled = engine.wordSplicer.enabled,
                wordAudioHasKey = engine.wordSplicer.hasApiKey(),
                wordAudioCachedCount = wcCount,
                wordAudioCacheSizeKb = (wcBytes / 1024L).toInt(),
                wordAudioHits = engine.wordSplicer.wordHitsCount(),
                wordAudioFetches = engine.wordSplicer.wordFetchesCount(),
                sleepTimerMode = sleepTimerMode,
                sleepTimerRemainingMs = if (sleepTimerMode == "fixed") {
                    (sleepTimerDeadlineElapsedMs - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
                } else 0L,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }
    }

    suspend fun warmup(modelId: String, numThreads: Int): TelemetryState {
        val kind = TtsModelKind.fromId(modelId)
        refreshAvailability()
        if (producerJob?.isActive == true) return _state.value

        warmupJob?.cancel()
        val prevStatus = _state.value.status
        val preserveActiveAudio = activeMode == "external_audio" && (prevStatus == "PLAYING" || prevStatus == "PAUSED")
        if (!preserveActiveAudio) {
            _state.update {
                it.copy(status = "WARMING_UP", modelId = kind.id, numThreads = numThreads, errorMessage = null)
            }
        }
        try {
            withContext(inferenceDispatcher) {
                engine.ensureLoadedBlocking(numThreads)
            }
            val (wcCount, wcBytes) = engine.wordSplicer.cacheStats()
            _state.update {
                it.copy(
                    status = if (preserveActiveAudio) it.status else "READY",
                    modelId = kind.id,
                    numThreads = numThreads,
                    sampleRate = engine.currentSampleRate,
                    modelLoadMs = engine.lastModelLoadMs,
                    kokoroReady = engine.isKokoroAvailable(),
                    wordAudioEnabled = engine.wordSplicer.enabled,
                    wordAudioHasKey = engine.wordSplicer.hasApiKey(),
                    wordAudioCachedCount = wcCount,
                    wordAudioCacheSizeKb = (wcBytes / 1024L).toInt(),
                    cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
                )
            }
        } catch (e: Exception) {
            Log.e(TAG, "Warmup failed", e)
            if (!preserveActiveAudio) {
                _state.update { it.copy(status = "ERROR", errorMessage = e.message) }
            }
        }
        return _state.value
    }

    fun startStreaming(
        rawText: String,
        modelId: String,
        numThreads: Int,
        speakerId: Int,
        playbackSpeed: Float,
        nativeSpeedMode: Boolean,
        startSegmentIndex: Int,
        title: String
    ) {
        stopInternal(resetToIdle = false)
        activeMode = "tts"
        currentTitle = title.ifBlank { "Local AI MD Reader" }

        val chunked = SegmentChunker.chunk(rawText)
        if (chunked.isEmpty()) {
            _state.update { it.copy(status = "ERROR", errorMessage = "请输入待朗读文本") }
            return
        }

        segments = chunked
        reportedTotalSegments = chunked.size
        val clampedStart = startSegmentIndex.coerceIn(0, chunked.lastIndex)
        startWindowFrom(
            startChunkIdx = clampedStart,
            totalChars = rawText.length,
            modelKind = TtsModelKind.fromId(modelId),
            numThreads = numThreads,
            speakerId = speakerId,
            playbackSpeed = playbackSpeed,
            nativeSpeedMode = nativeSpeedMode
        )
    }

    fun startStreamingSegments(
        domainSegments: List<DomainSegmentInput>,
        totalSegments: Int,
        totalChars: Int,
        modelId: String,
        numThreads: Int,
        speakerId: Int,
        playbackSpeed: Float,
        nativeSpeedMode: Boolean,
        startDomainSegmentIndex: Int,
        title: String
    ) {
        stopInternal(resetToIdle = false)
        activeMode = "tts"
        currentTitle = title.ifBlank { "Local AI MD Reader" }

        val expanded = ArrayList<TextSegment>(domainSegments.size * 2)
        var runningOffset = 0
        for (input in domainSegments) {
            val cleaned = input.text.trim()
            if (cleaned.isEmpty()) continue
            val isFirstOverall = expanded.isEmpty()
            val subChunks = SegmentChunker.chunk(
                rawText = cleaned,
                firstSegmentMaxChars = if (isFirstOverall) 32 else 68,
                regularMaxChars = 68,
                hardMaxChars = 96
            )
            for (sc in subChunks) {
                expanded.add(
                    TextSegment(
                        index = expanded.size,
                        text = sc.text,
                        startOffset = runningOffset + sc.startOffset,
                        endOffset = runningOffset + sc.endOffset,
                        domainIndex = input.index
                    )
                )
            }
            runningOffset += cleaned.length + 1
        }

        if (expanded.isEmpty()) {
            _state.update { it.copy(status = "ERROR", errorMessage = "当前文档没有可朗读的文本段落") }
            return
        }

        segments = expanded
        reportedTotalSegments = maxOf(totalSegments, expanded.last().domainIndex + 1)
        val startChunkIdx = findChunkIndexForDomainSegment(startDomainSegmentIndex)

        startWindowFrom(
            startChunkIdx = startChunkIdx,
            totalChars = totalChars,
            modelKind = TtsModelKind.fromId(modelId),
            numThreads = numThreads,
            speakerId = speakerId,
            playbackSpeed = playbackSpeed,
            nativeSpeedMode = nativeSpeedMode
        )
    }

    fun playExternalAudio(
        uriStr: String,
        title: String,
        startPositionMs: Long,
        playbackSpeed: Float
    ) {
        stopInternal(resetToIdle = false)
        activeMode = "external_audio"
        activeSynthSpeed = 1.0f
        currentTitle = title.ifBlank { "本地音频" }
        userPaused = false

        val clampedSpeed = playbackSpeed.coerceIn(0.5f, 2.5f)
        val metadata = MediaMetadata.Builder()
            .setTitle(currentTitle)
            .setSubtitle("本地音频 · Local AI MD Reader")
            .build()

        val item = MediaItem.Builder()
            .setMediaId("ext_audio_${uriStr.hashCode()}")
            .setUri(Uri.parse(uriStr))
            .setMediaMetadata(metadata)
            .build()

        exoPlayer.setPlaybackParameters(PlaybackParameters(clampedSpeed, 1.0f))
        exoPlayer.setMediaItem(item)
        exoPlayer.prepare()
        if (startPositionMs > 0L) {
            exoPlayer.seekTo(startPositionMs)
        }
        exoPlayer.playWhenReady = true
        exoPlayer.play()

        _state.update {
            it.copy(
                status = "BUFFERING",
                mode = "external_audio",
                activeTitle = currentTitle,
                playbackSpeed = clampedSpeed,
                audioPositionMs = startPositionMs.coerceAtLeast(0L),
                audioDurationMs = 0L,
                currentSegmentText = "",
                bufferedAheadSegments = 0,
                errorMessage = null
            )
        }

        startExternalAudioTicker()
    }

    fun seekExternalAudio(positionMs: Long) {
        if (activeMode != "external_audio") return
        val dur = exoPlayer.duration.let { if (it == C.TIME_UNSET || it < 0) 0L else it }
        val clamped = if (dur > 0L) positionMs.coerceIn(0L, dur) else positionMs.coerceAtLeast(0L)
        exoPlayer.seekTo(clamped)
        _state.update { it.copy(audioPositionMs = clamped, audioDurationMs = dur) }
    }

    fun seekByDeltaMs(deltaMs: Long) {
        if (activeMode == "external_audio") {
            val target = exoPlayer.currentPosition + deltaMs
            seekExternalAudio(target)
            return
        }
        // In streaming TTS mode, map negative delta (e.g. -15s) to restart/prev segment and positive to next segment
        if (deltaMs < 0L) {
            if (exoPlayer.currentPosition > 2500L) {
                exoPlayer.seekTo(0L)
            } else {
                skipPrev()
            }
        } else if (deltaMs > 0L) {
            skipNext()
        }
    }

    fun jumpToSegment(targetDomainIndex: Int) {
        if (activeMode != "tts" || segments.isEmpty()) return
        val targetChunkIdx = findChunkIndexForDomainSegment(targetDomainIndex)
        jumpToChunkIndex(targetChunkIdx)
    }

    fun skipNext() {
        if (activeMode == "external_audio") {
            seekByDeltaMs(15_000L)
            return
        }
        if (segments.isEmpty()) return
        val currentDomain = segments.getOrNull(currentPlayingChunkIndex)?.domainIndex ?: 0
        val nextChunk = segments.indexOfFirst { it.domainIndex > currentDomain }
        if (nextChunk >= 0) {
            jumpToChunkIndex(nextChunk)
        } else if (currentPlayingChunkIndex + 1 <= segments.lastIndex) {
            jumpToChunkIndex(currentPlayingChunkIndex + 1)
        }
    }

    fun skipPrev() {
        if (activeMode == "external_audio") {
            seekByDeltaMs(-15_000L)
            return
        }
        if (segments.isEmpty()) return
        val currentDomain = segments.getOrNull(currentPlayingChunkIndex)?.domainIndex ?: 0
        var prevDomain = -1
        for (i in currentPlayingChunkIndex downTo 0) {
            if (segments[i].domainIndex < currentDomain) {
                prevDomain = segments[i].domainIndex
                break
            }
        }
        if (prevDomain >= 0) {
            val firstOfPrev = segments.indexOfFirst { it.domainIndex == prevDomain }
            jumpToChunkIndex(if (firstOfPrev >= 0) firstOfPrev else 0)
        } else {
            jumpToChunkIndex(0)
        }
    }

    fun togglePauseResume() {
        if (exoPlayer.isPlaying) {
            userPaused = true
            exoPlayer.pause()
            _state.update { it.copy(status = "PAUSED") }
        } else if (exoPlayer.mediaItemCount > 0) {
            userPaused = false
            if (exoPlayer.playbackState == Player.STATE_ENDED) {
                if (activeMode == "tts" && !allSegmentsQueued) {
                    val nextIdx = (exoPlayer.currentMediaItemIndex + 1).coerceAtMost(exoPlayer.mediaItemCount - 1)
                    if (nextIdx > exoPlayer.currentMediaItemIndex) {
                        exoPlayer.seekTo(nextIdx, 0L)
                        exoPlayer.prepare()
                        waitingForNextSegment = false
                    } else {
                        waitingForNextSegment = true
                        queuedAheadCount = 0
                        _state.update { it.copy(status = "BUFFERING", bufferedAheadSegments = 0) }
                        windowWakeSignal.trySend(Unit)
                        return
                    }
                } else {
                    exoPlayer.seekTo(0, 0L)
                    exoPlayer.prepare()
                }
            }
            exoPlayer.playWhenReady = true
            exoPlayer.play()
            recomputeQueuedAhead()
            windowWakeSignal.trySend(Unit)
            _state.update { it.copy(status = "PLAYING") }
        }
    }

    fun setPlaybackSpeed(speed: Float) {
        val clamped = speed.coerceIn(0.5f, 2.5f)
        val effectivePlayerSpeed = if (activeMode == "external_audio") {
            clamped
        } else {
            (clamped / activeSynthSpeed).coerceIn(0.5f, 2.5f)
        }
        exoPlayer.setPlaybackParameters(PlaybackParameters(effectivePlayerSpeed, 1.0f))
        _state.update { it.copy(playbackSpeed = clamped) }
    }

    /**
     * Foreground-service native sleep timer (survives lock screen / HyperOS Doze):
     * - mode = "off": cancel active timer
     * - mode = "end_of_segment": pause automatically when current segment / audio finishes
     * - mode = "fixed": countdown based on SystemClock.elapsedRealtime() with 3s smooth volume fade-out
     */
    fun setSleepTimer(mode: String, durationMinutes: Int) {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        exoPlayer.volume = 1.0f

        when (mode) {
            "fixed" -> {
                val mins = durationMinutes.coerceIn(1, 240)
                val durationMs = mins.toLong() * 60_000L
                sleepTimerMode = "fixed"
                sleepTimerDeadlineElapsedMs = SystemClock.elapsedRealtime() + durationMs
                _state.update {
                    it.copy(sleepTimerMode = "fixed", sleepTimerRemainingMs = durationMs)
                }
                sleepTimerJob = scope.launch {
                    while (isActive && sleepTimerMode == "fixed") {
                        val remaining = (sleepTimerDeadlineElapsedMs - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
                        if (remaining <= 0L) {
                            triggerSleepPause(resetSeekToZero = false)
                            break
                        }
                        // Smooth 3-second volume fade-out right before pausing
                        if (remaining <= 3_000L && exoPlayer.isPlaying) {
                            exoPlayer.volume = (remaining.toFloat() / 3_000f).coerceIn(0.05f, 1.0f)
                        } else if (exoPlayer.volume != 1.0f) {
                            exoPlayer.volume = 1.0f
                        }
                        _state.update { cur ->
                            if (cur.sleepTimerRemainingMs / 1000L != remaining / 1000L || cur.sleepTimerMode != "fixed") {
                                cur.copy(sleepTimerMode = "fixed", sleepTimerRemainingMs = remaining)
                            } else {
                                cur
                            }
                        }
                        delay(if (remaining <= 3_500L) 150L else 500L)
                    }
                }
            }
            "end_of_segment" -> {
                sleepTimerMode = "end_of_segment"
                sleepTimerDeadlineElapsedMs = 0L
                _state.update {
                    it.copy(sleepTimerMode = "end_of_segment", sleepTimerRemainingMs = 0L)
                }
            }
            else -> {
                cancelSleepTimer()
            }
        }
    }

    fun cancelSleepTimer() {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        sleepTimerMode = "off"
        sleepTimerDeadlineElapsedMs = 0L
        exoPlayer.volume = 1.0f
        _state.update { it.copy(sleepTimerMode = "off", sleepTimerRemainingMs = 0L) }
    }

    private fun triggerSleepPause(resetSeekToZero: Boolean) {
        sleepTimerJob?.cancel()
        sleepTimerJob = null
        sleepTimerMode = "off"
        sleepTimerDeadlineElapsedMs = 0L
        userPaused = true
        if (exoPlayer.isPlaying || exoPlayer.playWhenReady) {
            exoPlayer.pause()
        }
        if (resetSeekToZero && exoPlayer.mediaItemCount > 0) {
            exoPlayer.seekTo(exoPlayer.currentMediaItemIndex, 0L)
        }
        exoPlayer.volume = 1.0f
        _state.update {
            it.copy(
                status = if (exoPlayer.mediaItemCount > 0) "PAUSED" else "IDLE",
                sleepTimerMode = "off",
                sleepTimerRemainingMs = 0L
            )
        }
        Log.i(TAG, "Sleep timer elapsed -> paused gracefully")
    }

    fun stop() {
        cancelSleepTimer()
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

    private fun findChunkIndexForDomainSegment(targetDomainIndex: Int): Int {
        if (segments.isEmpty()) return 0
        val exact = segments.indexOfFirst { it.domainIndex == targetDomainIndex }
        if (exact >= 0) return exact
        val next = segments.indexOfFirst { it.domainIndex > targetDomainIndex }
        if (next >= 0) return next
        return segments.lastIndex
    }

    private fun jumpToChunkIndex(targetChunkIdx: Int) {
        val clamped = targetChunkIdx.coerceIn(0, segments.lastIndex)
        val playerIdx = queuedItems.indexOfFirst { it.chunkIdx == clamped }
        if (playerIdx in 0 until exoPlayer.mediaItemCount) {
            userPaused = false
            exoPlayer.seekTo(playerIdx, 0L)
            exoPlayer.playWhenReady = true
            if (exoPlayer.playbackState == Player.STATE_ENDED || exoPlayer.playbackState == Player.STATE_IDLE) {
                exoPlayer.prepare()
            }
            exoPlayer.play()
            currentPlayingChunkIndex = clamped
            evictPlayedItemsIfNeeded()
            val ahead = recomputeQueuedAhead()
            windowWakeSignal.trySend(Unit)
            updateCurrentSegmentUi(clamped, ahead)
            return
        }

        val cur = _state.value
        stopInternal(resetToIdle = false)
        activeMode = "tts"
        startWindowFrom(
            startChunkIdx = clamped,
            totalChars = cur.totalChars,
            modelKind = TtsModelKind.fromId(cur.modelId),
            numThreads = cur.numThreads,
            speakerId = cur.speakerId,
            playbackSpeed = cur.playbackSpeed,
            nativeSpeedMode = cur.nativeSpeedMode
        )
    }

    private fun startExternalAudioTicker() {
        audioTickerJob?.cancel()
        audioTickerJob = scope.launch {
            while (isActive && activeMode == "external_audio") {
                val dur = exoPlayer.duration.let { if (it == C.TIME_UNSET || it < 0) 0L else it }
                val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
                _state.update { cur ->
                    if (cur.audioPositionMs != pos || cur.audioDurationMs != dur) {
                        cur.copy(audioPositionMs = pos, audioDurationMs = dur)
                    } else {
                        cur
                    }
                }
                delay(500L)
            }
        }
    }

    private fun startWindowFrom(
        startChunkIdx: Int,
        totalChars: Int,
        modelKind: TtsModelKind,
        numThreads: Int,
        speakerId: Int,
        playbackSpeed: Float,
        nativeSpeedMode: Boolean
    ) {
        queuedItems.clear()
        queuedAheadCount = 0
        currentPlayingChunkIndex = startChunkIdx
        allSegmentsQueued = false
        waitingForNextSegment = false
        userPaused = false
        firstAudioRecorded = false
        playbackStartedForWindow = false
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

        val initialDomainIdx = segments[startChunkIdx].domainIndex
        val alreadyHot = engine.isLoaded(numThreads)
        val (wcCount, wcBytes) = engine.wordSplicer.cacheStats()
        _state.update {
            TelemetryState(
                status = if (alreadyHot) "BUFFERING" else "LOADING_MODEL",
                mode = "tts",
                activeTitle = currentTitle,
                modelId = modelKind.id,
                numThreads = numThreads,
                speakerId = speakerId,
                playbackSpeed = playbackSpeed,
                nativeSpeedMode = nativeSpeedMode,
                sampleRate = engine.currentSampleRate,
                modelLoadMs = if (alreadyHot) 0L else it.modelLoadMs,
                totalSegments = reportedTotalSegments,
                totalChars = totalChars,
                currentSegmentIndex = initialDomainIdx,
                currentSegmentText = segments[startChunkIdx].text,
                modelsDirPath = modelsDir.absolutePath,
                kokoroReady = engine.isKokoroAvailable(),
                wordAudioEnabled = engine.wordSplicer.enabled,
                wordAudioHasKey = engine.wordSplicer.hasApiKey(),
                wordAudioCachedCount = wcCount,
                wordAudioCacheSizeKb = (wcBytes / 1024L).toInt(),
                wordAudioHits = engine.wordSplicer.wordHitsCount(),
                wordAudioFetches = engine.wordSplicer.wordFetchesCount(),
                sleepTimerMode = sleepTimerMode,
                sleepTimerRemainingMs = if (sleepTimerMode == "fixed") {
                    (sleepTimerDeadlineElapsedMs - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
                } else 0L,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }

        producerJob = scope.launch {
            try {
                val wasHot = engine.isLoaded(numThreads)
                if (!wasHot) {
                    withContext(inferenceDispatcher) {
                        engine.ensureLoadedBlocking(numThreads)
                    }
                }
                if (cancelFlag.get()) return@launch

                _state.update {
                    it.copy(
                        status = "BUFFERING",
                        sampleRate = engine.currentSampleRate,
                        modelLoadMs = if (wasHot) 0L else engine.lastModelLoadMs
                    )
                }

                var nextIdx = startChunkIdx
                while (nextIdx < segments.size && !cancelFlag.get()) {
                    while (queuedAheadCount >= maxPrefetchAhead && !cancelFlag.get()) {
                        windowWakeSignal.receive()
                    }
                    if (cancelFlag.get()) break

                    val seg = segments[nextIdx]
                    val res = withContext(inferenceDispatcher) {
                        engine.synthesizeSegmentBlocking(
                            numThreads = numThreads,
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
                    if (!playbackStartedForWindow) {
                        _state.update { it.copy(status = "IDLE", bufferedAheadSegments = 0) }
                    } else if (exoPlayer.playbackState == Player.STATE_ENDED) {
                        _state.update { it.copy(status = "COMPLETED", bufferedAheadSegments = 0) }
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.e(TAG, "Streaming failed", e)
                if (!cancelFlag.get()) {
                    _state.update { it.copy(status = "ERROR", errorMessage = e.message) }
                }
            }
        }
    }

    private fun enqueueSegmentToPlayer(chunkIndex: Int, res: SynthesisResult) {
        val seg = segments.getOrNull(chunkIndex)
        val segText = seg?.text ?: ""
        val displaySegNum = (seg?.domainIndex ?: chunkIndex) + 1
        val metadata = MediaMetadata.Builder()
            .setTitle(currentTitle)
            .setSubtitle("第 $displaySegNum/$reportedTotalSegments 段 · ${segText.take(28)}")
            .build()

        val item = MediaItem.Builder()
            .setMediaId("seg_$chunkIndex")
            .setUri(Uri.fromFile(res.wavFile))
            .setMediaMetadata(metadata)
            .build()

        val wasWaitingEnded =
            waitingForNextSegment ||
                exoPlayer.playbackState == Player.STATE_ENDED ||
                (playbackStartedForWindow && exoPlayer.playbackState == Player.STATE_IDLE)
        queuedItems.add(QueuedMediaEntry(chunkIdx = chunkIndex, fileName = res.wavFile.name))
        exoPlayer.addMediaItem(item)

        if (!playbackStartedForWindow) {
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

        val ahead = recomputeQueuedAhead()
        val (wcCount, wcBytes) = engine.wordSplicer.cacheStats()
        _state.update { cur ->
            cur.copy(
                sampleRate = res.sampleRate,
                bufferedAheadSegments = ahead,
                lastSegmentRtf = if (res.cacheHit) cur.lastSegmentRtf else res.rtf,
                avgRtf = avgRtf,
                cacheHits = cur.cacheHits + if (res.cacheHit) 1 else 0,
                synthCount = cur.synthCount + if (res.cacheHit) 0 else 1,
                wordAudioEnabled = engine.wordSplicer.enabled,
                wordAudioHasKey = engine.wordSplicer.hasApiKey(),
                wordAudioCachedCount = wcCount,
                wordAudioCacheSizeKb = (wcBytes / 1024L).toInt(),
                wordAudioHits = engine.wordSplicer.wordHitsCount(),
                wordAudioFetches = engine.wordSplicer.wordFetchesCount(),
                sleepTimerMode = sleepTimerMode,
                sleepTimerRemainingMs = if (sleepTimerMode == "fixed") {
                    (sleepTimerDeadlineElapsedMs - SystemClock.elapsedRealtime()).coerceAtLeast(0L)
                } else 0L,
                cacheSizeMb = wavCache.totalSizeBytes() / (1024f * 1024f)
            )
        }
    }

    private fun recomputeQueuedAhead(): Int {
        val ahead = if (queuedItems.isEmpty() || exoPlayer.playbackState == Player.STATE_ENDED) {
            0
        } else {
            val curIdx = exoPlayer.currentMediaItemIndex.coerceIn(0, queuedItems.lastIndex)
            (queuedItems.size - 1 - curIdx).coerceAtLeast(0)
        }
        queuedAheadCount = ahead
        return ahead
    }

    private fun evictPlayedItemsIfNeeded() {
        val curIdx = exoPlayer.currentMediaItemIndex
        if (curIdx <= maxKeepBehind || queuedItems.size <= maxKeepBehind + 1) return
        val evictCount = (curIdx - maxKeepBehind).coerceAtMost(queuedItems.size - 1)
        if (evictCount <= 0) return
        for (i in 0 until evictCount) {
            wavCache.unprotect(queuedItems[i].fileName)
        }
        queuedItems.subList(0, evictCount).clear()
        exoPlayer.removeMediaItems(0, evictCount)
    }

    private fun updateCurrentSegmentUi(chunkIdx: Int, ahead: Int) {
        val seg = segments.getOrNull(chunkIdx)
        val domainIdx = seg?.domainIndex ?: chunkIdx
        val txt = seg?.text ?: ""
        _state.update {
            it.copy(
                currentSegmentIndex = domainIdx,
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
        audioTickerJob?.cancel()
        audioTickerJob = null

        exoPlayer.stop()
        exoPlayer.clearMediaItems()
        queuedItems.clear()
        queuedAheadCount = 0
        wavCache.clearProtection()
        allSegmentsQueued = false
        waitingForNextSegment = false
        userPaused = false

        if (resetToIdle) {
            _state.update {
                it.copy(
                    status = "IDLE",
                    bufferedAheadSegments = 0,
                    audioPositionMs = 0L,
                    errorMessage = null
                )
            }
        }
    }
}
