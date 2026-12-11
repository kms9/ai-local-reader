---
title: "Local AI Reader V0.2｜文本阅读与音频播放统一架构方案"
date: "2026-12-11"
---

# Local AI Reader V0.2｜文本阅读与音频播放统一架构方案

**状态：综合架构评审稿 V0.2｜有条件通过技术验证，尚未批准全面实施**

整理日期：2026-12-11

基线方案：[安卓端本地 Markdown 离线流式 TTS（边播边存）方案](./offline-streaming-tts-baseline.md)。本文结合此前 Local AI Reader 双能力需求及本轮代码评审，扩展为产品与技术总体方案；原文保留作为 TTS 实现候选与参考代码，不视为已经验证的生产实现。

## 1. 产品定位与设计目标

**Local AI Reader = 本地目录管理与 Markdown 编辑阅读器 + 独立音频播放器 + 离线 TTS + 听读同步 + 可复用音频资产管理。**

面向自己的知识库、AI 生成文稿、技术文章与外部音频，而不是静态电子书。文本和音频均为一等内容资产；TTS 是连接两类资产的生产能力，不是所有内容进入应用的必经环节。

- 文本能力：用户授权本地根目录，多级文件树浏览、新建、编辑、修改 Markdown，支持原文和渲染阅读、目录定位及阅读进度；保留外部 Git/Syncthing 协作方式。
- 音频能力：独立打开或导入 MP3、WAV、M4A 等本地音频（包括外部 AI 工具已导出的音频），支持进度、倍速、后台播放、耳机按键和断点续播；没有文本也能使用。
- 桥接能力：在 Android 端离线中英混读、多音色可扩展，首次边生成边播放并落盘，重复使用已生成的音频；支持文本与已对齐音频双向定位。
- 约束：离线核心链路无云 API、无 LLM/RAG/Agent 依赖；不引入 FFmpeg 或复杂数据库；原始文件不因缓存清理而被删除；发行物依赖以 Apache-2.0/MIT 为严格目标，其他许可证须显式评审。
- 非目标（MVP）：自建同步服务器、实时语音对话、自动 ASR/强制对齐、逐字级高亮、复杂知识库搜索。外部 AI 音频通过用户已有文件导入，不承诺其服务提供下载接口。

## 2. 双能力、三模式与统一交互

| 内容资产状态 | 文本阅读 | 听读同步 | 纯音频播放 |
| --- | --- | --- | --- |
| Markdown/TXT，尚未合成 | 直接支持 | 按需生成 | 按需生成 |
| 文本 + TTS 音频及映射 | 支持 | 支持 | 支持 |
| 独立本地音频 | 不适用 | 不适用 | 直接支持 |
| 外部音频 + 无时间戳文本 | 支持 | 暂不支持 | 支持 |
| 外部音频 + 可靠时间戳映射 | 支持 | 支持（后续导入适配） | 支持 |

统一资料库以实际内容能力过滤和展示，可保留按文件夹浏览的原有操作；阅读页面与播放器共享 ReaderItem 和媒体会话，而不是强行合并为单一视图。

| 用户操作 | 行为约束 |
| --- | --- |
| 阅读、编辑 Markdown | 不要求生成音频；编辑后更新文本版本 |
| 从当前段落朗读 | 定位语义段，优先缓存，否则调度生成 |
| 点击文字朗读 | 明确触发音频 Seek；尚未生成则优先生成目标段 |
| 拖动音频进度 | 在可用时间轴内 Seek，并定位对应文本 |
| 手动滚动文字 | 不改变音频播放位置，可关闭自动跟随 |
| 切换听读/纯音频视图 | 不重建媒体会话，不中断正在播放的声音 |
| 暂停 / 停止 | 暂停或停止播放与取消生成是不同操作；保留已提交资产 |
| 锁屏、退出阅读页面 | 播放按系统媒体服务生命周期持续 |
| 重新打开资料 | 恢复相应文本位置或音频位置 |
| 修改播放倍速 | 仅播放器变速，不使 TTS 缓存失效 |
| 修改原始文本 | 区分旧快照和新版本，不使用错位音频；复用未变化段落 |

文本编辑属于原方案明确需求，不能因聚焦 TTS 而遗漏。初版以基础源码编辑及渲染预览为主，避免复刻完整 Obsidian。

## 3. 原方案与整合方案的差异及决策

| 决策项 | 原 TTS 方案 | 综合方案建议 | 状态 |
| --- | --- | --- | --- |
| 顶层领域 | Markdown 文档 | ReaderItem，文本/音频可独立存在 | 建议 |
| 文件读写 | SAF + DocumentFile | 保留；增加持久授权与编辑冲突处理 | 保留 |
| 文本解析 | AST 清洗成 `List<String>` | SpeechDocument / SpeechSegment，保留原文映射 | 建议 |
| 生成粒度 | 短句回调写入整篇 WAV | 独立语义段 WAV，生成后即提交 | 待验证 |
| 播放 | AudioTrack 尾随读取，缓存走 ExoPlayer | Media3 ExoPlayer 统一播放优先 | 待验证 |
| 缓存 | 全文 Hash | 段级内容 Hash + 文档 Manifest | 建议 |
| 听读同步 | 二期字节偏移 | MVP 句段级对齐；从首版记录映射 | 建议 |
| 后台执行 | 播放服务承担推理 | 播放与合成独立状态机及合规生命周期 | 必须修正 |
| AAC 压缩 | 第二阶段 | 保留；AAC 有损，不是无损 | 保留 |
| TTS 合规 | SDK 标称 Apache-2.0 | APK、模型及传递依赖全量审计 | 阻塞发行 |

选择 Media3 优先不是否定 File-Backed Tail Reader。原因是完整产品必须同时支持外部音频及 TTS 音频；已有文件播放器更能复用媒体会话、倍速、Seek、通知栏及耳机播控。原尾随读取架构仍可作为首段延迟和实时增量播放的备选优化。

## 4. 总体技术架构

```txt
Presentation: Compose
  Library / Directory Browser / Markdown Editor / Reader / Audio Player
                           |
Application: ReaderCoordinator
  ContentRepository | ProgressCoordinator | PlaybackCoordinator
  SynthesisScheduler | AudioAssetStore
                           |
Domain:
  ReaderItem / TextContent / SpeechDocument / SpeechSegment
  AudioAsset / SpeechManifest / SpeechAlignment / ReadingProgress
                           |
Infrastructure:
  SAF + DocumentFile  | JetBrains Markdown | sherpa-onnx
  WAV File Store     | Media3 ExoPlayer + MediaSessionService
  JSON / DataStore   | MediaCodec / MediaMuxer (later)
```

双输入链路：

```txt
本地 Markdown/TXT -> AST -> SpeechSegment -> TTS Scheduler
                  |                            |
                  -> 文本渲染/编辑              -> 段级 WAV + Alignment
                                               |
导入本地 MP3/WAV/M4A -------------------------> UnifiedPlayer (Media3)
                                               |
                                    MediaSessionService -> 系统播控
                                               |
                               ProgressCoordinator -> 文本高亮/音频进度
```

依赖方向：UI 调用应用层，领域模型不依赖 Android 或 sherpa-onnx；Infrastructure 实现接口。MVP 可单 Android app 模块按包组织，不必过早拆分多 Gradle 模块。

## 5. 领域模型与接口契约

```kotlin
enum class ReaderMode { TEXT_ONLY, TEXT_AUDIO, AUDIO_ONLY }
enum class AudioOrigin { IMPORTED, TTS_GENERATED }
enum class AssetOwnership { EXTERNAL_REFERENCE, OWNED_SOURCE, DERIVED }

data class ReaderItem(
    val id: String,
    val title: String,
    val textContent: TextContent?,
    val audioAssetIds: List<String>
)
data class TextContent(
    val uri: String,
    val format: String,
    val snapshotVersion: String
)
data class SpeechSegment(
    val id: String,
    val sourceStart: Int,
    val sourceEnd: Int,
    val type: String,
    val headingPath: List<String>,
    val spokenText: String,
    val pauseAfterMs: Int
)
data class AudioAsset(
    val id: String,
    val uri: String,
    val origin: AudioOrigin,
    val ownership: AssetOwnership,
    val durationMs: Long?,
    val sampleRate: Int?,
    val status: String
)
data class SpeechAlignment(
    val segmentId: String,
    val textStart: Int,
    val textEnd: Int,
    val audioAssetId: String,
    val audioStartMs: Long,
    val audioEndMs: Long
)
data class ReadingProgress(
    val readerItemId: String,
    val textSnapshotVersion: String?,
    val textOffset: Int?,
    val segmentId: String?,
    val audioAssetId: String?,
    val audioPositionMs: Long,
    val lastMode: ReaderMode,
    val updatedAt: Long
)
```

上述为设计接口草案，非已编译代码。约束：

- ReaderItem 至少含一种有效源资产，外部 URI 不可用时可标记失联并重新授权。
- SpeechManifest 记录文本快照版本、解析规则版本、合成配置、段落顺序、各段资产引用、对齐信息及完成状态。
- 文本位置使用明确的 UTF-16 offset 约定，与 Kotlin/AST 渲染坐标一致；处理扩展语法时保存原始 offset 映射，不允许预清洗后丢失原位置。
- 音频源与派生资产分离；用户导入的音频不是可淘汰缓存，导出后的文件也不归自动清理。
- TTS 接口封装 load、sampleRate、synthesize、cancel、release；序列化模型调用及释放。播放器接口封装 play/pause/seek/stop/speed/state，UI 不直接持有 native 句柄。

## 6. 文本管理与语义朗读流水线

沿用原文技术选型：AndroidX DocumentFile / SAF OPEN_DOCUMENT_TREE、Jetpack Compose、org.jetbrains:markdown + GFM AST。首次授权调用 takePersistableUriPermission；持久化 URI 和文档标识。处理授权失效、文件被外部移动、删除、目录刷新及大目录分页/惰性加载。保存前检查源版本，外部修改时提示冲突；SAF provider 不一定支持原子替换，不能承诺所有目录写入原子性。

```txt
Raw Markdown -> 版本快照 -> AST / 扩展语法解析
 -> 结构化 SpeechDocument -> 语义段落 -> 可合成短句
 -> 文本归一化 / 读音规则 -> SpeechSegment + SourceRange
```

| 语法 | 默认语义模式处理 |
| --- | --- |
| Frontmatter、HTML 注释 | 跳过，保留源范围 |
| 标题、引用、列表 | 保留层级及自然停顿 |
| 代码块 | 省略并提示；行内标识符保留 |
| GFM 表格 | 优先按表头与行转换成自然语言，不默认吞掉关键信息 |
| Markdown 链接与双链 | 保留显示文本，忽略 URL；支持别名 |
| 图片 | 可读 alt，不朗读路径 |
| 公式 | 简单公式规则化朗读；复杂公式提示略过，不静默删除 |
| 技术英文、版本号、缩写 | 避免在 v2.0.3、node.js、URL 等位置误分句 |

建议支持原文、语义（默认）、精简三种朗读策略。MVP 不要求复杂公式自然语言化。首段适当缩短以降低首播延迟，其余按自然停顿和模型上限切分；80–150 字只是初始试验范围，不是固定阈值。过长单句继续安全切分，保留英文空格及标点。建立 Markdown golden fixtures 覆盖上述场景及嵌套结构。

Markdown 渲染与编辑组件尚未最终选型；JetBrains Markdown 是 AST 解析器而不是完整 Compose 编辑器。需要独立验证渲染方案及其许可证。

## 7. 离线 TTS 选型与性能验证

使用 sherpa-onnx Android AAR，优先验证可审计且不含未批准 copyleft 依赖的构建。不得仅依据上游 SDK 的 Apache-2.0 标签认定整个 APK 合规；检查 JNI、ONNX Runtime、词典/音素前端、模型权重及训练资源的分发条件。此前讨论提出优先检查 2.x 的可选语音前端配置，但本文未重新验证实际发布版本与 AAR 内容，不锁定未经复核的版本号。

| 模型候选 | 用途 | 重点验证 |
| --- | --- | --- |
| matcha-icefall-zh-en | 性能基线 | 采样率及声码器、权重授权、首播延迟 |
| kokoro-multi-lang-v1_1 INT8（如目标版本提供） | 音质/多音色基线 | 中英混读、音色一致性、CPU RTF、峰值内存 |
| vits-melo-tts-zh_en | 音质/性能对照 | 实际推理速度、采样率、混读表现 |

原文对 Matcha 采样率及 Melo 最快的判断不可直接作为实施参数。运行时以 tts.sampleRate() 和实际模型元数据为准，不硬编码。不同版本、量化、线程数、设备都会改变性能。

在红米 K20 Pro（包括实际持有的具体型号）和一加 10 Pro 等可用真机上开展 Benchmark，记录型号、SoC、系统版本、模型文件指纹、线程数、CPU 温度及电量。冷/热启动、中英混读技术文章、30 分钟连续生成、息屏、1.5x 播放均纳入测试。

RTF = 推理耗时 / 合成音频时长。RTF 小于 1 是 1x 播放的必要性能基础，但不足以保证无卡顿；1.5x 播放要求长期 RTF 低于约 0.667 并留缓冲余量。2–4 倍合成速度不是现有实测结论。若低性能设备不达标，选择量化/更小模型或预生成模式，而非牺牲独立文本与音频功能。

资料入口：[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)、[Android TTS Engine](https://k2-fsa.github.io/sherpa/onnx/tts/apk-engine.html)、[模型 RTF Benchmark](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/rtf.html)。这些是实施时复核入口，并非本次新做的实测。

## 8. 统一音频引擎：Media3 优先

推荐 MVP：sherpa-onnx 按语义段生成 WAV + 文件原子提交 + Media3 动态 Playlist。外部本地音频直接走同一个 ExoPlayer。第一个短段完成即可播放，不等待全文。此处是段级增量生成，并非逐 PCM 块即时播音。

| 方案 | 优点 | 代价 | 定位 |
| --- | --- | --- | --- |
| 全文生成后播放 | 实现最简单 | 首播慢 | 性能不足时降级 |
| 无界内存队列 | 接入直接 | 长文内存增长 | 排除 |
| File-Backed Tail Reader | 可边写边读 PCM，首播潜力高 | 自定义播放、Seek、系统播控复杂 | 候选优化 |
| 分段 WAV + Media3 Playlist | 一个播放器；缓存、进度、外部音频复用 | 需处理段间间隙与动态缓冲 | MVP 优先 |

调度流程：

1. 根据文档快照和 VoiceConfig 建立 Manifest，查找段级缓存。
2. 从当前阅读位置优先生成缺失段，限制单模型并发为 1；完成一个段即写 WAV 头并提交。
3. 首段可用后加入 Playlist，后台按顺序生成后续段，维持目标音频缓冲水位（初始建议 10–30 秒，可由实测调整）。
4. 下一段未生成时进入 BUFFERING，保持播放意图；新增 MediaItem 后恢复，不能误报整篇 ENDED。用户跳到未生成段时优先生成并取消/降级旧队列任务。
5. 已提交段独立持久化；停止播放或取消后续生成不删除已完成段。控制文件数量、临时磁盘空间与缓存淘汰。
6. 播放位置由 segmentId + 段内实际媒体时间表示；全文未完成时总时长未知，显示章节/已生成范围及明确的估算值，不承诺可任意拖动到尚无音频的全局时间。
7. 测量短段间隙、点击响应与首播延迟，若达不到体验门槛，再评估自定义 Media3 DataSource/MediaSource 或 AudioTrack Tail Reader + SimpleBasePlayer；不可直接把未完成 WAV 当成普通完整文件。

## 9. 文本与音频对齐、进度及版本

对每次合成的实际采样数计数：段时长毫秒 = sampleCount × 1000 / sampleRate。以段内采样位置或精确时长构建 SpeechAlignment，累积时长时避免逐段四舍五入造成漂移。显式插入的停顿也计入时间轴。

- 生成音频：句段级映射不需要 ASR/LLM；只保证实际合成段粒度，不能宣称逐字精确对齐。
- 外部音频：没有可靠的转录时间戳，默认纯音频；带文本但无对齐时可以独立阅读，不伪造映射。
- 文本点击 -> segmentId -> 对应音频资产和时间；音频进度 -> Alignment -> 原文高亮。
- textReadingPosition、audioPlaybackPosition 分开持久化；viewportPosition 仅 UI 状态。手动浏览不触发 Seek。
- 编辑时创建新版本或快照；正在播放的旧音频继续绑定旧文本版本，用户确认切换新版本后按段复用或重生成。
- M4A 转码后检验实际时长与时间映射，处理编码延迟；映射不可用时回退段级定位。

## 10. 缓存、文件存储与资产治理

```txt
AppPrivate/
  library/items/{itemId}.json
  text-snapshots/{documentVersion}.md
  imported-audio/                # 用户选择复制时
  generated-audio/{segmentHash}.wav
  manifests/{documentVersion}-{voiceProfile}.json
  progress/{itemId}.json
  models/{modelFingerprint}/
  tmp/{jobId}.part
```

原始文本保留 SAF URI；外部音频可持久引用 URI 或由用户选择复制。快照用于版本一致性，需避免不必要的敏感文本复制并支持清理。

段缓存键采用确定性序列化后 SHA-256：spokenText + normalizerVersion + modelFingerprint + voiceId + synthesisSpeed + synthesisOptions + audioFormat + pausePolicy。文档 Manifest 关联段顺序，不把播放倍速纳入合成 Hash。相同 Hash 的并发生成使用 single-flight；使用独立 job 临时文件，校验长度/WAV 头/非空后在同一文件系统提交，检查 move 结果。异常清理只针对临时文件，启动时回收孤立临时文件。

JSON 索引、Manifest、进度写入需要单写者及原子替换（App 私有目录），避免多协程覆盖和崩溃损坏；DataStore 保存偏好。MVP 不引入复杂数据库，后续按目录规模、查询性能及一致性需求再考虑 SQLite。

默认缓存限额建议 2 GB，可配置并使用 LRU；禁止清理正在播放、生成或已固定的文件，禁止删除 Source Asset。仅用户主动导出时写入 SAF 目录。WAV 合成完即可重复播放，不依赖全文播放结束。

音频存储示例：24kHz 单声道 PCM16 约 2.88 MB/分钟；64kbps AAC 约 0.48 MB/分钟（不含少量容器开销）。二期使用 Android MediaCodec + MediaMuxer，或验证 Media3 Transformer 能否简化实现；AAC 为有损压缩，成功校验替代资产后才删除原缓存 WAV。

## 11. 独立状态机与 Android 生命周期

| Synthesis | Playback | 语义 |
| --- | --- | --- |
| GENERATING | PLAYING | 边生成边播放 |
| GENERATING | PAUSED | 暂停收听，可按策略继续预生成 |
| GENERATING | BUFFERING | 等待下个可播放段 |
| COMPLETED | PLAYING | 完整缓存已提交，继续收听 |
| COMPLETED | STOPPED | 已停止收听，保留缓存 |
| CANCELLED/FAILED | STOPPED/ERROR | 只清理未提交临时段，支持恢复 |

Synthesis：IDLE -> PREPARING -> GENERATING -> FINALIZING -> COMPLETED；另设 FAILED、CANCELLED。

Playback：IDLE -> BUFFERING -> PLAYING / PAUSED -> ENDED；另设 STOPPED、ERROR。

合成完成与播放完成互不依赖；暂停、停止、取消、提交、释放为不同操作。JNI 回调返回 0 是协作式取消检查点，不保证立即终止正在执行的 ONNX 推理。模型加载、推理、切换及 release 均通过同一所有权机制串行化；协程 limitedParallelism(1) 仅是并发限制，不保证固定 OS 线程，如 native 有线程亲和要求则使用专用单线程执行器。

- MediaSessionService 统一承载播放器并提供 MediaController、通知栏、锁屏和蓝牙媒体按键。
- Manifest 配置相应 Android 版本所需的 FOREGROUND_SERVICE、FOREGROUND_SERVICE_MEDIA_PLAYBACK，按系统规则启动服务；AudioFocus、耳机断开、来电中断需要测试。
- 前台服务不保证 CPU 不休眠或永不被杀；必要时使用有边界的 WakeLock，恢复时从 Manifest 和进度重建。
- 独立后台批量合成不能无条件滥用 mediaPlayback 前台服务。按实际 Android 版本评估 WorkManager/适当 FGS 类型、时限和用户发起要求；停止播放后默认只完成当前段或停止后续任务，用户明确请求批量生成时另行调度。
- [Media3 后台播放文档](https://developer.android.com/media/media3/session/background-playback)；[前台服务类型](https://developer.android.com/develop/background-work/services/fgs/service-types)。

## 12. 原 File-Backed Tail Reader 代码评审

以下是对基线页面 Kotlin 参考代码的静态审查，不代表完成编译或真机验证。若采用候选尾随方案，P0 缺陷必须修正。

| 优先级 | 缺陷 | 修复要求 |
| --- | --- | --- |
| P0 | joinAll(producer, consumer) 后才提交 | 合成完成即提交，与播放结束独立；避免已生成资产被取消删除 |
| P0 | AudioTrack.write 返回值忽略 | 处理部分写入、错误码、音频设备重建 |
| P0 | stop/flush/release 可能截断尾音 | 验证实际播放头/时间戳并完成 drain |
| P0 | 取消等同立即停止 native | 协作式取消，测量最大/P95 延迟 |
| P0 | 异常路径临时文件和资源泄漏 | 外层 try/finally、终态通知、清理与释放 |
| P0 | renameTo 未校验，同 Hash 并发 | 原子提交、校验返回值、single-flight |
| P0 | AudioTrack buffer/初始化未校验 | 检查系统错误码、状态和读取边界 |
| P1 | 无首播与再缓冲水位 | 明确预缓冲、欠载、恢复策略 |
| P1 | 暂停及恢复轮询 | 状态驱动唤醒，避免忙等与丢失通知 |
| P1 | 单篇大 WAV、固定 44 字节假设 | 限制 PCM WAV 格式及大小；处理超限、损坏文件和低磁盘空间 |
| P1 | 内存被描述为恒定几十 KB | 仅应用层尾随缓冲受控；测量 JNI 返回数组、模型权重和推理工作区 |

保留原方案有价值的细节：生产消费解耦、动态采样率、PCM16 帧对齐、增量写入与通知、缓存存放于 App 私有目录、无界队列禁用。原 80–150 字切分与 callback 路径需以实际模型验证。

## 13. 技术栈基线

| 层级 | 建议组件 | 说明 |
| --- | --- | --- |
| UI | Kotlin + Jetpack Compose | 目录、编辑、文本/音频页面 |
| 文档 | SAF / DocumentFile | 持久授权、外部变更处理 |
| 解析 | JetBrains Markdown GFM | 语义分段，渲染器另选 |
| 调度 | Kotlin Coroutines / StateFlow | 合成、播放双状态机 |
| 推理 | sherpa-onnx Android AAR | 固定审计通过版本、模型可替换 |
| 播放 | Media3 ExoPlayer | 同一播放器及动态 Playlist |
| 系统 | MediaSessionService / AudioFocus | 后台与耳机播控 |
| 存储 | File / JSON / DataStore | 无复杂数据库 |
| 转码 | MediaCodec / MediaMuxer | 二期；可评估 Transformer |

所有选型须以真实构建产物为对象进行许可证扫描（Gradle 传递依赖、native .so、模型权重及资源、许可证/NOTICE），形成 SBOM。严格 Apache-2.0/MIT 与仅排除 GPL/LGPL 是两个不同标准，不自行放宽。

## 14. MVP 范围与实施顺序

| 阶段 | 任务 | 退出条件 |
| --- | --- | --- |
| P0 技术验证 | 三候选模型、许可证、长文 RTF/温度/内存；分段 Playlist vs 尾随首播对照 | 明确至少一个可用模型和默认播放策略 |
| P1 基础资产 | SAF 目录、多级 Markdown 新建/编辑/预览；外部音频打开；ReaderItem | 文本与音频可独立使用，不依赖 TTS |
| P2 统一播放器 | Media3、倍速、Seek、媒体服务、进度 | 外部音频锁屏/蓝牙/续播可用 |
| P3 TTS 闭环 | AST 分段、语义规则、模型管理、WAV 段缓存、调度 | 首段可播、后台续生成、重复播放不推理 |
| P4 听读同步 | Manifest、原文映射、三模式切换、编辑后版本一致性 | 点击定位、高亮、独立阅读位置正确 |
| P5 后续增强 | M4A、导出、缓存淘汰完善、更多音色、可选尾随优化 | 通过新增特性专项验证 |

P0 与基础开发可并行，但在重投入 TTS UI 与播放方案前必须完成可行性门槛验证。之前讨论的开发工作量估计仅为粗略人日，不是承诺；当前纳入目录编辑及双模式后需要重新估算。

## 15. 评估体系与验收门槛

以下指标为建议目标，须根据真机基线校准，不是已经达到的结果。

| 维度 | MVP 建议门槛 | 测试方法 |
| --- | --- | --- |
| 热/冷首播延迟 P95 | ≤3s / ≤6s | 固定技术文章与短首段，重复测试 |
| 1x 持续合成 RTF | ≤0.85 | 30 分钟长文，记录热降频 |
| 播放连续性 | 30 分钟无可感知卡顿 | 冷/热启动、连续段切换 |
| 息屏与耳机 | 30 分钟稳定；暂停恢复正确 | 真机锁屏、耳机按键、断开 |
| 缓存命中首播 | ≤1s | 重开同文、同模型及配置 |
| 停止播放 | ≤500ms | 播放/缓冲/暂停各状态 |
| 取消合成 P95 | ≤3s（模型相关） | 生成长短不同段落时取消 |
| 进度恢复 | ≤2s 音频误差 | 杀进程再打开，核对实际位置 |
| 对齐 | 句段级定位正确 | 文本点击、音频 Seek、手动滚动 |
| 文档编辑 | 保存后可读，版本不混淆 | 外部修改、授权丢失、冲突 |
| 缓存正确性 | 无损坏；不删原始文件 | 取消、异常、断电/杀进程、并发 |
| 文本清洗 | 关键语义不静默丢失 | Golden fixtures 对比 |
| 中英混读 | 关键术语可理解 | 固定中英技术文章人工评分 |
| 离线性 | 核心链路无网络依赖 | 飞行模式运行 |
| 许可证 | 无未批准依赖 | SBOM、NOTICE、权重及 native 审查 |

建议测试集包含：短文、30 分钟长文、表格与双链、版本号与英文缩写、数学公式、外部 MP3/M4A、长时间锁屏、暂停后持续生成、切换资料、同 Hash 并发、磁盘不足、外部编辑、旧版本续播。

## 16. 待确认决策与实施前检查

- [ ] 核实 sherpa-onnx 目标版本及 AAR 的传递依赖、模型权重、语音前端许可证。
- [ ] 完成 Matcha/Kokoro INT8/Melo 真机 Benchmark；选定默认模型及降级方式。
- [ ] 验证分段 WAV + Media3 首播与段间间隙；决定是否需要尾随读取。
- [ ] 确定 Markdown 渲染及编辑实现，保留原文目录级读写能力。
- [ ] 确定语义段/合成短句粒度、时间轴及停顿策略。
- [ ] 明确暂停和停止之后合成任务的策略、系统后台执行权限。
- [ ] 明确文档版本保留、缓存上限、原始音频导入方式和导出行为。
- [ ] 验证三模式切换、独立进度及版本映射，避免两个播放器竞争。
- [ ] 建立 Golden Dataset、Benchmark 记录及异常恢复测试。
- [ ] 确认 MVP 是否要求全文单一音频文件导出；建议分段缓存为内部实现，单文件导出作为显式任务。

## 17. 评审结论

**总体设计有条件通过，进入 P0 技术验证；当前不建议直接使用原 Kotlin 代码进入完整产品实施。**

保留原方案的本地 Markdown 目录读写、离线中英混读、边生成边播与落盘、无 FFmpeg 及文件优先原则。在其之上增加独立音频内容管理、统一播放会话、语义段/音频映射、版本化缓存、双状态机。

本文件建议 Media3 + 分段 WAV 为默认 MVP，Tail Reader 为按指标触发的优化方案；这一优先级及句段对齐进入 MVP 是本轮新增架构建议，尚需用户确认或通过技术验证形成正式 ADR。本次未编译 APK、未运行真实设备、未审计最终发行物，也没有把原文中的性能和许可证声明当成实测结论。

关联文档：[安卓端本地 Markdown 离线流式 TTS（边播边存）方案](./offline-streaming-tts-baseline.md)，用于查看原始技术选型、参考实现及底层细节。
