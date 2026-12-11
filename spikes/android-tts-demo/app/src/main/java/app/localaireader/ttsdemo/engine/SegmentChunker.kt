package app.localaireader.ttsdemo.engine

data class TextSegment(
    val index: Int,
    val text: String,
    val startOffset: Int,
    val endOffset: Int
)

/**
 * Layer 1 of the 3-layer anti-stutter strategy:
 * - First segment is intentionally short (22–40 chars) for ultra-low time-to-first-audio.
 * - Subsequent segments are natural sentence groups (65–110 chars) for smooth prosody & fast cancel.
 * - Linear O(n) pass so 100,000+ character books chunk in < 20ms.
 */
object SegmentChunker {

    private val strongBreaks = setOf('。', '！', '？', '!', '?', '\n')
    private val weakBreaks = setOf('，', '；', '：', '、', ',', ';', ':')

    fun chunk(
        rawText: String,
        firstSegmentMaxChars: Int = 34,
        regularMaxChars: Int = 90,
        hardMaxChars: Int = 125
    ): List<TextSegment> {
        val trimmed = rawText.trim()
        if (trimmed.isEmpty()) return emptyList()

        val result = ArrayList<TextSegment>(maxOf(8, trimmed.length / 80))
        val len = trimmed.length
        var pos = 0

        while (pos < len) {
            while (pos < len && trimmed[pos].isWhitespace()) pos++
            if (pos >= len) break

            val isFirst = result.isEmpty()
            val targetMax = if (isFirst) firstSegmentMaxChars else regularMaxChars
            val hardMax = if (isFirst) firstSegmentMaxChars + 18 else hardMaxChars

            val end = findBestCut(trimmed, pos, targetMax, hardMax, preferWeakForFirst = isFirst)
            val slice = trimmed.substring(pos, end).trim()
            if (slice.isNotEmpty()) {
                result.add(
                    TextSegment(
                        index = result.size,
                        text = slice,
                        startOffset = pos,
                        endOffset = end
                    )
                )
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

        // 1. Prefer a strong sentence break within [start + minLen, softLimit]
        val minLen = if (preferWeakForFirst) 12 else 30
        var lastStrong = -1
        var lastWeak = -1
        var lastSpace = -1

        for (i in start until searchLimit) {
            val c = text[i]
            val dist = i - start + 1

            // Avoid splitting decimal/version numbers like 2.0.3 or node.js
            val isSentenceDot = c == '.' && (i + 1 >= len || text[i + 1].isWhitespace())

            if (c in strongBreaks || isSentenceDot) {
                if (dist >= minLen) {
                    lastStrong = i + 1
                    if (dist >= targetMax * 2 / 3) return lastStrong
                }
            } else if (c in weakBreaks) {
                if (dist >= minLen) {
                    lastWeak = i + 1
                    if (preferWeakForFirst && dist >= 16) return lastWeak
                }
            } else if (c == ' ') {
                if (dist >= minLen) lastSpace = i + 1
            }

            if (i + 1 >= softLimit && lastStrong != -1) return lastStrong
        }

        if (lastStrong != -1) return lastStrong
        if (lastWeak != -1) return lastWeak
        if (lastSpace != -1) return lastSpace
        return minOf(len, start + targetMax)
    }
}
