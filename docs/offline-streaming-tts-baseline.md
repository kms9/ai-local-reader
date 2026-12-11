---
title: "安卓端本地 Markdown 离线流式 TTS（边播边存）方案"
date: "2026-12-11"
---

# 安卓端本地 Markdown 离线流式 TTS（边播边存）方案

> 📌 **文档状态**：方案设计（创建于 2026-12-10）
>
> - **核心目标**：基于安卓本地算力，实现对本地目录级 Markdown 文档的离线中英混读、流式边算边播，并同步落盘保存音频结果。
> - **合规约束**：核心依赖严格限定为 Apache-2.0 / MIT，规避 GPL / LGPL 传染风险。

---

## 一、核心需求拆解

1. **目录级 Markdown 读写**：直接挂载本地文件夹，支持多级目录新增、编辑、修改 `.md` 文件，无私有数据库锁定。
2. **纯本地离线中英混读**：不依赖云端 API，在安卓设备端 CPU 上流畅处理中英混合文本。
3. **流式边算边播**：无需等待全文合成完成，首句算完即开播。
4. **边播边存与缓存复用**：流式播放的同时将完整音频落盘保存，后续打开未修改文档直接复用本地音频缓存。

---

## 二、开源生态调研结论

### 1. 安卓端目录级 Markdown 编辑器参考

| 名称 / 项目 | 开源与协议 | 目录管理能力 | 编辑与渲染体验 | 同步机制 |
| --- | --- | --- | --- | --- |
| **Markor** (`gsantner/markor`) | 开源 · Apache-2.0 | 任意本地目录设为根目录，支持多级子目录增删改与外部变更自动刷新 | 源码高亮 + WebView 预览，支持 Mermaid 与公式 | 纯离线（可配 Syncthing / Git） |
| **Ushio MD** (`jiuxina/ushio-md`) | 开源 · MIT | 指定本地目录为工作区，支持批量移动删除与目录置顶 | 实时预览、KaTeX 公式、本地保存快照与行级 Diff 回退 | 内置 WebDAV / FTP 同步 |
| **MarkNote** (`Ninewansen/MarkNote`) | 开源 · MIT | 本地文件夹优先管理笔记目录 | 基于 Vditor，Typora / Notion 风格实时预览 | 内置 WebDAV 双向同步 |
| **Acode** | 开源 · MIT | 完整项目目录树、多标签页、文件搜索 | 代码编辑器 + Markdown 实时预览 + 内置终端 | 内置 Git / FTP / SFTP / SSH |
| **Zettel Notes / Obsidian** | 闭源 · 免费可用 | 挂载多个本地文件夹或 Vault 完整目录树 | 双链、Frontmatter、插件生态成熟 | Git / WebDAV / 官方 Sync |

### 2. 安卓端离线流式 TTS 开源现状

目前尚无单一现成 Android APK 同时满足“目录级 MD 管理 + 语法清洗 + 离线中英混读 + 流式边播边存”全部需求，但底层端侧推理已高度收敛于 `k2-fsa/sherpa-onnx`：

| 项目 / 工具 | 协议与形态 | Markdown 支持 | 本地离线中英混读 | 流式边算边播 | 音频落盘保存 | 核心短板 |
| --- | --- | --- | --- | --- | --- | --- |
| **VoxSherpa-TTS** (`CodeBySonu95/VoxSherpa-TTS`) | GPL-3.0 · Android App | 仅 TXT/PDF 及系统分享传入，无 MD 目录树 | 支持（Kokoro / Piper / VITS，可导入 `.onnx`） | 支持分块边播 | 支持导出 `.wav` 与本地历史 | GPL-3.0 协议；无 MD 语法清洗 |
| **sherpa-onnx** (`k2-fsa/sherpa-onnx`) | Apache-2.0 · SDK + Demo APK | 无（底层引擎） | 原生支持多种中英混读预编译模型 | 原生 `generateWithCallback` 逐句回调 | 原生支持保存 `.wav` | 需自建 UI 与 MD 清洗管线 |
| **md2audio** (`RyderFreeman4Logos/md2audio`) | 开源 CLI（Termux 可跑） | 原生 `.md` 转换 | 支持（`--local-tts` 调 `sherpa-onnx`） | 不支持（批处理） | 输出 `.mp3` 与 `.srt` | 无 GUI 与边算边播播放器 |
| **NekoSpeak** (`siva-sub/NekoSpeak`) | MIT · 系统 TTS 引擎 | 无（需配第三方阅读器） | 支持多语言与音色一致策略 | 通过系统 TTS 流式输出 | 不支持落盘 | 需配 `@Voice Aloud Reader` 等外部 App 录制 |
| **OpenMobileTTS** (`chrissotraidis/openmobiletts`) | 开源 · Android/桌面 | 支持导入 Markdown | 暂不支持（中文当前未开放） | 支持断点生成 | 支持缓存下载 | 现阶段中文不可用 |

### 3. 端侧中英混读模型选型（基于 `sherpa-onnx`）

- **`matcha-icefall-zh-en`（推荐首选）**：非自回归流匹配架构，推理速度快，中英混读切换自然，采样率 22050Hz，适合长文流式朗读。
- **`vits-melo-tts-zh_en`**：约 167MB，对移动端算力要求最低、生成速度最快，采样率 44100Hz，音质略逊于 Kokoro。
- **`kokoro-multi-lang-v1_1`**：自然度最高（103 音色，24000Hz），但体积约 300MB+，中低端机 CPU 实时率偏慢，需优先采用 `int8` 量化版。

---

## 三、MVP 最小可行技术栈（纯 Apache-2.0 / MIT）

不引入 FFmpeg（避免 LGPL/GPL 合规成本）与复杂数据库，所有依赖限定在 Apache-2.0 与 MIT 协议内：

| 模块 | 推荐组件 | 协议 | 选型理由 |
| --- | --- | --- | --- |
| **本地目录与文件管理** | AndroidX `DocumentFile`（SAF `OPEN_DOCUMENT_TREE`）+ Jetpack Compose | Apache-2.0 | 无需 `MANAGE_EXTERNAL_STORAGE` 即可安全读写用户授权的 Markdown 目录树 |
| **Markdown AST 解析** | `org.jetbrains:markdown` (`JetBrains/markdown`) | Apache-2.0 | 纯 Kotlin 编写，支持 GFM 扩展，基于语法树剥离噪音，避免正则误伤代码块和嵌套链接 |
| **离线中英混读 TTS** | `k2-fsa/sherpa-onnx` Android AAR | Apache-2.0 | 提供 Kotlin API `OfflineTts.generateWithCallback`，逐句回调 `FloatArray` PCM 块 |
| **流式播放与落盘** | Android 原生 `AudioTrack`  • `RandomAccessFile`  • `MediaCodec`/`MediaMuxer` | Apache-2.0 | 零额外体积，原生支持 PCM16 流式播音与后台转 AAC/M4A 压缩 |
| **后台保活与播控** | AndroidX `Media3` (`MediaSessionService`) + `ForegroundService` | Apache-2.0 | 防止锁屏冻结 CPU 导致推理中断，原生接入通知栏与耳机播控 |

---

## 四、核心架构设计：文件优先尾随读播（File-Backed Tail Reader）

为避免在 `generateWithCallback` 中阻塞写 `AudioTrack`（将合成速度拖慢至 1x）或用无界内存队列缓存长音频导致 OOM（30 分钟 22.05kHz 单声道 PCM16 约占 79MB），MVP 采用**“先写临时文件，播放器尾随读取同一文件”**的读写解耦流水线：

1. **缓存命中校验（`CHECKING_CACHE`）**：计算 `SHA-256(清洗后文本 + modelId + sid + speed)`。若 `<appFilesDir>/tts_cache/<hash>.wav`（或 `.m4a`）已存在，直接交给 `MediaPlayer` / `ExoPlayer` 秒播，跳过推理。
2. **Markdown 清洗与分句（`PREPARING`）**：AST 遍历剥离语法符号与非朗读块，按标点切分为 80–150 字的短句列表，避免长文本导致取消响应迟钝。
3. **推理写盘（生产者，`Default.limitedParallelism(1)`）**：创建 `<hash>.wav.tmp` 并预留 44 字节空 WAV 头；遍历短句调用 `generateWithCallback`，每次回调将 `FloatArray` 转为 16-bit 小端 PCM 全速追加写入并 `flush()`，原子递增 `writtenPcmBytes` 并发送 `CONFLATED` 唤醒信号。
4. **尾随播音（消费者，`Dispatchers.IO`）**：读取协程打开同一临时文件、跳过 44 字节文件头，按 `writtenPcmBytes - readBytes` 增量读取（强制向下 2 字节偶数对齐）并喂给 `AudioTrack`。暂停播音不会卡住后台合成，算力富余时后台可以 2x–4x 速度提前完成整篇落盘，内存占用恒定在几十 KB。
5. **原子提交或清理（`FINALIZING` / `CANCELLED`）**：
   - **正常结束**：用 `RandomAccessFile` 回到偏移 0 回填真实 44 字节 WAV 头；待读取句柄关闭后原子 `renameTo` 为 `<hash>.wav`（二期可触发异步 `MediaCodec` 转码 `.m4a` 节省约 80% 空间）。
   - **中途取消**：置位 `cancelled = true`，回调返回 `0` 立即终止 C++ 推理，关闭流并删除 `.wav.tmp`。

---

## 五、核心模块参考实现

### 1. Markdown 朗读清洗与分句管线

| Markdown 元素 | AST 节点类型 | 朗读清洗动作 |
| --- | --- | --- |
| YAML Frontmatter / HTML 注释 | 正则预剥离 | 直接移除，不朗读元数据 |
| 多行代码块 / HTML 块 | `CODE_FENCE`、`CODE_BLOCK`、`HTML_BLOCK` | 跳过内容（可选替换为“此处略过一段代码。”） |
| 表格 | `GFMElementTypes.TABLE` | 默认跳过（直接连读听感差） |
| 链接 `[文本](url)` | `INLINE_LINK` | 仅递归提取 `LINK_TEXT`，丢弃 `LINK_DESTINATION` |
| 图片 `![alt](url)` | `IMAGE` | 丢弃 URL，可选保留非空 `alt` 描述 |
| 标题 `#`–`######` | `ATX_1`..`ATX_6` | 剥离 `#` 号，末尾强制补 `。` 或换行制造自然停顿 |
| 行内代码 `` `var` `` | `CODE_SPAN` | 剥离反引号，保留内部标识符文本 |

```kotlin
import org.intellij.markdown.MarkdownElementTypes
import org.intellij.markdown.MarkdownTokenTypes
import org.intellij.markdown.ast.ASTNode
import org.intellij.markdown.ast.getTextInNode
import org.intellij.markdown.flavours.gfm.GFMElementTypes
import org.intellij.markdown.flavours.gfm.GFMFlavourDescriptor
import org.intellij.markdown.parser.MarkdownParser

class MarkdownTtsSanitizer(
    private val speakCodePlaceholder: Boolean = false,
    private val maxChunkChars: Int = 120
) {
    private val flavour = GFMFlavourDescriptor()
    private val frontmatterRegex = Regex("""^---\r?\n[\s\S]*?\r?\n---\r?\n?""")
    private val htmlCommentRegex = Regex("""<!--[\s\S]*?-->""")
    private val wikiLinkRegex = Regex("""\[\[(?:[^|\]]+\|)?([^\]]+)\]\]""") // [[target|alias]] -> alias
    private val mathBlockRegex = Regex("""\$\$[\s\S]*?\$\$""")

    fun sanitizeAndChunk(rawMarkdown: String): List<String> {
        val preCleaned = rawMarkdown
            .replace(frontmatterRegex, "")
            .replace(htmlCommentRegex, "")
            .replace(mathBlockRegex, "。")
            .replace(wikiLinkRegex, "$1")

        val root = MarkdownParser(flavour).buildMarkdownTreeFromString(preCleaned)
        val out = StringBuilder(preCleaned.length)
        walk(root, preCleaned, out)

        val normalized = out.toString()
            .replace(Regex("""[ \t]+"""), " ")
            .replace(Regex("""\n{2,}"""), "\n")
            .trim()

        return splitIntoChunks(normalized, maxChunkChars)
    }

    private fun walk(node: ASTNode, src: String, out: StringBuilder) {
        when (node.type) {
            MarkdownElementTypes.CODE_FENCE,
            MarkdownElementTypes.CODE_BLOCK -> {
                if (speakCodePlaceholder) out.append("此处略过一段代码。\n")
                return
            }
            MarkdownElementTypes.HTML_BLOCK,
            MarkdownElementTypes.LINK_DESTINATION,
            MarkdownElementTypes.LINK_TITLE,
            MarkdownElementTypes.IMAGE,
            GFMElementTypes.TABLE -> return

            MarkdownElementTypes.CODE_SPAN -> {
                val raw = node.getTextInNode(src).toString().trim('`')
                out.append(raw)
                return
            }
            MarkdownElementTypes.ATX_1, MarkdownElementTypes.ATX_2,
            MarkdownElementTypes.ATX_3, MarkdownElementTypes.ATX_4,
            MarkdownElementTypes.ATX_5, MarkdownElementTypes.ATX_6 -> {
                node.children.forEach { child ->
                    if (child.type != MarkdownTokenTypes.ATX_HEADER) walk(child, src, out)
                }
                out.append("。\n")
                return
            }
            MarkdownElementTypes.PARAGRAPH -> {
                node.children.forEach { walk(it, src, out) }
                out.append("\n")
                return
            }
            MarkdownTokenTypes.TEXT,
            MarkdownTokenTypes.WHITE_SPACE -> {
                out.append(node.getTextInNode(src))
                return
            }
            MarkdownTokenTypes.EOL -> {
                out.append(' ')
                return
            }
        }
        node.children.forEach { walk(it, src, out) }
    }

    private fun splitIntoChunks(text: String, limit: Int): List<String> {
        val result = mutableListOf<String>()
        val sentences = text.split(Regex("""(?<=[。！？.!?\n])"""))
        val buf = StringBuilder()
        for (s in sentences) {
            val trimmed = s.trim()
            if (trimmed.isEmpty()) continue
            if (buf.length + trimmed.length > limit && buf.isNotEmpty()) {
                result.add(buf.toString())
                buf.clear()
            }
            buf.append(trimmed)
        }
        if (buf.isNotEmpty()) result.add(buf.toString())
        return result
    }
}
```

### 2. AudioTrack 双路落盘引擎（`StreamingTtsSession`）

- **动态采样率**：严禁硬编码 `22050`，每次从 `tts.sampleRate()` 动态读取。
- **偶数字节对齐**：PCM16 每个采样占 2 字节，尾随读取用 `and 1.inv()` 向下偶数对齐，防止半帧错位产生白噪音。
- **零空转唤醒**：通过 `Channel<Unit>(Channel.CONFLATED)` 合并写入通知，无新数据时消费者挂起等待。

```kotlin
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import com.k2fsa.sherpa.onnx.OfflineTts
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

class StreamingTtsSession(
    private val tts: OfflineTts,
    private val inferenceDispatcher: CoroutineDispatcher, // 必须是单线程 limitedParallelism(1)
    private val tmpFile: File,
    private val finalWavFile: File
) {
    private val sampleRate = tts.sampleRate()
    private val writtenPcmBytes = AtomicLong(0L)
    private val synthesisDone = AtomicBoolean(false)
    private val cancelled = AtomicBoolean(false)
    private val paused = AtomicBoolean(false)
    private val dataSignal = Channel<Unit>(Channel.CONFLATED)

    suspend fun start(chunks: List<String>, sid: Int = 0, speed: Float = 1.0f) = coroutineScope {
        val producer = launch(inferenceDispatcher) { runSynthesis(chunks, sid, speed) }
        val consumer = launch(Dispatchers.IO) { runTailPlayback() }
        joinAll(producer, consumer)

        if (!cancelled.get() && synthesisDone.get() && tmpFile.exists()) {
            tmpFile.renameTo(finalWavFile)
        } else {
            tmpFile.delete()
        }
    }

    fun pause() = paused.set(true)
    fun resume() = paused.set(false)
    fun cancel() {
        cancelled.set(true)
        dataSignal.trySend(Unit)
    }

    private fun runSynthesis(chunks: List<String>, sid: Int, speed: Float) {
        tmpFile.parentFile?.mkdirs()
        BufferedOutputStream(FileOutputStream(tmpFile), 32 * 1024).use { out ->
            out.write(ByteArray(44))
            out.flush()

            for (chunk in chunks) {
                if (cancelled.get()) break
                tts.generateWithCallback(text = chunk, sid = sid, speed = speed) { samples ->
                    if (cancelled.get()) return@generateWithCallback 0
                    val pcm16 = floatToPcm16Le(samples)
                    out.write(pcm16)
                    out.flush()
                    writtenPcmBytes.addAndGet(pcm16.size.toLong())
                    dataSignal.trySend(Unit)
                    1
                }
            }
        }

        if (!cancelled.get()) {
            val totalDataBytes = writtenPcmBytes.get()
            RandomAccessFile(tmpFile, "rw").use { raf ->
                raf.seek(0)
                raf.write(buildWavHeader(totalDataBytes, sampleRate))
            }
            synthesisDone.set(true)
        }
        dataSignal.trySend(Unit)
    }

    private suspend fun runTailPlayback() {
        while (writtenPcmBytes.get() == 0L && !synthesisDone.get() && !cancelled.get()) {
            dataSignal.receive()
        }
        if (cancelled.get() || !tmpFile.exists()) return

        val minBuf = AudioTrack.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        val audioTrack = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(sampleRate)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setBufferSizeInBytes(maxOf(minBuf * 2, 16 * 1024))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()

        audioTrack.play()
        val buf = ByteArray(4096)
        var readPcmBytes = 0L

        try {
            FileInputStream(tmpFile).use { fis ->
                fis.skip(44)
                while (!cancelled.get()) {
                    if (paused.get()) {
                        audioTrack.pause()
                        while (paused.get() && !cancelled.get()) delay(50)
                        if (!cancelled.get()) audioTrack.play()
                    }
                    val available = writtenPcmBytes.get() - readPcmBytes
                    if (available >= 2L) {
                        val toRead = minOf(available, buf.size.toLong()).toInt() and 1.inv()
                        val n = fis.read(buf, 0, toRead)
                        if (n > 0) {
                            audioTrack.write(buf, 0, n, AudioTrack.WRITE_BLOCKING)
                            readPcmBytes += n
                        }
                    } else if (synthesisDone.get()) {
                        break
                    } else {
                        dataSignal.receive()
                    }
                }
            }
        } finally {
            runCatching {
                audioTrack.stop()
                audioTrack.flush()
                audioTrack.release()
            }
        }
    }

    private fun floatToPcm16Le(samples: FloatArray): ByteArray {
        val out = ByteArray(samples.size * 2)
        for (i in samples.indices) {
            val s = (samples[i].coerceIn(-1.0f, 1.0f) * 32767.0f).toInt()
            out[i * 2] = (s and 0xFF).toByte()
            out[i * 2 + 1] = ((s ushr 8) and 0xFF).toByte()
        }
        return out
    }

    private fun buildWavHeader(pcmDataBytes: Long, sampleRate: Int): ByteArray {
        val byteRate = sampleRate * 2
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).apply {
            put("RIFF".toByteArray(Charsets.US_ASCII))
            putInt((36 + pcmDataBytes).toInt())
            put("WAVE".toByteArray(Charsets.US_ASCII))
            put("fmt ".toByteArray(Charsets.US_ASCII))
            putInt(16)
            putShort(1)
            putShort(1)
            putInt(sampleRate)
            putInt(byteRate)
            putShort(2)
            putShort(16)
            put("data".toByteArray(Charsets.US_ASCII))
            putInt(pcmDataBytes.toInt())
        }.array()
    }
}
```

---

## 六、Android 工程落地避坑点

1. **缓存与笔记目录隔离**：按 `SHA-256(cleanedText + "|" + modelName + "|" + sid + "|" + speed)` 命名，存入 App 私有外部存储（`getExternalFilesDir(Environment.DIRECTORY_MUSIC)`），不污染 Git/Syncthing 笔记目录；仅在用户主动点击导出时写入 SAF 目录。
2. **后台锁屏保活（Android 14+）**：声明 `FOREGROUND_SERVICE` 与 `FOREGROUND_SERVICE_MEDIA_PLAYBACK`，将 `StreamingTtsSession` 放入 `Service` 运行并申请 `AudioFocus`，防止锁屏后推理线程被系统限频或杀掉。
3. **JNI 单线程隔离与模型常驻**：`OfflineTts` 不可并发调用 `generateWithCallback`，包装为全局单例并绑定 `Dispatchers.Default.limitedParallelism(1)`，避免每次播放重复加载模型（1–3 秒冷启动开销）。
4. **分阶段音频压缩（WAV → M4A）**：22.05kHz 单声道 WAV 每分钟约 2.6MB；MVP 先跑通 WAV 落盘，二期通过低优先级 `WorkManager` + 原生 `MediaCodec`（`audio/mp4a-latm`，64kbps）+ `MediaMuxer` 异步转 `.m4a`（10 分钟约 4.8MB，省约 80% 空间）。

---

## 七、MVP 落地任务清单

- [ ] 跑通 `sherpa-onnx` Android AAR + `matcha-icefall-zh-en` 模型单例加载与单线程推理隔离
- [ ] 实现基于 `org.jetbrains:markdown` 的清洗与分句器，覆盖 Frontmatter、代码块、双链、表格用例
- [ ] 实现 `StreamingTtsSession` 文件优先尾随读播与取消/暂停状态机
- [ ] 接入 `FOREGROUND_SERVICE_MEDIA_PLAYBACK` 与 `AudioFocus`，验证锁屏连续朗读与落盘
- [ ] 完成按内容 Hash 的 App 私有存储缓存读写与主动导出至 SAF 目录功能
- [ ] （二期）通过 `WorkManager` + 原生 `MediaCodec`/`MediaMuxer` 异步将 `.wav` 转为 64kbps `.m4a`
- [ ] （二期）记录 chunk 与 WAV 字节偏移映射，支持段落高亮同步与点击跳转
