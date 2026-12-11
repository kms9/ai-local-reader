package app.logo.g2plab

import android.content.Context
import android.util.Log
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsKokoroModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import kotlin.math.min

internal object OpenPhonemizerNative {
    @Volatile
    var loaded: Boolean = false
        private set

    init {
        loaded = runCatching {
            runCatching { System.loadLibrary("onnxruntime") }
            System.loadLibrary("g2p_jni")
            true
        }.onFailure { e ->
            Log.e("OpenPhonemizerNative", "Failed to load libg2p_jni.so", e)
        }.getOrDefault(false)
    }

    external fun nativeCreateSession(modelPath: String, numThreads: Int): Long
    external fun nativePredictArgmax(handle: Long, inputIds: LongArray): IntArray?
    external fun nativeReleaseSession(handle: Long)
}

enum class LetterSepMode(val label: String, val token: String?) {
    SPACE("空格", " "),
    COMMA("逗号 ,", ","),
    DASH("破折号 —", "—"),
    NONE("无分隔", null)
}

data class LabConfig(
    val useLlmDistilled: Boolean = true,
    val useCmuDiff: Boolean = true,
    val useTechLexicon: Boolean = true,
    val useDpCompound: Boolean = false,
    val useCamelSplit: Boolean = true,
    val useUpperSpell: Boolean = true,
    val forceAllEnglishNeural: Boolean = false,
    val useStressedA: Boolean = true,
    val mergeWholeSentence: Boolean = true,
    val letterSepMode: LetterSepMode = LetterSepMode.DASH,
    val silenceScale: Float = 0.4f,
    val playbackSpeed: Float = 1.25f,
    val speakerId: Int = 45
)

data class WordTrace(
    val word: String,
    val layer: String,
    val phones: String,
    val elapsedMs: Long = 0L
)

data class LabSynthesisReport(
    val wavFile: File?,
    val traces: List<WordTrace>,
    val finalTokens: String,
    val g2pMs: Long,
    val synthMs: Long,
    val audioDurationMs: Long,
    val rtf: Float,
    val error: String? = null
)

class G2pLabEngine(private val appContext: Context) {
    companion object {
        private const val TAG = "G2pLabEngine"
        private const val CHAR_REPEATS = 3
        private const val TOK_EN_US = 1L
        private const val TOK_END = 2L

        private val PHONEME_SYMBOLS = arrayOf(
            "_", "<en_us>", "<end>",
            "a", "b", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n",
            "o", "p", "r", "s", "t", "u", "v", "w", "x", "y", "z",
            "æ", "ç", "ð", "ø", "ŋ", "œ", "ɐ", "ɑ", "ɔ", "ə", "ɛ", "ɜ", "ɝ",
            "ɹ", "ɚ", "ɡ", "ɪ", "ʁ", "ʃ", "ʊ", "ʌ", "ʏ", "ʒ", "ʔ",
            "ˈ", "ˌ", "ː", "̃", "̍", "̥", "̩", "̯", "͡", "θ", "'", "ɾ", "ᵻ"
        )

        private val TWO_CHAR_MISAKI = mapOf(
            "eɪ" to listOf("A"), "aɪ" to listOf("I"), "oʊ" to listOf("O"),
            "aʊ" to listOf("W"), "ɔɪ" to listOf("Y"),
            "tʃ" to listOf("ʧ"), "dʒ" to listOf("ʤ"),
            "tɕ" to listOf("ʧ"), "dʑ" to listOf("ʤ")
        )

        private val ONE_CHAR_MISAKI = mapOf(
            'ɚ' to listOf("ə", "ɹ"), 'ɝ' to listOf("ɜ", "ɹ"), 'ɐ' to listOf("ə"),
            'g' to listOf("ɡ"), 'r' to listOf("ɹ"), 'c' to listOf("k"), 'x' to listOf("k"),
            'y' to listOf("j"), 'ç' to listOf("ʃ"), 'ʁ' to listOf("ɹ"),
            'ø' to listOf("ɜ"), 'œ' to listOf("ɜ"), 'ʏ' to listOf("ɪ")
        )

        private val STRIP_CHARS = setOf('͡', 'ː', '̍', '̥', '̩', '̯', 'ʔ', '\'')

        private val PUNCT_MAP = mapOf(
            '，' to ",", '、' to ",", '。' to ".", '！' to "!", '？' to "?",
            '；' to ";", '：' to ",", ':' to ",", ',' to ",", '.' to ".",
            '!' to "!", '?' to "?", ';' to ";"
        )

        private val ZH_DIGITS = arrayOf("零", "一", "二", "三", "四", "五", "六", "七", "八", "九")

        private val WORD_READ_UPPERCASE = setOf(
            "AI", "RAM", "ROM", "APP", "APPS", "JSON", "ONNX", "WASM", "CUDA", "WIFI",
            "SAAS", "PAAS", "IAAS", "LORA", "CORS", "CRUD", "FUSE", "OLED", "YAML", "TOML",
            "BASH", "RUST", "JAVA", "NODE", "VITE", "EXPO", "REST", "PASS", "FAIL", "IDLE",
            "READY", "ERROR", "WARN", "INFO", "DEBUG", "TRUE", "FALSE", "NULL", "AUTO",
            "TODO", "NOTE", "DONE", "OK", "RAG", "WAL", "WAV", "SHA", "SIMD", "JIT",
            "SQLITE", "GITHUB", "MACOS", "LINUX", "DOCKER", "KOTLIN", "SWIFT", "PYTHON",
            "IOS", "OPENAI", "QWEN", "KIMI", "CLAUDE", "GEMINI", "LLAMA"
        )

        private val ALLOWED_TWO_CHAR = setOf(
            "ai", "ui", "ux", "md", "js", "ts", "rn", "io", "os", "db", "kv", "ci", "cd", "pr",
            "fp", "kb", "mb", "gb", "tb", "ms", "hz", "id", "ip", "ok", "py", "rs", "kt", "sh",
            "go", "my", "to", "in", "on", "of", "by", "at", "up", "no", "do", "re", "un", "ex"
        )

        private val CAMEL_LOWER_UPPER = Regex("([a-z])([A-Z])")
        private val CAMEL_ACRONYM_WORD = Regex("([A-Z]+)([A-Z][a-z])")
    }

    val modelsDir: File = File(appContext.getExternalFilesDir(null) ?: appContext.filesDir, "models").apply { mkdirs() }
    val llmDistilledFile: File = File(appContext.getExternalFilesDir(null) ?: appContext.filesDir, "llm_distilled_lexicon.txt")
    val executor = Executors.newSingleThreadExecutor { Thread(it, "g2p-lab-cpu") }

    private var tts: OfflineTts? = null
    private var g2pHandle: Long = 0L
    private var sampleRate: Int = 24000

    private val validTokens = HashSet<String>(256)
    private val zhLexicon = HashMap<String, List<String>>(70_000)
    private val baseEnLexicon = HashMap<String, List<String>>(190_000)
    private val cmuDiffLexicon = HashMap<String, List<String>>(75_000)
    private val techLexicon = HashMap<String, List<String>>(1_000)
    private val llmDistilledLexicon = ConcurrentHashMap<String, List<String>>()
    private val neuralCache = ConcurrentHashMap<String, Pair<String, List<String>>>()
    private var maxZhWordLen = 4

    @Volatile var kokoroLoaded = false
        private set
    @Volatile var g2pLoaded = false
        private set
    @Volatile var loadStatusText = "待加载..."
        private set

    fun warmupBlocking(): String {
        val t0 = System.nanoTime()
        val kokoroDir = File(modelsDir, "kokoro-int8-multi-lang-v1_1")
        val modelFile = File(kokoroDir, "model.onnx")
        if (!modelFile.exists()) {
            loadStatusText = "缺少 Kokoro 模型: ${modelFile.absolutePath}"
            return loadStatusText
        }

        // 1. Load tokens.txt
        validTokens.clear()
        File(kokoroDir, "tokens.txt").bufferedReader(Charsets.UTF_8).useLines { lines ->
            lines.forEach { raw ->
                val trimmed = raw.trimEnd()
                if (trimmed.isNotEmpty()) {
                    val sp = trimmed.indexOf(' ')
                    val sym = if (sp == 0) " " else if (sp > 0) trimmed.substring(0, sp) else trimmed
                    validTokens.add(sym)
                }
            }
        }

        // 2. Load separate lexicon layers so we can toggle each layer dynamically in real time!
        loadLexiconInto(File(kokoroDir, "lexicon-zh.txt"), zhLexicon, trackZhMax = true)
        loadLexiconInto(File(kokoroDir, "lexicon-us-en.txt"), baseEnLexicon, trackZhMax = false)
        loadAssetLexiconInto("lexicon-cmu-diff.txt", cmuDiffLexicon)
        loadAssetLexiconInto("lexicon-tech-en.txt", techLexicon)
        reloadLlmDistilledLexicon()

        // 3. Load Kokoro FP32 (6 threads)
        val fsts = listOf("date-zh.fst", "number-zh.fst", "phone-zh.fst")
            .map { File(kokoroDir, it) }.filter { it.exists() }.joinToString(",") { it.absolutePath }
        val cfg = OfflineTtsConfig(
            model = OfflineTtsModelConfig(
                kokoro = OfflineTtsKokoroModelConfig(
                    model = modelFile.absolutePath,
                    voices = File(kokoroDir, "voices.bin").absolutePath,
                    tokens = File(kokoroDir, "tokens.txt").absolutePath,
                    dataDir = "",
                    lexicon = "${File(kokoroDir, "lexicon-us-en.txt").absolutePath},${File(kokoroDir, "lexicon-zh.txt").absolutePath}",
                    lang = "",
                    dictDir = File(kokoroDir, "dict").absolutePath,
                    lengthScale = 1.0f
                ),
                numThreads = 6,
                debug = false,
                provider = "cpu"
            ),
            ruleFsts = fsts,
            maxNumSentences = 1
        )
        tts = OfflineTts(assetManager = null, config = cfg)
        sampleRate = tts!!.sampleRate()
        kokoroLoaded = true

        // 4. Load OpenPhonemizer ONNX
        val g2pFile = File(modelsDir, "open-phonemizer/model.onnx")
        if (g2pFile.exists() && OpenPhonemizerNative.loaded) {
            g2pHandle = OpenPhonemizerNative.nativeCreateSession(g2pFile.absolutePath, 2)
            g2pLoaded = g2pHandle != 0L
        }

        val ms = (System.nanoTime() - t0) / 1_000_000L
        loadStatusText = "Kokoro FP32 ✅ (${ms}ms) | OpenPhonemizer ${if (g2pLoaded) "✅" else "❌"}\n词库: LLM蒸馏=${llmDistilledLexicon.size}, Base=${baseEnLexicon.size}, CMU=${cmuDiffLexicon.size}, Tech=${techLexicon.size}"
        return loadStatusText
    }

    fun llmDistilledCount(): Int = llmDistilledLexicon.size

    fun reloadLlmDistilledLexicon(): Int {
        llmDistilledLexicon.clear()
        if (!llmDistilledFile.exists()) return 0
        llmDistilledFile.bufferedReader(Charsets.UTF_8).useLines { lines ->
            lines.forEach { raw ->
                val line = raw.trim()
                val idx = line.indexOf(' ')
                if (idx > 0) {
                    val key = line.substring(0, idx).lowercase()
                    val ph = normalizeLlmIpaToKokoro(line.substring(idx + 1))
                    if (ph.isNotEmpty()) llmDistilledLexicon[key] = ph
                }
            }
        }
        return llmDistilledLexicon.size
    }

    fun upsertLlmDistilledEntries(rawEntries: Map<String, String>): Map<String, List<String>> {
        val accepted = LinkedHashMap<String, List<String>>()
        for ((k, rawIpa) in rawEntries) {
            val key = k.trim().lowercase()
            if (key.isEmpty()) continue
            val ph = normalizeLlmIpaToKokoro(rawIpa)
            if (ph.isNotEmpty()) {
                llmDistilledLexicon[key] = ph
                accepted[key] = ph
            }
        }
        if (accepted.isNotEmpty()) {
            val content = llmDistilledLexicon.entries
                .sortedBy { it.key }
                .joinToString("\n") { (k, v) -> "$k ${v.joinToString(" ")}" } + "\n"
            llmDistilledFile.writeText(content, Charsets.UTF_8)
        }
        return accepted
    }

    fun normalizeLlmIpaToKokoro(rawIpa: String): List<String> {
        var s = rawIpa.trim()
            .replace("-", " — ")
            .replace("–", " — ")
            .replace("/", "")
            .replace("'", "ˈ")
            .replace("g", "ɡ")
            .replace("r", "ɹ")
            .replace("tʃ", "ʧ")
            .replace("dʒ", "ʤ")
            .replace("eɪ", "A")
            .replace("aɪ", "I")
            .replace("oʊ", "O")
            .replace("əʊ", "O")
            .replace("aʊ", "W")
            .replace("ɔɪ", "Y")
            .replace("iː", "i")
            .replace("uː", "u")
            .replace("ɑː", "ɑ")
            .replace("ɔː", "ɔ")
            .replace("ɜː", "ɜ")
            .replace("ɝ", "ɜɹ")
            .replace("ɚ", "əɹ")
            .replace("ɫ", "l")
            .replace("ɾ", "T")
            .replace("ʔ", "t")
            .replace("ː", "")

        val rawOut = ArrayList<String>()
        for (chunk in s.split(Regex("\\s+"))) {
            if (chunk.isEmpty()) continue
            if (chunk in validTokens) {
                rawOut.add(chunk)
            } else {
                for (ch in chunk) {
                    val sym = ch.toString()
                    if (sym in validTokens) rawOut.add(sym)
                }
            }
        }
        val cleaned = ArrayList<String>(rawOut.size)
        for (tok in rawOut) {
            if (tok == "—" && (cleaned.isEmpty() || cleaned.last() == "—")) continue
            cleaned.add(tok)
        }
        while (cleaned.isNotEmpty() && cleaned.last() == "—") cleaned.removeAt(cleaned.lastIndex)
        return cleaned
    }

    fun extractEnglishTerms(rawText: String): List<String> {
        val matches = Regex("[A-Za-z][A-Za-z0-9]{1,31}").findAll(rawText)
        val seen = LinkedHashMap<String, String>()
        for (m in matches) {
            val w = m.value
            val lower = w.lowercase()
            if (lower !in seen) seen[lower] = w
        }
        return seen.values.toList()
    }

    fun synthesizeBlocking(rawText: String, config: LabConfig): LabSynthesisReport {
        val engine = tts ?: return LabSynthesisReport(null, emptyList(), "", 0, 0, 0, 0f, "引擎尚未预热")
        val traces = ArrayList<WordTrace>()
        var totalG2pMs = 0L

        val tokens = ArrayList<String>(rawText.length * 3)
        // Preprocess obvious path separators & letter-digit boundaries cleanly
        var text = rawText
            .replace(Regex("([A-Za-z\\u4e00-\\u9fa5])[/\\\\]([A-Za-z0-9\\u4e00-\\u9fa5])"), "$1 $2")
            .replace(Regex("([A-Za-z\\u4e00-\\u9fa5])[/\\\\]([A-Za-z0-9\\u4e00-\\u9fa5])"), "$1 $2")
            .replace(Regex("([A-Za-z])\\.([A-Za-z])"), "$1 $2")
            .replace(Regex("([A-Za-z])\\.([A-Za-z])"), "$1 $2")
            .replace(Regex("([A-Za-z0-9])[_-]([A-Za-z])"), "$1 $2")
            .replace(Regex("([A-Za-z])[_-]([0-9])"), "$1 $2")
            .replace(Regex("([A-Za-z])(\\d)"), "$1 $2")
            .replace(Regex("(\\d)([A-Za-z])"), "$1 $2")

        val n = text.length
        var i = 0
        while (i < n) {
            val c = text[i]
            if (c.isWhitespace()) {
                if (tokens.isNotEmpty() && tokens.last() != " ") tokens.add(" ")
                i++
                continue
            }
            val mappedPunct = PUNCT_MAP[c]
            if (mappedPunct != null) {
                if (mappedPunct in validTokens) tokens.add(mappedPunct)
                i++
                continue
            }
            if (c in 'a'..'z' || c in 'A'..'Z') {
                val start = i
                while (i < n && (text[i] in 'a'..'z' || text[i] in 'A'..'Z')) i++
                val word = text.substring(start, i)
                val (wordTokens, g2pElapsed) = resolveEnglishToken(word, config, traces, depth = 0)
                totalG2pMs += g2pElapsed
                if (wordTokens.isNotEmpty()) {
                    if (tokens.isNotEmpty() && tokens.last() != " ") tokens.add(" ")
                    tokens.addAll(wordTokens)
                }
                continue
            }
            if (c in '0'..'9') {
                val start = i
                while (i < n && (text[i] in '0'..'9' || text[i] == '.')) i++
                val zhNum = numberToChinese(text.substring(start, i))
                appendChinese(zhNum, tokens)
                continue
            }
            if (isCjk(c)) {
                var matched = false
                val maxLen = minOf(maxZhWordLen, n - i)
                for (len in maxLen downTo 1) {
                    val sub = text.substring(i, i + len)
                    val ph = zhLexicon[sub]
                    if (ph != null) {
                        tokens.addAll(ph)
                        i += len
                        matched = true
                        break
                    }
                }
                if (!matched) i++
                continue
            }
            i++
        }

        if (tokens.isEmpty()) {
            return LabSynthesisReport(null, traces, "", totalG2pMs, 0, 0, 0f, "没有可合成的音素")
        }

        val extra = if (config.mergeWholeSentence) {
            mapOf("min_words_in_sentence" to "300", "max_words_in_sentence" to "500")
        } else {
            emptyMap()
        }

        val genCfg = GenerationConfig(
            silenceScale = config.silenceScale,
            speed = config.playbackSpeed,
            sid = config.speakerId,
            extra = extra,
            tokens = arrayOf(tokens.toTypedArray())
        )

        val t0 = System.nanoTime()
        val collected = ArrayList<FloatArray>()
        var totalSamples = 0
        engine.generateWithConfigAndCallback(text = "", config = genCfg) { chunk ->
            if (chunk.isNotEmpty()) {
                collected.add(chunk.copyOf())
                totalSamples += chunk.size
            }
            1
        }
        val synthMs = (System.nanoTime() - t0) / 1_000_000L

        if (totalSamples == 0) {
            return LabSynthesisReport(null, traces, tokens.joinToString(" "), totalG2pMs, synthMs, 0, 0f, "合成返回空音频")
        }

        val merged = FloatArray(totalSamples)
        var off = 0
        for (p in collected) {
            System.arraycopy(p, 0, merged, off, p.size)
            off += p.size
        }
        val wavFile = File(appContext.cacheDir, "lab_${System.currentTimeMillis()}.wav")
        val durMs = writeMonoWav(merged, sampleRate, wavFile)
        val rtf = if (durMs > 0L) synthMs.toFloat() / durMs.toFloat() else 0f

        return LabSynthesisReport(
            wavFile = wavFile,
            traces = traces,
            finalTokens = tokens.joinToString(" "),
            g2pMs = totalG2pMs,
            synthMs = synthMs,
            audioDurationMs = durMs,
            rtf = rtf
        )
    }

    private fun resolveEnglishToken(
        token: String,
        config: LabConfig,
        traces: MutableList<WordTrace>,
        depth: Int
    ): Pair<List<String>, Long> {
        val lower = token.lowercase()

        // 0. Highest priority: DeepSeek LLM-distilled Misaki IPA lexicon (offline cached!)
        if (config.useLlmDistilled) {
            llmDistilledLexicon[lower]?.let { ph ->
                traces.add(WordTrace(token, "LLM-DISTILL", ph.joinToString(" ")))
                return ph to 0L
            }
        }

        // 1. All-uppercase acronym spelling (if enabled)
        if (config.useUpperSpell && token.length in 2..6 && token.all { it in 'A'..'Z' } && token !in WORD_READ_UPPERCASE) {
            val spelled = spellLetters(lower, config)
            traces.add(WordTrace(token, "UPPER-SPELL", spelled.joinToString(" ")))
            return spelled to 0L
        }

        // 2. Force-ALL-English-Neural mode (pure OpenPhonemizer A/B comparison!)
        if (config.forceAllEnglishNeural && g2pLoaded && lower.length >= 2) {
            val (pred, ms) = predictNeural(lower)
            if (pred != null) {
                traces.add(WordTrace(token, "FORCE-NEURAL", pred.joinToString(" "), ms))
                return pred to ms
            }
        }

        // 3. Dictionary layers (respecting live toggles!)
        if (config.useTechLexicon) {
            techLexicon[lower]?.let { ph ->
                traces.add(WordTrace(token, "TECH-LEX", ph.joinToString(" ")))
                return ph to 0L
            }
        }
        baseEnLexicon[lower]?.let { ph ->
            traces.add(WordTrace(token, "BASE-LEX", ph.joinToString(" ")))
            return ph to 0L
        }
        if (config.useCmuDiff) {
            cmuDiffLexicon[lower]?.let { ph ->
                traces.add(WordTrace(token, "CMU-DIFF", ph.joinToString(" ")))
                return ph to 0L
            }
        }

        // 4. CamelCase split (if enabled)
        if (config.useCamelSplit && depth < 2) {
            val split = CAMEL_ACRONYM_WORD.replace(CAMEL_LOWER_UPPER.replace(token, "$1 $2"), "$1 $2")
            if (split != token) {
                val out = ArrayList<String>()
                var sumMs = 0L
                for (part in split.split(' ').filter { it.isNotEmpty() }) {
                    val (pt, ms) = resolveEnglishToken(part, config, traces, depth + 1)
                    sumMs += ms
                    if (pt.isNotEmpty()) {
                        if (out.isNotEmpty()) out.add(" ")
                        out.addAll(pt)
                    }
                }
                return out to sumMs
            }
        }

        // 5. DP compound breaker (if enabled — toggle OFF to let OpenPhonemizer read Excalidraw as one word!)
        if (config.useDpCompound && lower.length in 6..40) {
            val parts = dpSplit(lower, config)
            if (parts != null) {
                val out = ArrayList<String>()
                for (p in parts) {
                    val ph = lookupAnyEnabledDict(p, config) ?: continue
                    if (out.isNotEmpty()) out.add(" ")
                    out.addAll(ph)
                }
                traces.add(WordTrace(token, "DP-SPLIT(${parts.joinToString("+")})", out.joinToString(" ")))
                return out to 0L
            }
        }

        // 6. OpenPhonemizer ONNX Neural G2P!
        if (g2pLoaded && lower.length >= 3 && hasVowel(lower)) {
            val (pred, ms) = predictNeural(lower)
            if (pred != null) {
                traces.add(WordTrace(token, "NEURAL-G2P", pred.joinToString(" "), ms))
                return pred to ms
            }
        }

        // 7. Guaranteed fallback: spell letters
        val spelled = spellLetters(lower, config)
        traces.add(WordTrace(token, "FALLBACK-SPELL", spelled.joinToString(" ")))
        return spelled to 0L
    }

    private fun lookupAnyEnabledDict(word: String, config: LabConfig): List<String>? {
        if (config.useTechLexicon) techLexicon[word]?.let { return it }
        baseEnLexicon[word]?.let { return it }
        if (config.useCmuDiff) cmuDiffLexicon[word]?.let { return it }
        return null
    }

    private fun spellLetters(lower: String, config: LabConfig): List<String> {
        val out = ArrayList<String>()
        for (idx in lower.indices) {
            if (idx > 0) {
                config.letterSepMode.token?.let { sep ->
                    if (sep in validTokens) out.add(sep)
                }
            }
            val ch = lower[idx]
            val ph = if (ch == 'a' && config.useStressedA) {
                listOf("ˈ", "A")
            } else {
                baseEnLexicon[ch.toString()] ?: listOf(ch.toString())
            }
            out.addAll(ph)
        }
        return out
    }

    private fun predictNeural(lower: String): Pair<List<String>?, Long> {
        neuralCache[lower]?.let { return it.second to 0L }
        if (g2pHandle == 0L) return null to 0L

        val inputIds = LongArray(lower.length * CHAR_REPEATS + 2)
        inputIds[0] = TOK_EN_US
        var pos = 1
        for (ch in lower) {
            if (ch in 'a'..'z') {
                val id = (ch - 'a').toLong() + 3L
                repeat(CHAR_REPEATS) { inputIds[pos++] = id }
            }
        }
        inputIds[pos] = TOK_END
        val trimmedIds = if (pos + 1 == inputIds.size) inputIds else inputIds.copyOf(pos + 1)

        val t0 = System.nanoTime()
        val argmax = OpenPhonemizerNative.nativePredictArgmax(g2pHandle, trimmedIds) ?: return null to 0L
        val elapsedMs = (System.nanoTime() - t0) / 1_000_000L

        val ipa = buildString {
            var prev = -1
            for (id in argmax) {
                if (id != prev) {
                    if (id in 3 until PHONEME_SYMBOLS.size) append(PHONEME_SYMBOLS[id])
                    prev = id
                }
            }
        }
        val misaki = convertIpaToMisaki(ipa)
        if (misaki.isEmpty()) return null to elapsedMs
        neuralCache[lower] = ipa to misaki
        return misaki to elapsedMs
    }

    private fun convertIpaToMisaki(ipa: String): List<String> {
        val cleaned = buildString(ipa.length) {
            for (ch in ipa) if (ch !in STRIP_CHARS) append(ch)
        }
        val out = ArrayList<String>(cleaned.length)
        var i = 0
        while (i < cleaned.length) {
            if (i + 1 < cleaned.length) {
                val mapped = TWO_CHAR_MISAKI[cleaned.substring(i, i + 2)]
                if (mapped != null) {
                    for (t in mapped) if (t in validTokens) out.add(t)
                    i += 2
                    continue
                }
            }
            val ch = cleaned[i]
            val single = ONE_CHAR_MISAKI[ch]
            if (single != null) {
                for (t in single) if (t in validTokens) out.add(t)
            } else {
                val s = ch.toString()
                if (s in validTokens) out.add(s)
            }
            i++
        }
        return out
    }

    private fun dpSplit(lower: String, config: LabConfig): List<String>? {
        val n = lower.length
        val inf = 1_000_000
        val dp = IntArray(n + 1) { inf }
        val prev = IntArray(n + 1) { -1 }
        dp[0] = 0
        for (i in 0 until n) {
            if (dp[i] >= inf) continue
            for (j in (i + 2)..minOf(n, i + 16)) {
                val len = j - i
                val sub = lower.substring(i, j)
                val valid = if (len == 2) (sub in ALLOWED_TWO_CHAR && lookupAnyEnabledDict(sub, config) != null)
                else (lookupAnyEnabledDict(sub, config) != null)
                if (!valid) continue
                val cost = dp[i] + (if (len == 2) 14 else if (len == 3) 11 else 8)
                if (cost < dp[j]) {
                    dp[j] = cost
                    prev[j] = i
                }
            }
        }
        if (dp[n] >= inf) return null
        val parts = ArrayList<String>()
        var cur = n
        while (cur > 0) {
            val p = prev[cur]
            if (p < 0) return null
            parts.add(lower.substring(p, cur))
            cur = p
        }
        if (parts.size < 2) return null
        parts.reverse()
        return parts
    }

    private fun loadLexiconInto(file: File, target: HashMap<String, List<String>>, trackZhMax: Boolean) {
        if (!file.exists()) return
        file.bufferedReader(Charsets.UTF_8).useLines { lines ->
            lines.forEach { raw ->
                val line = raw.trim()
                val idx = line.indexOf(' ')
                if (idx > 0) {
                    val key = line.substring(0, idx)
                    val ph = line.substring(idx + 1).split(' ').filter { it.isNotEmpty() }
                    if (ph.isNotEmpty()) {
                        target[key] = ph
                        if (trackZhMax && key.isNotEmpty() && isCjk(key[0]) && key.length > maxZhWordLen) {
                            maxZhWordLen = minOf(key.length, 8)
                        }
                    }
                }
            }
        }
    }

    private fun loadAssetLexiconInto(assetName: String, target: HashMap<String, List<String>>) {
        runCatching {
            appContext.assets.open(assetName).bufferedReader(Charsets.UTF_8).useLines { lines ->
                lines.forEach { raw ->
                    val line = raw.trim()
                    val idx = line.indexOf(' ')
                    if (idx > 0) {
                        val key = line.substring(0, idx)
                        val ph = line.substring(idx + 1).split(' ').filter { it.isNotEmpty() }
                        if (ph.isNotEmpty()) target[key] = ph
                    }
                }
            }
        }
    }

    private fun appendChinese(zh: String, out: MutableList<String>) {
        var i = 0
        while (i < zh.length) {
            var matched = false
            for (len in minOf(4, zh.length - i) downTo 1) {
                val sub = zh.substring(i, i + len)
                val ph = zhLexicon[sub]
                if (ph != null) {
                    out.addAll(ph)
                    i += len
                    matched = true
                    break
                }
            }
            if (!matched) i++
        }
    }

    private fun numberToChinese(num: String): String {
        if (num.contains('.')) {
            val parts = num.split('.')
            val intPart = integerToChinese(parts[0])
            val decPart = parts.drop(1).joinToString("点") { p ->
                p.map { ch -> if (ch in '0'..'9') ZH_DIGITS[ch - '0'] else "" }.joinToString("")
            }
            return "${intPart}点${decPart}"
        }
        return integerToChinese(num)
    }

    private fun integerToChinese(s: String): String {
        val v = s.toLongOrNull() ?: return s.map { if (it in '0'..'9') ZH_DIGITS[it - '0'] else "" }.joinToString("")
        if (v == 0L) return "零"
        if (v in 1..9) return ZH_DIGITS[v.toInt()]
        if (v in 10..19) return if (v == 10L) "十" else "十${ZH_DIGITS[(v % 10).toInt()]}"
        if (v in 20..99) {
            val t = ZH_DIGITS[(v / 10).toInt()]
            val o = if (v % 10 == 0L) "" else ZH_DIGITS[(v % 10).toInt()]
            return "${t}十${o}"
        }
        return s.map { if (it in '0'..'9') ZH_DIGITS[it - '0'] else "" }.joinToString("")
    }

    private fun hasVowel(s: String) = s.any { it in "aeiouy" }
    private fun isCjk(c: Char) = c.code in 0x4E00..0x9FFF || c.code in 0x3400..0x4DBF

    private fun writeMonoWav(samples: FloatArray, sr: Int, file: File): Long {
        val fade = min(samples.size / 4, (sr * 0.004f).toInt().coerceAtLeast(1))
        val pcm = ByteArray(samples.size * 2)
        for (i in samples.indices) {
            var v = samples[i].coerceIn(-1f, 1f)
            if (i < fade) v *= i.toFloat() / fade
            else if (i >= samples.size - fade) v *= (samples.size - 1 - i).toFloat() / fade
            val s = (v * 32767f).toInt().coerceIn(-32768, 32767)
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
            putInt(sr)
            putInt(sr * 2)
            putShort(2)
            putShort(16)
            put("data".toByteArray())
            putInt(pcm.size)
        }.array()
        BufferedOutputStream(FileOutputStream(file)).use { it.write(header); it.write(pcm) }
        return samples.size.toLong() * 1000L / sr.toLong()
    }

    fun release() {
        executor.execute {
            runCatching { tts?.release() }
            tts = null
            if (g2pHandle != 0L) {
                OpenPhonemizerNative.nativeReleaseSession(g2pHandle)
                g2pHandle = 0L
            }
        }
        executor.shutdown()
    }
}
