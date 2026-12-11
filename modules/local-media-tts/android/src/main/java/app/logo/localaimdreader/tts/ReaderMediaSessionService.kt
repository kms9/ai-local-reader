package app.logo.localaimdreader.tts

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import java.util.concurrent.CountDownLatch

/**
 * Standard AndroidX MediaSessionService + FOREGROUND_SERVICE_MEDIA_PLAYBACK host for
 * SlidingWindowTtsCoordinator. Prevents HyperOS / Android 14-17 background kills during
 * 15-30+ minute lock-screen listening and handles notification/lock-screen/Bluetooth controls.
 */
class ReaderMediaSessionService : MediaSessionService() {

    companion object {
        @Volatile
        private var sharedCoordinator: SlidingWindowTtsCoordinator? = null

        fun getOrCreateCoordinator(context: Context): SlidingWindowTtsCoordinator {
            sharedCoordinator?.let { return it }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                return synchronized(this) {
                    sharedCoordinator ?: SlidingWindowTtsCoordinator(context.applicationContext).also {
                        sharedCoordinator = it
                    }
                }
            }
            val latch = CountDownLatch(1)
            var result: SlidingWindowTtsCoordinator? = null
            Handler(Looper.getMainLooper()).post {
                synchronized(this) {
                    result = sharedCoordinator ?: SlidingWindowTtsCoordinator(context.applicationContext).also {
                        sharedCoordinator = it
                    }
                }
                latch.countDown()
            }
            latch.await()
            return result!!
        }

        fun ensureServiceStarted(context: Context) {
            val intent = Intent(context.applicationContext, ReaderMediaSessionService::class.java)
            runCatching {
                context.applicationContext.startService(intent)
            }
        }
    }

    private var mediaSession: MediaSession? = null

    override fun onCreate() {
        super.onCreate()
        val coordinator = getOrCreateCoordinator(this)
        mediaSession = MediaSession.Builder(this, coordinator.exoPlayer).build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onDestroy() {
        mediaSession?.release()
        mediaSession = null
        super.onDestroy()
    }
}
