package app.localaireader.ttsdemo.engine

import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.min

object WavWriter {

    /**
     * Converts normalized float PCM [-1, 1] into 16-bit signed little-endian PCM
     * with a tiny 4ms edge fade-in/out to prevent clicks/pops at segment boundaries.
     */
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
            val read = fis.read(header)
            if (read < 44) return 0L
        }
        val bb = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
        val sampleRate = bb.getInt(24)
        val dataBytes = bb.getInt(40).toLong() and 0xFFFFFFFFL
        if (sampleRate <= 0) return 0L
        val samples = dataBytes / 2L
        return (samples * 1000L) / sampleRate.toLong()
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
            putShort(1) // PCM
            putShort(1) // Mono
            putInt(sampleRate)
            putInt(byteRate)
            putShort(2) // BlockAlign
            putShort(16) // BitsPerSample
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(pcmDataBytes.toInt())
        }.array()
    }
}
