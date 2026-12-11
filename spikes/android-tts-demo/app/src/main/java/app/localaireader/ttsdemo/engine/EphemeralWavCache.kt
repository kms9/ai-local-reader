package app.localaireader.ttsdemo.engine

import java.io.File
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * ADR-002 Ephemeral Ring/LRU Segment Cache:
 * - Default cap: 150 MB (supports ~50 min of recent 24kHz audio for instant rewind / seek / resume).
 * - Atomic commit via tmp/{jobId}.part -> renameTo.
 * - Never evicts protected active-window keys.
 * - Cleans orphan tmp part files on startup.
 */
class EphemeralWavCache(
    baseDir: File,
    private val maxBytes: Long = 150L * 1024L * 1024L
) {
    private val cacheDir = File(baseDir, "ephemeral_wav_cache").apply { mkdirs() }
    private val tmpDir = File(baseDir, "tmp").apply { mkdirs() }
    private val protectedFiles = ConcurrentHashMap.newKeySet<String>()

    init {
        cleanupOrphanTmpFiles()
    }

    fun cleanupOrphanTmpFiles() {
        tmpDir.listFiles()?.forEach { file ->
            if (file.name.endsWith(".part")) {
                file.delete()
            }
        }
    }

    fun computeKey(modelId: String, speakerId: Int, ttsSpeed: Float, text: String): String {
        val speedStr = "%.2f".format(ttsSpeed)
        val payload = "$modelId|$speakerId|$speedStr|$text"
        val digest = MessageDigest.getInstance("SHA-256").digest(payload.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    fun getCachedFile(key: String): File? {
        val file = File(cacheDir, "$key.wav")
        if (WavWriter.isValidWav(file)) {
            file.setLastModified(System.currentTimeMillis())
            return file
        }
        return null
    }

    fun createTempPartFile(): File = File(tmpDir, "${UUID.randomUUID()}.part")

    fun commitAtomically(tmpPartFile: File, key: String): File {
        require(WavWriter.isValidWav(tmpPartFile)) { "Invalid WAV tmp file: ${tmpPartFile.name}" }
        val target = File(cacheDir, "$key.wav")
        if (target.exists() && WavWriter.isValidWav(target)) {
            tmpPartFile.delete()
            target.setLastModified(System.currentTimeMillis())
            return target
        }
        if (target.exists()) target.delete()
        val moved = tmpPartFile.renameTo(target)
        if (!moved) {
            tmpPartFile.copyTo(target, overwrite = true)
            tmpPartFile.delete()
        }
        target.setLastModified(System.currentTimeMillis())
        evictIfNeeded()
        return target
    }

    fun protect(file: File) {
        protectedFiles.add(file.name)
    }

    fun clearProtection() {
        protectedFiles.clear()
    }

    fun totalSizeBytes(): Long {
        return cacheDir.listFiles()?.sumOf { it.length() } ?: 0L
    }

    fun clearAll() {
        cacheDir.listFiles()?.forEach { it.delete() }
        cleanupOrphanTmpFiles()
    }

    private fun evictIfNeeded() {
        val files = cacheDir.listFiles()?.filter { it.isFile && it.name.endsWith(".wav") } ?: return
        var total = files.sumOf { it.length() }
        if (total <= maxBytes) return

        val sorted = files.sortedBy { it.lastModified() }
        for (file in sorted) {
            if (total <= maxBytes * 85 / 100) break
            if (file.name in protectedFiles) continue
            val len = file.length()
            if (file.delete()) {
                total -= len
            }
        }
    }
}
