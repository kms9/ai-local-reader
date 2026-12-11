package app.logo.g2plab

import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {

    private lateinit var engine: G2pLabEngine
    private lateinit var sysTts: SystemTtsBridge
    private lateinit var splicer: WordAudioSplicer
    private lateinit var player: ExoPlayer

    private var config = LabConfig()
    private var spliceZhBase = SpliceZhBase.KOKORO

    private lateinit var statusTv: TextView
    private lateinit var sysTtsStatusTv: TextView
    private lateinit var inputEt: EditText
    private lateinit var traceTv: TextView
    private lateinit var playBtn: Button
    private lateinit var deepSeekBtn: Button
    private lateinit var sysTtsBtn: Button
    private lateinit var sysVoiceBtn: Button
    private lateinit var spliceBtn: Button
    private lateinit var spliceBaseBtn: Button
    private lateinit var distillBtn: Button

    private lateinit var swLlmDistilled: Switch
    private lateinit var swCmu: Switch
    private lateinit var swTech: Switch
    private lateinit var swDp: Switch
    private lateinit var swCamel: Switch
    private lateinit var swUpper: Switch
    private lateinit var swForceNeural: Switch
    private lateinit var swStressedA: Switch
    private lateinit var swMergeSentence: Switch
    private lateinit var sepLabelTv: TextView
    private lateinit var silenceLabelTv: TextView
    private lateinit var speedLabelTv: TextView

    private val presets = listOf(
        "GEPA/SkillOpt/SOP" to "第三个是以 GEPA 和 SkillOpt 为代表的、基于评估反馈的 SOP 文本能力优化机制。",
        "Excalidraw/Ghostty" to "这是 Excalidraw、Ghostty、SGLang 和 PyTorch 的本地统一音色测试。",
        "Xiaomi/HyperOS/K8s" to "在 Xiaomi 手机的 HyperOS 上部署 Kubernetes、Palantir、Anthropic Claude 与 DeepSeek 模型。",
        "SAF/Fp32/路径" to "使用 SAF 与 API 读写本地目录，Kokoro Fp32 1.25倍速，路径 apps/mobile/src/App.tsx。"
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        engine = G2pLabEngine(applicationContext)
        sysTts = SystemTtsBridge(applicationContext)
        splicer = WordAudioSplicer(applicationContext)
        player = ExoPlayer.Builder(this).build()

        val rootScroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#F6F7F5"))
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), dp(14), dp(14), dp(36))
        }
        rootScroll.addView(root)
        setContentView(rootScroll)

        // Respect status bar & nav bar insets under Android 15-17 edge-to-edge
        ViewCompat.setOnApplyWindowInsetsListener(rootScroll) { v, insets ->
            val sys = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(sys.left, sys.top, sys.right, sys.bottom)
            insets
        }

        // Title
        root.addView(TextView(this).apply {
            text = "G2P 调参实验室（独立 A/B 对照）"
            textSize = 20f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#1A221E"))
        })

        statusTv = TextView(this).apply {
            text = "正在加载 Kokoro FP32 与 OpenPhonemizer ONNX..."
            textSize = 12f
            setTextColor(Color.parseColor("#3E6B5D"))
            setPadding(0, dp(4), 0, dp(4))
        }
        root.addView(statusTv)

        sysTtsStatusTv = TextView(this).apply {
            text = "正在探测小米系统 TTS 引擎..."
            textSize = 11.5f
            setTextColor(Color.parseColor("#C2410C"))
            setPadding(0, 0, 0, dp(8))
        }
        root.addView(sysTtsStatusTv)

        // Preset Test Sentences
        root.addView(sectionTitle("1. 快捷测试句"))
        val presetWrap1 = hRow()
        val presetWrap2 = hRow()
        presets.forEachIndexed { idx, (label, sample) ->
            val btn = pillBtn(label, "#E6F0EC", "#2F5448") {
                inputEt.setText(sample)
            }
            if (idx < 2) presetWrap1.addView(btn) else presetWrap2.addView(btn)
        }
        root.addView(presetWrap1)
        root.addView(presetWrap2)

        // Input Box
        inputEt = EditText(this).apply {
            setText(presets[0].second)
            textSize = 14.5f
            minLines = 3
            setTextColor(Color.parseColor("#1A221E"))
            setBackgroundColor(Color.WHITE)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        root.addView(inputEt, lpMatch(top = dp(6)))

        // Play / Stop / DeepSeek Cloud Compare Row
        val playRow = hRow(top = dp(8))
        playBtn = Button(this).apply {
            text = "▶ 本地合成播放"
            setBackgroundColor(Color.parseColor("#3E6B5D"))
            setTextColor(Color.WHITE)
            setOnClickListener { runSynthesisAndPlay() }
        }
        deepSeekBtn = Button(this).apply {
            text = "☁ DeepSeek 对比"
            setBackgroundColor(Color.parseColor("#2563EB"))
            setTextColor(Color.WHITE)
            setOnClickListener { runDeepSeekTtsCompare() }
        }
        val stopBtn = Button(this).apply {
            text = "■ 停"
            setBackgroundColor(Color.parseColor("#EEF1EE"))
            setTextColor(Color.parseColor("#1A221E"))
            setOnClickListener {
                player.stop()
                sysTts.stop()
            }
        }
        playRow.addView(playBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.4f).apply { marginEnd = dp(6) })
        playRow.addView(deepSeekBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.4f).apply { marginEnd = dp(6) })
        playRow.addView(stopBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.7f))
        root.addView(playRow)

        // Xiaomi / Android System TTS Row
        val sysRow = hRow(top = dp(6))
        sysTtsBtn = Button(this).apply {
            text = "📱 小米系统 TTS 朗读"
            textSize = 13f
            isAllCaps = false
            setBackgroundColor(Color.parseColor("#EA580C"))
            setTextColor(Color.WHITE)
            setOnClickListener { runSystemTtsPlay() }
        }
        sysVoiceBtn = Button(this).apply {
            text = "切换系统音色"
            textSize = 12f
            isAllCaps = false
            setBackgroundColor(Color.parseColor("#FFEDD5"))
            setTextColor(Color.parseColor("#9A3412"))
            setOnClickListener {
                val label = sysTts.cycleNextVoice()
                sysTtsStatusTv.text = "当前系统音色：$label"
            }
        }
        sysRow.addView(sysTtsBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f).apply { marginEnd = dp(6) })
        sysRow.addView(sysVoiceBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f))
        root.addView(sysRow)

        // Word-Audio Cache & DSP Splicing Row (DeepSeek cached English word WAVs + local Chinese base)
        val spliceRow = hRow(top = dp(6))
        spliceBtn = Button(this).apply {
            text = "🧩 单词纯语音缓存重组播放"
            textSize = 13f
            isAllCaps = false
            setBackgroundColor(Color.parseColor("#0D9488"))
            setTextColor(Color.WHITE)
            setOnClickListener { runWordAudioSplicePlay() }
        }
        spliceBaseBtn = Button(this).apply {
            text = "底座: Kokoro"
            textSize = 12f
            isAllCaps = false
            setBackgroundColor(Color.parseColor("#CCFBF1"))
            setTextColor(Color.parseColor("#115E59"))
            setOnClickListener {
                spliceZhBase = if (spliceZhBase == SpliceZhBase.KOKORO) SpliceZhBase.XIAOMI_SYS else SpliceZhBase.KOKORO
                text = if (spliceZhBase == SpliceZhBase.KOKORO) "底座: Kokoro" else "底座: 小米TTS"
            }
        }
        spliceRow.addView(spliceBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.7f).apply { marginEnd = dp(6) })
        spliceRow.addView(spliceBaseBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.9f))
        root.addView(spliceRow)

        // One-tap LLM IPA Distillation button (distill current sentence English words -> local Kokoro IPA cache -> play!)
        distillBtn = Button(this).apply {
            text = "✨ DeepSeek 蒸馏本句难词音标 → 存入本地并用 Kokoro 播"
            textSize = 13f
            isAllCaps = false
            setBackgroundColor(Color.parseColor("#7C3AED"))
            setTextColor(Color.WHITE)
            setOnClickListener { runDeepSeekDistillAndPlay() }
        }
        root.addView(distillBtn, lpMatch(top = dp(6)))

        // Quick Strategy Presets (One-Tap A/B Comparison!)
        root.addView(sectionTitle("2. 一键 A/B 策略预设"))
        val stratRow = hRow()
        stratRow.addView(pillBtn("A: 神经优先(无DP/无CMU)", "#3E6B5D", "#FFFFFF") {
            applyConfig(config.copy(useCmuDiff = false, useTechLexicon = false, useDpCompound = false, useCamelSplit = false, forceAllEnglishNeural = false))
        })
        stratRow.addView(pillBtn("B: 强制全英文走神经", "#B0741E", "#FFFFFF") {
            applyConfig(config.copy(forceAllEnglishNeural = true, useDpCompound = false, useCamelSplit = false))
        })
        root.addView(stratRow)
        val stratRow2 = hRow(top = dp(4))
        stratRow2.addView(pillBtn("C: 原版词典+神经(无DP)", "#E6F0EC", "#2F5448") {
            applyConfig(config.copy(useCmuDiff = false, useTechLexicon = true, useDpCompound = false, useCamelSplit = true, forceAllEnglishNeural = false))
        })
        stratRow2.addView(pillBtn("D: 主App现状(24.7万+DP)", "#EEF1EE", "#1A221E") {
            applyConfig(config.copy(useCmuDiff = true, useTechLexicon = true, useDpCompound = true, useCamelSplit = true, forceAllEnglishNeural = false))
        })
        root.addView(stratRow2)

        // Granular Switches Card
        root.addView(sectionTitle("3. 细粒度模块开关（实时生效，无需重启）"))
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        swLlmDistilled = addSwitch(card, "✨ DeepSeek 蒸馏音标词库（离线本地最高优先级）", config.useLlmDistilled) { config = config.copy(useLlmDistilled = it) }
        swCmu = addSwitch(card, "CMUdict 6.8万差集词典", config.useCmuDiff) { config = config.copy(useCmuDiff = it) }
        swTech = addSwitch(card, "671词技术专词表", config.useTechLexicon) { config = config.copy(useTechLexicon = it) }
        swDp = addSwitch(card, "DP 多词拆词（关掉可防 Excalidraw 拆碎）", config.useDpCompound) { config = config.copy(useDpCompound = it) }
        swCamel = addSwitch(card, "CamelCase 驼峰拆词（OpenPhonemizer/SGLang）", config.useCamelSplit) { config = config.copy(useCamelSplit = it) }
        swUpper = addSwitch(card, "全大写缩写分读（SOP/GEPA）", config.useUpperSpell) { config = config.copy(useUpperSpell = it) }
        swForceNeural = addSwitch(card, "强制所有英文词走 OpenPhonemizer 神经模型", config.forceAllEnglishNeural) { config = config.copy(forceAllEnglishNeural = it) }
        swStressedA = addSwitch(card, "字母 A 使用重音 ˈA", config.useStressedA) { config = config.copy(useStressedA = it) }
        swMergeSentence = addSwitch(card, "整句不切分（避免中文顿号断句发怪）", config.mergeWholeSentence) { config = config.copy(mergeWholeSentence = it) }
        root.addView(card, lpMatch(top = dp(4)))

        // Letter Separator & Silence Scale & Speed
        root.addView(sectionTitle("4. 字母停顿 / silenceScale / 倍速"))
        sepLabelTv = TextView(this).apply { textSize = 12f; setTextColor(Color.parseColor("#526059")) }
        root.addView(sepLabelTv)
        val sepRow = hRow(top = dp(4))
        for (mode in LetterSepMode.values()) {
            sepRow.addView(pillBtn(mode.label, "#EEF1EE", "#1A221E") {
                config = config.copy(letterSepMode = mode)
                refreshParamLabels()
            })
        }
        root.addView(sepRow)

        silenceLabelTv = TextView(this).apply { textSize = 12f; setTextColor(Color.parseColor("#526059")); setPadding(0, dp(6), 0, 0) }
        root.addView(silenceLabelTv)
        val silRow = hRow(top = dp(4))
        for (s in listOf(0.2f, 0.4f, 0.7f, 1.0f)) {
            silRow.addView(pillBtn("sil=$s", "#EEF1EE", "#1A221E") {
                config = config.copy(silenceScale = s)
                refreshParamLabels()
            })
        }
        root.addView(silRow)

        speedLabelTv = TextView(this).apply { textSize = 12f; setTextColor(Color.parseColor("#526059")); setPadding(0, dp(6), 0, 0) }
        root.addView(speedLabelTv)
        val spdRow = hRow(top = dp(4))
        for (sp in listOf(1.0f, 1.15f, 1.25f, 1.5f)) {
            spdRow.addView(pillBtn("${sp}x", "#EEF1EE", "#1A221E") {
                config = config.copy(playbackSpeed = sp)
                refreshParamLabels()
            })
        }
        root.addView(spdRow)

        // Pipeline Inspector Card
        root.addView(sectionTitle("5. 逐词命中透视 & 最终音素流"))
        traceTv = TextView(this).apply {
            text = "点击「▶ 合成并播放」后，这里会实时显示每个英文词命中了哪一层（BASE / CMU / TECH / DP / NEURAL-G2P / SPELL）以及最终送入 Kokoro 的完整音素。"
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Color.parseColor("#1A221E"))
            setBackgroundColor(Color.WHITE)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        root.addView(traceTv, lpMatch(top = dp(4)))

        refreshParamLabels()

        // Init Android/Xiaomi System TTS
        sysTts.initAsync { summary ->
            runOnUiThread {
                sysTtsStatusTv.text = summary
            }
        }

        // Async warmup on launch
        val dispatcher = engine.executor.asCoroutineDispatcher()
        lifecycleScope.launch {
            if (intent?.getBooleanExtra("demo_sys_tts", false) == true) {
                runSystemTtsDemo()
            }
            val status = withContext(dispatcher) { engine.warmupBlocking() }
            statusTv.text = status
            if (intent?.getBooleanExtra("sweep", false) == true) {
                runAutomatedSweep()
            } else if (intent?.getBooleanExtra("demo_distill", false) == true) {
                runDistillDemo()
            } else if (intent?.getBooleanExtra("demo_splice", false) == true) {
                runWordSpliceDemo()
            }
        }
    }

    private fun runWordAudioSplicePlay() {
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        spliceBtn.isEnabled = false
        spliceBtn.text = "🧩 单词缓存 + 音频重组中..."
        val snapCfg = config
        val snapBase = spliceZhBase

        lifecycleScope.launch {
            if (snapBase == SpliceZhBase.XIAOMI_SYS) {
                sysTts.awaitReady(8_000L)
            }
            val outFile = java.io.File(cacheDir, "spliced_${System.currentTimeMillis()}.wav")
            val rep = withContext(kotlinx.coroutines.Dispatchers.IO) {
                splicer.synthesizeSpliced(
                    rawText = text,
                    zhBase = snapBase,
                    kokoroEngine = engine,
                    kokoroConfig = snapCfg,
                    sysTts = sysTts,
                    outFile = outFile
                )
            }
            spliceBtn.isEnabled = true
            spliceBtn.text = "🧩 单词纯语音缓存重组播放"

            val sb = StringBuilder()
            if (rep.error != null) {
                sb.append("🧩 重组失败: ${rep.error}\n")
            } else {
                sb.append("🧩 单词纯语音缓存重组完成（底座=${rep.zhBase.label}，原生倍速=${snapCfg.playbackSpeed}x）\n")
                sb.append("总耗时: ${rep.totalMs}ms (中文=${rep.zhSynthMs}ms | 词音API=${rep.apiFetchMs}ms | DSP拼接=${rep.dspMs}ms)\n")
                sb.append("缓存命中: ${rep.cacheHits} 词 | 新拉取: ${rep.cacheMisses} 词 | 本地词音库: ${rep.totalCachedWords} 词 (${rep.totalCacheBytes / 1024} KB)\n")
                sb.append("成片音频时长: ${rep.audioDurationMs}ms\n")
                sb.append("----------------------------------------\n")
                for (w in rep.wordLogs) {
                    val tag = if (w.cacheHit) "CACHE-HIT 0ms" else "API-FETCH ${w.fetchMs}ms"
                    val err = if (w.error != null) " ERR=${w.error}" else ""
                    sb.append("  [${tag}] ${w.word} -> 裁剪后 ${w.trimmedDurMs}ms (${w.fileBytes / 1024} KB)$err\n")
                }
                sb.append("----------------------------------------\n")
                sb.append("拼接时间轴:\n${rep.timelineSummary}")
            }
            traceTv.text = sb.toString()

            rep.wavFile?.let { file ->
                player.stop()
                player.setPlaybackSpeed(1.0f)
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runWordSpliceDemo() {
        val outDir = java.io.File(getExternalFilesDir(null), "splice_wavs").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        lifecycleScope.launch {
            sysTts.awaitReady(8_000L)
            val snapCfg = config
            val cases = listOf(
                Triple("01_gepa_skillopt_kokoro_cold", presets[0].second, SpliceZhBase.KOKORO),
                Triple("02_gepa_skillopt_kokoro_warm", presets[0].second, SpliceZhBase.KOKORO),
                Triple("03_gepa_skillopt_xiaomi_warm", presets[0].second, SpliceZhBase.XIAOMI_SYS),
                Triple("04_excalidraw_ghostty_kokoro", presets[1].second, SpliceZhBase.KOKORO),
                Triple("05_xiaomi_hyperos_k8s_kokoro", presets[2].second, SpliceZhBase.KOKORO)
            )
            val sb = StringBuilder("=== WORD AUDIO CACHE & DSP SPLICING DEMO ===\n")
            var playFile: java.io.File? = null
            for ((name, txt, base) in cases) {
                val dest = java.io.File(outDir, "$name.wav")
                val rep = withContext(kotlinx.coroutines.Dispatchers.IO) {
                    splicer.synthesizeSpliced(txt, base, engine, snapCfg, sysTts, dest)
                }
                if (name == "02_gepa_skillopt_kokoro_warm") playFile = dest
                val line = "$name [${base.label}]: total=${rep.totalMs}ms (zh=${rep.zhSynthMs}ms api=${rep.apiFetchMs}ms dsp=${rep.dspMs}ms) dur=${rep.audioDurationMs}ms hits=${rep.cacheHits} misses=${rep.cacheMisses} cache=${rep.totalCachedWords}w/${rep.totalCacheBytes / 1024}KB"
                android.util.Log.i("WordSpliceDemo", line)
                sb.append(line).append("\n")
                sb.append("  timeline: ").append(rep.timelineSummary).append("\n")
            }
            java.io.File(outDir, "summary.txt").writeText(sb.toString())
            traceTv.text = sb.toString()
            playFile?.let { file ->
                player.stop()
                player.setPlaybackSpeed(1.0f)
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runSystemTtsPlay() {
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        sysTtsBtn.isEnabled = false
        sysTtsBtn.text = "系统 TTS 合成中..."
        val speed = config.playbackSpeed
        lifecycleScope.launch {
            val ok = sysTts.awaitReady()
            if (!ok) {
                sysTtsBtn.isEnabled = true
                sysTtsBtn.text = "📱 小米系统 TTS 朗读"
                traceTv.text = "📱 系统 TTS 未就绪：${sysTts.enginesSummary}"
                return@launch
            }
            val outFile = java.io.File(cacheDir, "sys_tts_${System.currentTimeMillis()}.wav")
            val res = withContext(kotlinx.coroutines.Dispatchers.IO) {
                sysTts.synthesizeToWav(text, speed, outFile)
            }
            sysTtsBtn.isEnabled = true
            sysTtsBtn.text = "📱 小米系统 TTS 朗读"

            if (res.error != null) {
                traceTv.text = "📱 小米系统 TTS 失败：${res.error}\n${sysTts.enginesSummary}"
                return@launch
            }

            if (res.usedDirectSpeakFallback) {
                traceTv.text = "📱 小米系统 TTS（直播模式，不支持落盘 WAV）\n引擎: ${res.enginePkg} | 音色: ${res.voiceName} | 倍速: ${speed}x\n原文: $text"
                return@launch
            }

            val rtf = if (res.audioDurationMs > 0) res.synthMs.toFloat() / res.audioDurationMs.toFloat() else 0f
            val netTag = if (res.isNetworkVoice) "需联网" else "纯离线"
            traceTv.text = buildString {
                append("📱 小米系统 TTS 合成成功（支持落盘 WAV！）\n")
                append("引擎: ${res.enginePkg}\n")
                append("音色: ${res.voiceName} ($netTag)\n")
                append("耗时: ${res.synthMs}ms | 音频: ${res.audioDurationMs}ms | 采样率: ${res.sampleRate}Hz | RTF=${"%.2f".format(rtf)} | 体积: ${res.fileBytes / 1024} KB\n")
                append("原文: $text")
            }
            res.wavFile?.let { file ->
                player.stop()
                player.setPlaybackSpeed(1.0f)
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runSystemTtsDemo() {
        val outDir = java.io.File(getExternalFilesDir(null), "sys_tts_wavs").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        lifecycleScope.launch {
            val ok = sysTts.awaitReady(10_000L)
            val sb = StringBuilder("=== XIAOMI SYSTEM TTS DEMO ===\n")
            sb.append(sysTts.enginesSummary).append("\n")
            sb.append("可用音色列表 (${sysTts.availableVoices.size}):\n")
            sysTts.availableVoices.take(20).forEachIndexed { idx, v ->
                sb.append("  [$idx] ${v.name} | locale=${v.locale} | net=${v.isNetworkConnectionRequired} | qual=${v.quality}\n")
            }
            sb.append("\n")
            if (!ok) {
                java.io.File(outDir, "summary.txt").writeText(sb.toString())
                traceTv.text = sb.toString()
                return@launch
            }
            val cases = listOf(
                "01_gepa_skillopt_sop" to presets[0].second,
                "02_excalidraw_ghostty" to presets[1].second,
                "03_xiaomi_hyperos_k8s" to presets[2].second,
                "04_saf_fp32_path" to presets[3].second
            )
            var playFile: java.io.File? = null
            for ((name, txt) in cases) {
                val dest = java.io.File(outDir, "$name.wav")
                val res = withContext(kotlinx.coroutines.Dispatchers.IO) {
                    sysTts.synthesizeToWav(txt, 1.25f, dest)
                }
                if (name == "01_gepa_skillopt_sop" && res.wavFile != null) playFile = res.wavFile
                val rtf = if (res.audioDurationMs > 0) res.synthMs.toFloat() / res.audioDurationMs.toFloat() else 0f
                val line = "$name: synth=${res.synthMs}ms dur=${res.audioDurationMs}ms sr=${res.sampleRate}Hz bytes=${res.fileBytes} rtf=${"%.2f".format(rtf)} fallback=${res.usedDirectSpeakFallback} err=${res.error}"
                android.util.Log.i("XiaomiSysTtsDemo", line)
                sb.append(line).append("\n")
            }
            java.io.File(outDir, "summary.txt").writeText(sb.toString())
            traceTv.text = sb.toString()
            playFile?.let { file ->
                player.stop()
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runDistillDemo() {
        val dispatcher = engine.executor.asCoroutineDispatcher()
        val outDir = java.io.File(getExternalFilesDir(null), "distill_wavs").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        val demoCases = listOf(
            "01_gepa_skillopt_WITHOUT_distill" to (presets[0].second to LabConfig(useLlmDistilled = false)),
            "02_gepa_skillopt_WITH_distill" to (presets[0].second to LabConfig(useLlmDistilled = true)),
            "03_excalidraw_ghostty_WITH_distill" to (presets[1].second to LabConfig(useLlmDistilled = true)),
            "04_xiaomi_hyperos_k8s_WITH_distill" to (presets[2].second to LabConfig(useLlmDistilled = true))
        )
        lifecycleScope.launch {
            val sb = StringBuilder("=== DEEPSEEK LLM IPA DISTILLATION DEMO (Kokoro FP32 zf_045 1.25x) ===\n")
            sb.append("本地蒸馏词库条目: ${engine.llmDistilledCount()} (${engine.llmDistilledFile.length()} bytes)\n\n")
            var playFile: java.io.File? = null
            for ((name, pair) in demoCases) {
                val (txt, cfg) = pair
                val rep = withContext(dispatcher) { engine.synthesizeBlocking(txt, cfg) }
                val dest = java.io.File(outDir, "$name.wav")
                rep.wavFile?.copyTo(dest, overwrite = true)
                if (name == "02_gepa_skillopt_WITH_distill") playFile = dest
                val traceSummary = rep.traces.joinToString(" | ") { "${it.word}[${it.layer}]" }
                val line = "$name: dur=${rep.audioDurationMs}ms synth=${rep.synthMs}ms g2p=${rep.g2pMs}ms rtf=${"%.2f".format(rep.rtf)} :: $traceSummary"
                android.util.Log.i("G2pDistillDemo", line)
                sb.append(line).append("\n")
            }
            java.io.File(outDir, "summary.txt").writeText(sb.toString())
            traceTv.text = sb.toString()
            playFile?.let { file ->
                player.stop()
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runDeepSeekDistillAndPlay() {
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        val terms = engine.extractEnglishTerms(text)
        if (terms.isEmpty()) {
            traceTv.text = "当前文本未提取到英文词条，无需蒸馏。"
            return
        }
        val keyFile = java.io.File(getExternalFilesDir(null), "deepseek_key.txt")
        if (!keyFile.exists()) {
            traceTv.text = "未找到本地 Key 文件: ${keyFile.absolutePath}"
            return
        }
        val apiKey = keyFile.readText(Charsets.UTF_8).trim()
        if (apiKey.isEmpty()) {
            traceTv.text = "DeepSeek API Key 为空"
            return
        }

        distillBtn.isEnabled = false
        distillBtn.text = "✨ DeepSeek 正在蒸馏 ${terms.size} 个词的音标..."
        val snapCfg = config.copy(useLlmDistilled = true)
        val cpuDispatcher = engine.executor.asCoroutineDispatcher()

        lifecycleScope.launch {
            val apiResult = withContext(kotlinx.coroutines.Dispatchers.IO) {
                val t0 = System.nanoTime()
                runCatching {
                    val sysPrompt = """
                        You are an expert English phonetics & Kokoro TTS (Misaki US-English IPA) lexicon compiler.
                        Convert each given technical term into space-separated Kokoro Misaki IPA tokens.
                        EXACT Kokoro Misaki US-English phoneme inventory (ONLY use these symbols, separated by single spaces):
                        - Consonants: b d f h j k l m n p s t v w z ɡ ŋ ɹ ʃ ʒ θ ð ʧ ʤ
                        - Vowels: a i u æ ɑ ɔ ə ɛ ɜ ɪ ʊ ʌ
                        - Misaki Diphthongs: A (=eɪ), I (=aɪ), O (=oʊ), W (=aʊ), Y (=ɔɪ)
                        - Stress: ˈ (primary), ˌ (secondary)
                        - Letter-by-letter acronym separator: — (em-dash between spelled letters)
                        Letter names: A: ˈ A | B: b ˈ i | C: s ˈ i | D: d ˈ i | E: ˈ i | F: ˈ ɛ f | G: ʤ ˈ i | H: ˈ A ʧ | I: ˈ I | J: ʤ ˈ A | K: k ˈ A | L: ˈ ɛ l | M: ˈ ɛ m | N: ˈ ɛ n | O: ˈ O | P: p ˈ i | Q: k j ˈ u | R: ˈ ɑ ɹ | S: ˈ ɛ s | T: t ˈ i | U: j ˈ u | V: v ˈ i | W: d ˈ ʌ b ə l j u | X: ˈ ɛ k s | Y: w ˈ I | Z: z ˈ i
                        Return STRICT JSON object mapping each exact lowercase term key to its space-separated Misaki IPA string.
                    """.trimIndent()
                    val userPrompt = "Sentence context: $text\nGenerate Kokoro Misaki US-English IPA for these terms: ${terms.joinToString(", ")}"

                    val url = java.net.URL("https://api.deepseek.com/chat/completions")
                    val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 15_000
                        readTimeout = 30_000
                        doOutput = true
                        setRequestProperty("Authorization", "Bearer $apiKey")
                        setRequestProperty("Content-Type", "application/json")
                    }
                    val bodyJson = org.json.JSONObject().apply {
                        put("model", "deepseek-chat")
                        put("temperature", 0.1)
                        put("response_format", org.json.JSONObject().put("type", "json_object"))
                        put("messages", org.json.JSONArray().apply {
                            put(org.json.JSONObject().put("role", "system").put("content", sysPrompt))
                            put(org.json.JSONObject().put("role", "user").put("content", userPrompt))
                        })
                    }.toString()
                    conn.outputStream.use { it.write(bodyJson.toByteArray(Charsets.UTF_8)) }
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        val err = conn.errorStream?.bufferedReader()?.readText()?.take(240) ?: "HTTP $code"
                        error("HTTP $code: $err")
                    }
                    val respText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                    val respObj = org.json.JSONObject(respText)
                    val content = respObj.getJSONArray("choices").getJSONObject(0).getJSONObject("message").getString("content")
                    val usage = respObj.optJSONObject("usage")
                    val totalTokens = usage?.optInt("total_tokens", 0) ?: 0
                    val mapObj = org.json.JSONObject(content)
                    val parsed = LinkedHashMap<String, String>()
                    val keys = mapObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        parsed[k] = mapObj.optString(k, "")
                    }
                    val ms = (System.nanoTime() - t0) / 1_000_000L
                    Triple(parsed, totalTokens, ms)
                }
            }

            distillBtn.isEnabled = true
            distillBtn.text = "✨ DeepSeek 蒸馏本句难词音标 → 存入本地并用 Kokoro 播"

            apiResult.onFailure { e ->
                traceTv.text = "✨ DeepSeek 音标蒸馏失败: ${e.message}"
                return@launch
            }

            val (parsed, totalTokens, apiMs) = apiResult.getOrThrow()
            val accepted = withContext(cpuDispatcher) { engine.upsertLlmDistilledEntries(parsed) }
            applyConfig(snapCfg)
            statusTv.text = "✨ 已写入本地蒸馏词库（共 ${engine.llmDistilledCount()} 词，${engine.llmDistilledFile.length()} B）"

            val report = withContext(cpuDispatcher) { engine.synthesizeBlocking(text, snapCfg) }
            val sb = StringBuilder()
            sb.append("✨ DeepSeek 音标蒸馏成功！\n")
            sb.append("API耗时: ${apiMs}ms | Tokens: $totalTokens | 新增/更新: ${accepted.size} 词 | 本地总词库: ${engine.llmDistilledCount()} 词 (${engine.llmDistilledFile.length()} B)\n")
            sb.append("本地 Kokoro 合成: ${report.synthMs}ms | 音频: ${report.audioDurationMs}ms | RTF=${"%.2f".format(report.rtf)}\n")
            sb.append("----------------------------------------\n")
            for ((k, v) in accepted) {
                sb.append("  [蒸馏入库] $k -> ${v.joinToString(" ")}\n")
            }
            sb.append("----------------------------------------\n")
            for (tr in report.traces) {
                sb.append("[${tr.layer}] ${tr.word} -> ${tr.phones}\n")
            }
            traceTv.text = sb.toString()

            report.wavFile?.let { file ->
                player.stop()
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun runAutomatedSweep() {
        val dispatcher = engine.executor.asCoroutineDispatcher()
        val outDir = java.io.File(getExternalFilesDir(null), "sweep_wavs").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        val cases = listOf(
            "01_excalidraw_dp_on_split" to ("这是 Excalidraw、Ghostty、OpenPhonemizer 和 SGLang 的神经发音测试。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = true, useCamelSplit = true, mergeWholeSentence = false, letterSepMode = LetterSepMode.COMMA, silenceScale = 1.0f)),
            "02_excalidraw_neural_clean" to ("这是 Excalidraw、Ghostty、OpenPhonemizer 和 SGLang 的神经发音测试。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, useCamelSplit = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.SPACE, silenceScale = 0.4f)),
            "03_gepa_space_sil04" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.SPACE, silenceScale = 0.4f)),
            "04_gepa_comma_sil02" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.COMMA, silenceScale = 0.2f)),
            "05_gepa_comma_sil04" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.COMMA, silenceScale = 0.4f)),
            "06_gepa_comma_sil07" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.COMMA, silenceScale = 0.7f)),
            "07_gepa_dash_sil04" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.DASH, silenceScale = 0.4f)),
            "08_gepa_none_sil04" to ("第三个是以 GEPA 和 SOP 为代表的系统。" to LabConfig(useCmuDiff = true, useTechLexicon = true, useDpCompound = false, mergeWholeSentence = true, letterSepMode = LetterSepMode.NONE, silenceScale = 0.4f))
        )
        lifecycleScope.launch {
            val sb = StringBuilder("=== AUTOMATED SWEEP RESULTS ===\n")
            for ((name, pair) in cases) {
                val (txt, cfg) = pair
                val rep = withContext(dispatcher) { engine.synthesizeBlocking(txt, cfg) }
                rep.wavFile?.copyTo(java.io.File(outDir, "$name.wav"), overwrite = true)
                val traceSummary = rep.traces.joinToString(" | ") { "${it.word}[${it.layer}]" }
                val line = "$name: dur=${rep.audioDurationMs}ms synth=${rep.synthMs}ms g2p=${rep.g2pMs}ms rtf=${"%.2f".format(rep.rtf)} :: $traceSummary"
                android.util.Log.i("G2pLabSweep", line)
                sb.append(line).append("\n")
            }
            java.io.File(outDir, "summary.txt").writeText(sb.toString())
            traceTv.text = sb.toString()
        }
    }

    private fun applyConfig(next: LabConfig) {
        config = next
        swLlmDistilled.isChecked = next.useLlmDistilled
        swCmu.isChecked = next.useCmuDiff
        swTech.isChecked = next.useTechLexicon
        swDp.isChecked = next.useDpCompound
        swCamel.isChecked = next.useCamelSplit
        swUpper.isChecked = next.useUpperSpell
        swForceNeural.isChecked = next.forceAllEnglishNeural
        swStressedA.isChecked = next.useStressedA
        swMergeSentence.isChecked = next.mergeWholeSentence
        refreshParamLabels()
    }

    private fun refreshParamLabels() {
        sepLabelTv.text = "当前字母分隔：${config.letterSepMode.label}"
        silenceLabelTv.text = "当前停顿缩放 silenceScale：${config.silenceScale}"
        speedLabelTv.text = "当前倍速：${config.playbackSpeed}x | 音色：${config.speakerId}"
    }

    private fun runDeepSeekTtsCompare() {
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        val keyFile = java.io.File(getExternalFilesDir(null), "deepseek_key.txt")
        if (!keyFile.exists()) {
            traceTv.text = "未找到本地 Key 文件: ${keyFile.absolutePath}"
            return
        }
        val apiKey = keyFile.readText(Charsets.UTF_8).trim()
        if (apiKey.isEmpty()) {
            traceTv.text = "DeepSeek API Key 为空"
            return
        }

        deepSeekBtn.isEnabled = false
        deepSeekBtn.text = "云端合成中..."
        lifecycleScope.launch {
            val result = withContext(kotlinx.coroutines.Dispatchers.IO) {
                val t0 = System.nanoTime()
                runCatching {
                    val url = java.net.URL("https://api.deepseek.com/v1/tools/tts")
                    val conn = (url.openConnection() as java.net.HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 15_000
                        readTimeout = 30_000
                        doOutput = true
                        setRequestProperty("Authorization", "Bearer $apiKey")
                        setRequestProperty("Content-Type", "application/json")
                    }
                    val escaped = org.json.JSONObject().apply {
                        put("text", text)
                        put("voice_id", "stella")
                        put("format", "wav")
                        put("filter_markdown", true)
                    }.toString()
                    conn.outputStream.use { it.write(escaped.toByteArray(Charsets.UTF_8)) }
                    val code = conn.responseCode
                    if (code !in 200..299) {
                        val err = conn.errorStream?.bufferedReader()?.readText()?.take(240) ?: "HTTP $code"
                        error("HTTP $code: $err")
                    }
                    val wavBytes = conn.inputStream.use { it.readBytes() }
                    // Fix streaming WAV 0xFFFFFFFF header lengths so ExoPlayer plays cleanly
                    if (wavBytes.size > 44 && wavBytes[0] == 'R'.code.toByte() && wavBytes[1] == 'I'.code.toByte()) {
                        val riffSize = wavBytes.size - 8
                        wavBytes[4] = (riffSize and 0xFF).toByte()
                        wavBytes[5] = ((riffSize shr 8) and 0xFF).toByte()
                        wavBytes[6] = ((riffSize shr 16) and 0xFF).toByte()
                        wavBytes[7] = ((riffSize shr 24) and 0xFF).toByte()
                        val dataSize = wavBytes.size - 44
                        wavBytes[40] = (dataSize and 0xFF).toByte()
                        wavBytes[41] = ((dataSize shr 8) and 0xFF).toByte()
                        wavBytes[42] = ((dataSize shr 16) and 0xFF).toByte()
                        wavBytes[43] = ((dataSize shr 24) and 0xFF).toByte()
                    }
                    val outFile = java.io.File(cacheDir, "deepseek_${System.currentTimeMillis()}.wav")
                    outFile.writeBytes(wavBytes)
                    val ms = (System.nanoTime() - t0) / 1_000_000L
                    Triple(outFile, wavBytes.size, ms)
                }
            }

            deepSeekBtn.isEnabled = true
            deepSeekBtn.text = "☁ DeepSeek 对比"
            result.onSuccess { (file, size, ms) ->
                traceTv.text = "☁ DeepSeek 云端 TTS (stella) 合成成功\n延迟: ${ms}ms | 体积: ${size / 1024} KB\n原文: $text"
                player.stop()
                player.setPlaybackSpeed(1.0f)
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }.onFailure { e ->
                traceTv.text = "☁ DeepSeek 云端 TTS 失败: ${e.message}"
            }
        }
    }

    private fun runSynthesisAndPlay() {
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        playBtn.isEnabled = false
        playBtn.text = "合成中..."
        val snapCfg = config
        val dispatcher = engine.executor.asCoroutineDispatcher()

        lifecycleScope.launch {
            val report = withContext(dispatcher) {
                engine.synthesizeBlocking(text, snapCfg)
            }
            playBtn.isEnabled = true
            playBtn.text = "▶ 本地合成播放"

            val sb = StringBuilder()
            if (report.error != null) {
                sb.append("错误: ${report.error}\n")
            } else {
                sb.append("耗时: G2P=${report.g2pMs}ms | Kokoro=${report.synthMs}ms | 音频=${report.audioDurationMs}ms | RTF=${"%.2f".format(report.rtf)}\n")
                sb.append("----------------------------------------\n")
                for (tr in report.traces) {
                    val msStr = if (tr.elapsedMs > 0) " (${tr.elapsedMs}ms)" else ""
                    sb.append("[${tr.layer}]$msStr ${tr.word} -> ${tr.phones}\n")
                }
                sb.append("----------------------------------------\n")
                sb.append("最终音素流:\n${report.finalTokens}")
            }
            traceTv.text = sb.toString()

            report.wavFile?.let { file ->
                player.stop()
                player.setPlaybackSpeed(1.0f)
                player.setMediaItem(MediaItem.fromUri(Uri.fromFile(file)))
                player.prepare()
                player.play()
            }
        }
    }

    private fun sectionTitle(title: String) = TextView(this).apply {
        text = title
        textSize = 13.5f
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.parseColor("#2F5448"))
        setPadding(0, dp(12), 0, dp(4))
    }

    private fun hRow(top: Int = 0) = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        layoutParams = lpMatch(top = top)
    }

    private fun pillBtn(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): Button {
        return Button(this).apply {
            text = label
            textSize = 11.5f
            isAllCaps = false
            setBackgroundColor(Color.parseColor(bgHex))
            setTextColor(Color.parseColor(fgHex))
            setPadding(dp(8), dp(4), dp(8), dp(4))
            minHeight = dp(36)
            minimumHeight = dp(36)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                marginEnd = dp(6)
            }
            setOnClickListener { onClick() }
        }
    }

    private fun addSwitch(parent: LinearLayout, label: String, initVal: Boolean, onChange: (Boolean) -> Unit): Switch {
        val sw = Switch(this).apply {
            text = label
            textSize = 13f
            isChecked = initVal
            setTextColor(Color.parseColor("#1A221E"))
            setPadding(0, dp(5), 0, dp(5))
            setOnCheckedChangeListener { _, checked -> onChange(checked) }
        }
        parent.addView(sw, lpMatch())
        return sw
    }

    private fun lpMatch(top: Int = 0) = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT
    ).apply { topMargin = top }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    override fun onDestroy() {
        super.onDestroy()
        player.release()
        sysTts.release()
        engine.release()
    }
}
