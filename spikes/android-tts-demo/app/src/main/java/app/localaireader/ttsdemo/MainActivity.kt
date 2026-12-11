package app.localaireader.ttsdemo

import android.os.Bundle
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import app.localaireader.ttsdemo.engine.PlayUiStatus
import app.localaireader.ttsdemo.engine.SherpaTtsEngine
import app.localaireader.ttsdemo.engine.SlidingWindowTtsCoordinator
import app.localaireader.ttsdemo.engine.TtsModelKind
import app.localaireader.ttsdemo.engine.VoicePreset
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import java.io.File

class MainActivity : AppCompatActivity() {

    private lateinit var coordinator: SlidingWindowTtsCoordinator

    private lateinit var rgModel: RadioGroup
    private lateinit var rbKokoroFp32: RadioButton
    private lateinit var rbMatcha: RadioButton
    private lateinit var cbNativeSpeed: CheckBox
    private lateinit var spinnerVoice: Spinner
    private lateinit var spinnerSpeed: Spinner
    private lateinit var spinnerThreads: Spinner
    private lateinit var tvTelemetry: TextView
    private lateinit var tvCurrentSegment: TextView
    private lateinit var etInput: EditText

    private var activeBookTextOverride: String? = null
    private var currentVoicePresets: List<VoicePreset> = SherpaTtsEngine.KOKORO_VOICES
    private val speedOptions = listOf(0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f)
    private val threadOptions = listOf(4, 6, 8)

    companion object {
        private val PRESET_SOP = """
            形成一套可落地的流程：原始 SOP 素材，到按本体规范建模，到产出 Ontology 加 Skills 和 Tools，再用端到端评估验证并持续改进，从而更好地驱动 Agent。
        """.trimIndent()

        private val PRESET_LONG = """
            你好，欢迎使用 Local AI Reader。这是一段采用三层根治架构优化后的端侧离线流式朗读测试。
            第一层策略是首段小步快跑，先把开头几十个字快速送进模型，让你在最短时间内听到第一声。
            在你收听当前段落的同时，后台专用单线程推理引擎已经开始并行合成接下来的几个段落，并提前挂载到 Media3 ExoPlayer 动态播放队列中。
            这样一来，当你读完前一段时，下一段能够无缝衔接，彻底消除以前播完一句再死等两三秒的卡段感。
            与此同时，我们还会测试英文技术词的中英混读表现，比如 API、SDK、Media3、ExoPlayer、GitHub、TypeScript 以及 React Native。
            你现在可以直接在上方切换 1.25x、1.5x 或 2.0x 倍速，感受一下实时变速不变调、零重新合成的流畅体验。
        """.trimIndent()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val rootScroll = findViewById<View>(R.id.rootScroll)
        ViewCompat.setOnApplyWindowInsetsListener(rootScroll) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val modelsDir = File(filesDir, "models")
        val cacheBase = filesDir
        coordinator = SlidingWindowTtsCoordinator(
            context = this,
            modelsRootDir = modelsDir,
            cacheBaseDir = cacheBase,
            maxPrefetchAhead = 6
        )

        bindViews()
        setupSelectors()
        setupButtons()
        observeState()

        etInput.setText(PRESET_LONG)

        // App-launch async model preload (Kokoro FP32, 6 threads) — zero UI block!
        coordinator.warmup(TtsModelKind.KOKORO_V1_1_FP32, numThreads = 6)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_RUNNING_LOW) {
            coordinator.releaseModelIfIdle()
        }
    }

    private fun bindViews() {
        rgModel = findViewById(R.id.rgModel)
        rbKokoroFp32 = findViewById(R.id.rbKokoroFp32)
        rbMatcha = findViewById(R.id.rbMatcha)
        cbNativeSpeed = findViewById(R.id.cbNativeSpeed)
        spinnerVoice = findViewById(R.id.spinnerVoice)
        spinnerSpeed = findViewById(R.id.spinnerSpeed)
        spinnerThreads = findViewById(R.id.spinnerThreads)
        tvTelemetry = findViewById(R.id.tvTelemetry)
        tvCurrentSegment = findViewById(R.id.tvCurrentSegment)
        etInput = findViewById(R.id.etInput)
    }

    private fun setupSelectors() {
        refreshVoiceSpinner(TtsModelKind.KOKORO_V1_1_FP32)

        rgModel.setOnCheckedChangeListener { _, checkedId ->
            val kind = if (checkedId == R.id.rbMatcha) {
                TtsModelKind.MATCHA_ZH_EN
            } else {
                TtsModelKind.KOKORO_V1_1_FP32
            }
            refreshVoiceSpinner(kind)
            val threads = threadOptions.getOrNull(spinnerThreads.selectedItemPosition) ?: 6
            coordinator.warmup(kind, threads)
        }

        spinnerSpeed.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            speedOptions.map { "${it}x" }
        )
        spinnerSpeed.setSelection(2) // 1.25x default per user preference
        spinnerSpeed.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                coordinator.setPlaybackSpeed(speedOptions[position])
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }

        spinnerThreads.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            threadOptions.map { "$it 线程" }
        )
        spinnerThreads.setSelection(1) // 6 threads default for Snapdragon 8 Elite
    }

    private fun refreshVoiceSpinner(kind: TtsModelKind) {
        currentVoicePresets = when (kind) {
            TtsModelKind.KOKORO_V1_1_FP32 -> SherpaTtsEngine.KOKORO_VOICES
            TtsModelKind.MATCHA_ZH_EN -> SherpaTtsEngine.MATCHA_VOICES
        }
        spinnerVoice.adapter = ArrayAdapter(
            this,
            android.R.layout.simple_spinner_dropdown_item,
            currentVoicePresets.map { it.label }
        )
        spinnerVoice.setSelection(0)
    }

    private fun setupButtons() {
        findViewById<Button>(R.id.btnPresetSop).setOnClickListener {
            activeBookTextOverride = null
            etInput.setText(PRESET_SOP)
        }
        findViewById<Button>(R.id.btnPresetLong).setOnClickListener {
            activeBookTextOverride = null
            etInput.setText(PRESET_LONG)
        }
        findViewById<Button>(R.id.btnPresetBook100k).setOnClickListener {
            val book = build100kBook()
            activeBookTextOverride = book
            etInput.setText("[已加载十万字整书压测语料：共 ${book.length} 字，滑动窗口按需合成不会卡死 UI，点击开始流式播放或点「跳第800段」体验秒跳]")
            Toast.makeText(this, "已加载 ${book.length} 字整书压测语料", Toast.LENGTH_SHORT).show()
        }
        findViewById<Button>(R.id.btnJump800).setOnClickListener {
            if (activeBookTextOverride == null) {
                activeBookTextOverride = build100kBook()
                etInput.setText("[已自动加载十万字整书语料并跳转至第 800 段]")
            }
            val cur = coordinator.state.value
            if (cur.totalSegments >= 800) {
                coordinator.jumpToSegment(800)
            } else {
                startPlayback(startIndex = 800)
            }
        }

        findViewById<Button>(R.id.btnPlay).setOnClickListener {
            startPlayback(startIndex = 0)
        }
        findViewById<Button>(R.id.btnPauseResume).setOnClickListener {
            coordinator.togglePauseResume()
        }
        findViewById<Button>(R.id.btnStop).setOnClickListener {
            coordinator.stop()
        }
        findViewById<Button>(R.id.btnPrev).setOnClickListener {
            coordinator.skipPrev()
        }
        findViewById<Button>(R.id.btnNext).setOnClickListener {
            coordinator.skipNext()
        }
        findViewById<Button>(R.id.btnClearCache).setOnClickListener {
            coordinator.clearCache()
            Toast.makeText(this, "已清空临时段缓存", Toast.LENGTH_SHORT).show()
        }
    }

    private fun startPlayback(startIndex: Int) {
        val textToSpeak = activeBookTextOverride ?: etInput.text.toString()
        val modelKind = if (rbMatcha.isChecked) {
            TtsModelKind.MATCHA_ZH_EN
        } else {
            TtsModelKind.KOKORO_V1_1_FP32
        }
        val speakerId = currentVoicePresets.getOrNull(spinnerVoice.selectedItemPosition)?.speakerId ?: 0
        val speed = speedOptions.getOrNull(spinnerSpeed.selectedItemPosition) ?: 1.25f
        val threads = threadOptions.getOrNull(spinnerThreads.selectedItemPosition) ?: 6
        val nativeSpeed = cbNativeSpeed.isChecked

        coordinator.startStreaming(
            rawText = textToSpeak,
            modelKind = modelKind,
            numThreads = threads,
            provider = "cpu",
            speakerId = speakerId,
            playbackSpeed = speed,
            nativeSpeedMode = nativeSpeed,
            startSegmentIndex = startIndex
        )
    }

    private fun observeState() {
        lifecycleScope.launch {
            coordinator.state.collectLatest { st ->
                val sb = StringBuilder()
                sb.appendLine("状态: ${st.status.label} | 模型: ${st.modelKind.id}")
                val modeTag = if (st.nativeSpeedMode) "原生倍速" else "Media3变速"
                sb.appendLine("配置: CPU ${st.numThreads}线程 | 音色=${st.speakerId} | ${st.playbackSpeed}x($modeTag) | ${st.sampleRate}Hz")
                sb.appendLine("延迟: 模型加载=${st.modelLoadMs}ms | 首播出音=${st.firstAudioLatencyMs}ms")
                sb.appendLine("进度: 第 ${st.currentSegmentIndex + 1}/${st.totalSegments} 段 (${st.totalChars}字) | 超前缓冲=${st.bufferedAheadSegments}段")
                sb.appendLine("性能: 末段RTF=${"%.2f".format(st.lastSegmentRtf)} | 平均RTF=${"%.2f".format(st.avgRtf)}")
                sb.append("缓存: 命中${st.cacheHits}次 / 推理${st.synthCount}次 | 临时占用=${"%.1f".format(st.cacheSizeMb)}MB / 150MB")
                if (st.status == PlayUiStatus.ERROR && !st.errorMessage.isNullOrBlank()) {
                    sb.appendLine()
                    sb.append("错误: ${st.errorMessage}")
                }
                tvTelemetry.text = sb.toString()

                tvCurrentSegment.text = if (st.currentSegmentText.isNotBlank()) {
                    "▶ [段 ${st.currentSegmentIndex + 1}] ${st.currentSegmentText}"
                } else {
                    "当前朗读段将在此高亮显示..."
                }
            }
        }
    }

    private fun build100kBook(): String {
        val sb = StringBuilder(110_000)
        for (ch in 1..200) {
            sb.append("第${ch}章：本地优先架构与长文本流式语音合成。")
            sb.append("当阅读整本十万字技术书籍时，应用绝不一次性合成全书，而是使用滑动窗口在后台超前预取接下来三到四个段落。")
            sb.append("同时通过 Media3 ExoPlayer 动态队列实现段间无缝衔接，支持实时倍速调节与任意章节瞬间跳转。")
            sb.append("常用技术词汇包括 Android、Media3、ONNX、TypeScript、React Native 以及 GitHub 等中英混读内容。\n")
        }
        return sb.toString()
    }

    override fun onDestroy() {
        super.onDestroy()
        coordinator.release()
    }
}
