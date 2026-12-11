---
title: "Local AI Reader 统一产品与技术架构方案（V1.0 整合版）"
status: "整合评审版（待确认技术栈与 P0 验证结论）"
date: "2026-12-11"
sources:
  - "./offline-streaming-tts-baseline.md"
  - "./architecture-v0.2.md"
---

# Local AI Reader 统一产品与技术架构方案（V1.0 整合版）

> 本文档将基线方案 [安卓端本地 Markdown 离线流式 TTS（边播边存）方案](./offline-streaming-tts-baseline.md) 与评审升级稿 [Local AI Reader V0.2｜文本阅读与音频播放统一架构方案](./architecture-v0.2.md) 整合为**单一权威设计基线**：保留基线方案的底层工程细节与避坑经验，采纳 V0.2 的统一资产模型、双状态机、分段播放优先策略与合规/验证门槛，并消除两份文档间的冲突项。
>
> 关于是否复用现有 Expo / React Native 技术栈（[tech-stack.md](./tech-stack.md)），详见配套评估报告：[技术栈复用可行性评估](./tech-stack-evaluation.md)。

---

## 1. 产品定位、核心边界与非目标

**Local AI Reader = 本地目录级 Markdown 编辑阅读器 + 独立本地音频播放器 + 端侧离线中英混读 TTS + 句段级听读同步 + 可复用音频资产管理。**

核心定位面向用户的个人知识库、AI 生成长文、技术文档与外部音频资产（而非静态电子书阅读器）。**文本与音频均为一等内容资产**；TTS 是连接文本与音频的生产引擎，而非内容进入应用的前置条件。

### 1.1 核心能力矩阵

| 能力域 | 核心需求 | 关键约束 |
| --- | --- | --- |
| **文本管理与阅读** | 挂载用户授权的本地根目录（无私有数据库锁定），支持多级目录树浏览、新建/编辑/修改 `.md` / `.txt`、源码与渲染阅读、目录导航、阅读进度恢复 | 保留外部 Git / Syncthing 协作；不污染笔记源目录；不复刻完整 Obsidian |
| **独立音频播放** | 独立打开或导入本地 MP3 / WAV / M4A（含外部 AI 工具导出的播客/音频），支持进度拖动、倍速播放、锁屏后台播放、通知栏与耳机/蓝牙播控、断点续播 | 无文本也可独立使用；不要求生成或关联文本 |
| **离线流式 TTS 桥接** | 纯设备端 CPU 离线中英混读、多音色可扩展；无需等待全文合成，首段就绪即播，同时落盘缓存，未修改段落/文档直接复用 | 核心链路零云端 API、零 LLM / RAG / Agent 依赖；严格控制内存与电量 |
| **听读同步** | 文本阅读、听读同步、纯音频播放三模式无缝切换；支持从当前段朗读、点击段落跳转、音频驱动原文高亮与跟随开关 | 不重建媒体会话、不中断播放；修改原始文本后严格区分快照版本，杜绝音文错位 |
| **合规与资产治理** | 核心依赖严格以 Apache-2.0 / MIT 为目标，排除未审批 GPL / LGPL（不引入 FFmpeg）；原始用户资产与可淘汰缓存严格隔离 | 发行物全量 SBOM 审计（含传递依赖、`.so`、模型权重、词典/音素前端） |

### 1.2 MVP 非目标（明确不做）

- 自建云同步服务器、账号系统或团队协作
- 实时语音对话、在线大模型摘要/RAG/Agent 问答
- 自动语音识别（ASR）或对外部无时间戳音频做强制对齐
- 逐字级（word/char-level）卡拉 OK 高亮（MVP 为**句段级**对齐）
- 外部 AI 音频平台的抓取/下载接口（仅支持导入用户本地已有音频文件）
- 复杂全文检索引擎或重型双链图谱

---

## 2. 双能力、三模式与统一交互规范

### 2.1 内容资产状态与支持模式

| 内容资产状态 | 文本阅读 (`TEXT_ONLY`) | 听读同步 (`TEXT_AUDIO`) | 纯音频播放 (`AUDIO_ONLY`) |
| --- | --- | --- | --- |
| Markdown / TXT（未合成） | 直接支持 | 按需触发生成 | 按需触发生成 |
| 文本 + TTS 音频及对齐映射 | 支持 | 支持 | 支持 |
| 独立本地音频（MP3/WAV/M4A） | 不适用 | 不适用 | 直接支持 |
| 外部音频 + 无时间戳文本 | 支持 | 暂不支持（不伪造映射） | 支持 |
| 外部音频 + 可靠时间戳映射 | 支持 | 后续支持导入适配 | 支持 |

### 2.2 核心交互与状态一致性约束

| 用户操作 | 确定性行为规范 |
| --- | --- |
| 浏览/阅读/编辑 Markdown | 不触发 TTS；编辑保存后生成新文本版本快照 |
| 从当前段落朗读 | 定位语义段 `segmentId`，命中段缓存直接播，否则优先调度该段及后续缓冲段合成 |
| 点击某段文字朗读 | 显式触发音频 Seek；若目标段尚未生成，提高该段优先级并取消/降级旧预取任务 |
| 拖动音频进度条 | 在已可用时间轴内 Seek，并同步高亮/定位对应原文段 |
| 手动上下滚动文字 | **不改变**音频播放位置；自动关闭或暂停“自动跟随”，提供一键回到当前朗读位置 |
| 切换听读 / 纯音频视图 | 共享同一 `ReaderItem` 与 `MediaSession`，不重建播放器、不中断发声 |
| 暂停 / 停止播放 | 与“取消合成”解耦：暂停播放可按策略继续完成当前段或维持水位；停止播放**绝不删除**已提交音频缓存 |
| 锁屏 / 退出阅读页 | 播放按系统媒体服务生命周期持续；恢复打开时还原各自独立的文本/音频进度 |
| 调整播放倍速 | 仅由播放器实时变速（Pitch-preserved），**不改变** TTS 合成参数，**不使**音频缓存失效 |
| 外部或应用内修改原文本 | 正在播放的旧音频继续绑定旧快照；用户确认切到新版本后，按段 Hash 复用未变更段落，仅重生成变更段落 |

---

## 3. 整合架构决策记录（整合 V0.1 与 V0.2 差异）

| 决策域 | 原 V0.1 方案 | V0.2 评审修正 | 整合定稿（V1.0 基线） | 状态 |
| --- | --- | --- | --- | --- |
| **顶层领域模型** | 以 Markdown 文档为中心 | 引入 `ReaderItem`，文本/音频解耦 | **采纳 V0.2**：`ReaderItem` 为顶层聚合，支持纯文、纯音、文音协同 | 已定稿 |
| **目录与文件读写** | SAF `OPEN_DOCUMENT_TREE` + `DocumentFile` | 增加持久化授权与编辑冲突检测 | **整合保留**：SAF 持久化 URI 授权，保存前校验修改时间/内容指纹并提示外部冲突；不假定 SAF 原子替换 | 已定稿 |
| **Markdown 清洗与切分** | AST 清洗为 `List<String>`，80–150 字短句 | `SpeechDocument` / `SpeechSegment`，保留 UTF-16 原文 offset 与结构语义 | **整合升级**：保留 V0.1 的 AST 清洗规则，升级为保留 `sourceStart`/`sourceEnd` 坐标的 `SpeechSegment`；表格默认语义化朗读而非直接静默吞掉 | 已定稿 |
| **TTS 合成与播放主路径** | 单文件 `AudioTrack` File-Backed Tail Reader（边写边读）+ 缓存走 ExoPlayer | 分段 WAV 原子提交 + Media3 ExoPlayer 动态 Playlist 统一播放 | **MVP 默认采用 V0.2 分段 WAV + Media3 Playlist**，统一承载外部音频与 TTS 音频；**保留 Tail Reader 为 P0 指标触发的候选优化**（须先修复 P0 缺陷表） | 待 P0 验证锁定 |
| **缓存粒度与命名** | 全文内容 Hash 对应单个 `.wav` | 段级内容 Hash + 文档 `SpeechManifest` | **采纳 V0.2**：段级 SHA-256 缓存（支持编辑局部复用与断点续合成），`Manifest` 组织文档段序列；隔离存储于 App 私有目录，主动导出才写 SAF | 已定稿 |
| **听读同步** | 二期通过 chunk 字节偏移实现 | MVP 首版即记录句段级 `SpeechAlignment` | **采纳 V0.2**：首版按实际合成 `sampleCount × 1000 / sampleRate` 记录精确段对齐，避免浮点累加漂移 | 已定稿 |
| **后台执行与状态机** | 播放前台服务直接承担推理 | 合成状态机与播放状态机解耦，遵循 Android 14+ FGS 规范 | **采纳 V0.2**：播放与合成双状态机解耦；停止播放后不滥用 `mediaPlayback` FGS 跑长时批量推理 | 强制约束 |
| **音频压缩与合并导出（WAV → M4A）** | 二期 `WorkManager` + `MediaCodec`/`MediaMuxer` 异步转 64kbps AAC | 明确 AAC 为有损压缩，转码后须校验时长映射与编码延迟 | **已定稿（不引 FFmpeg，优先 Media3 `Transformer`）**：抽象原生 `AudioTranscoder` 接口；二期（P5）优先用 AndroidX Media3 `Transformer`（Apache-2.0、零额外 `.so`、原生 16KB 对齐）承担缓存转码与多段合并导出，校验时长偏差后再删原 WAV | 已定稿 |
| **合规审计** | 声明核心依赖为 Apache-2.0 / MIT | 要求对最终 APK、`.so`、模型权重、词典/前端做全量 SBOM 审计 | **采纳 V0.2**：任何未审计通过的构建不得进入发布；重点排查音素前端（如 `espeak-ng` 的 GPL-3.0 传染风险） | P0 阻塞门槛 |

---

## 4. 总体分层架构与核心数据流

### 4.1 四层清洁架构（框架无关）

> 注：本分层与具体 UI/实现技术栈（纯 Kotlin + Compose，或 TypeScript + Expo/RN + 原生模块）正交；依赖方向严格单向向内，**Domain 层禁止依赖任何 UI 框架、Android SDK 或推理引擎**。

```text
Presentation (UI 视图层)
  ├── Library / Directory Browser（资料库 & 多级本地目录树）
  ├── Markdown Editor & Reader（源码编辑 + 渲染阅读 + 段落高亮/点击）
  └── Unified Audio Player（迷你播控条 + 全屏播放器 + 倍速/进度）
                           │
                           ▼
Application (用例编排层: ReaderCoordinator)
  ├── ContentRepository      （目录同步、文档快照、外部音频导入）
  ├── PlaybackCoordinator    （统一播控、动态 Playlist、三模式切换）
  ├── SynthesisScheduler     （优先级队列、缓冲水位控制、single-flight 并发去重）
  ├── ProgressCoordinator    （文本/音频独立进度、对齐高亮计算）
  └── AudioAssetStore        （段缓存索引、LRU 淘汰、导出治理）
                           │
                           ▼
Domain (纯领域层，零 IO / 框架依赖)
  ├── ReaderItem / TextContent / AudioAsset
  ├── SpeechDocument / SpeechSegment / SpeechManifest / SpeechAlignment
  ├── ReadingProgress / VoiceConfig / SanitizationPolicy
  └── SynthesisStateMachine / PlaybackStateMachine
                           │
                           ▼
Infrastructure (端侧原生基础设施)
  ├── Storage: SAF DocumentFile（用户源目录） + App Private File Store + 索引持久化
  ├── Markdown: AST Parser（GFM + 扩展语法） + Renderer
  ├── TTS Engine: sherpa-onnx（单线程所有权隔离 + 动态采样率 + 协作取消）
  ├── Audio Engine: Media3 ExoPlayer + MediaSessionService + AudioFocus
  └── Transcoder (P5): Media3 Transformer（WAV -> M4A 转码与多段合并导出，抽象 AudioTranscoder 接口）
```

### 4.2 双输入统一播放链路

```text
本地 Markdown / TXT
   │
   ├──► 文本渲染 & 源码编辑（独立闭环，不依赖 TTS）
   │
   └──► 版本快照 ─► AST 解析与语义清洗 ─► SpeechSegment[] (带 UTF-16 源范围)
                                              │
                                              ▼
                                      SynthesisScheduler
                                    (段缓存查询 + 优先级生成)
                                              │
                                              ▼
                                    段级 WAV 原子提交 + SpeechAlignment
                                              │
本地外部音频 (MP3 / WAV / M4A) ───────────────┼──► UnifiedPlayer (Media3 ExoPlayer)
                                              │          │
                                              │   MediaSessionService
                                              │   (通知栏 / 锁屏 / 耳机 / AudioFocus)
                                              │          │
                                              └──► ProgressCoordinator
                                                   (句段高亮同步 + 独立进度落盘)
```

---

## 5. 核心领域模型与资产治理

### 5.1 核心实体契约

| 实体 | 关键字段 | 核心不变量 |
| --- | --- | --- |
| `ReaderItem` | `id`, `title`, `textContent?`, `audioAssetIds[]` | 至少关联一种有效源资产；外部 URI 失联时显式标记并支持重新授权 |
| `TextContent` | `uri`, `format`, `snapshotVersion` | 指向 SAF 原始文件；编辑保存或外部变更时推进 `snapshotVersion` |
| `SpeechSegment` | `id`, `sourceStart`, `sourceEnd`, `type`, `headingPath[]`, `spokenText`, `pauseAfterMs` | `sourceStart`/`sourceEnd` 采用 UTF-16 offset，与渲染坐标一致，预清洗不得破坏原文映射 |
| `AudioAsset` | `id`, `uri`, `origin` (`IMPORTED`/`TTS_GENERATED`), `ownership` (`EXTERNAL_REFERENCE`/`OWNED_SOURCE`/`DERIVED`), `durationMs?`, `sampleRate?`, `status` | 严格区分源资产与派生缓存；**禁止 LRU 淘汰删除 `EXTERNAL_REFERENCE` 或 `OWNED_SOURCE`** |
| `SpeechManifest` | `documentVersion`, `parserVersion`, `voiceProfile`, `segmentOrder[]`, `segmentAssets{}`, `alignments[]`, `completionState` | 关联同一文本版本与音色配置下的全段音频与对齐数据 |
| `SpeechAlignment` | `segmentId`, `textStart`, `textEnd`, `audioAssetId`, `audioStartMs`, `audioEndMs` | 由真实合成采样数精确计算，含显式停顿时长 |
| `ReadingProgress` | `readerItemId`, `textSnapshotVersion?`, `textOffset?`, `segmentId?`, `audioAssetId?`, `audioPositionMs`, `lastMode`, `updatedAt` | 文本位置与音频位置分开持久化；`viewportPosition` 仅作临时 UI 状态 |

### 5.2 私有存储布局与缓存治理

```text
AppPrivate/
  library/items/{itemId}.json            # 或 SQLite 索引表
  text-snapshots/{documentVersion}.md    # 用于播放中版本隔离（可按策略清理）
  imported-audio/                        # 用户主动选择复制导入的源音频（受保护）
  generated-audio/{segmentHash}.wav      # 段级派生音频缓存（LRU 可淘汰）
  manifests/{docVersion}-{voiceKey}.json # 文档-音频映射清单
  progress/{itemId}.json                 # 独立阅读/播放进度
  models/{modelFingerprint}/             # 端侧 TTS 模型权重与词典
  tmp/{jobId}.part                       # 合成中临时文件（启动时自动清理孤儿文件）
```

- **段级缓存键**：对 `(spokenText, normalizerVersion, modelFingerprint, voiceId, synthesisSpeed, synthesisOptions, audioFormat, pausePolicy)` 做确定性序列化后取 `SHA-256`。**播放倍速不参与 Hash**。
- **并发与原子提交**：同 Hash 并发请求走 `single-flight` 去重；合成写入 `tmp/{jobId}.part`，回填 WAV 头并校验非空与头长度后，在同一文件系统内原子移动至 `generated-audio/{segmentHash}.wav`，并校验 `renameTo`/move 返回值。
- **配额与隔离**：默认派生缓存上限 `2 GB`（可配置），按 LRU 淘汰，豁免正在播放/生成/已固定的段文件；**永不自动向用户 SAF 笔记目录写入缓存文件**，仅用户主动“导出音频”时写出。

---

## 6. Markdown 语义清洗与分段管线

### 6.1 处理链路

```text
Raw Markdown -> 版本快照 -> 扩展语法带偏移映射解析 + GFM AST 遍历
  -> 结构化 SpeechDocument -> 语义段落 -> 文本归一化/读音规则
  -> 句段切分（保留 UTF-16 SourceRange） -> List<SpeechSegment>
```

### 6.2 默认语义模式清洗规则（整合 V0.1 与 V0.2）

| Markdown / 扩展元素 | 处理策略（默认语义模式） | 备注 |
| --- | --- | --- |
| YAML Frontmatter / HTML 注释 | 跳过朗读，保留原始 offset 映射 | 避免朗读元数据 |
| 标题（`#`–`######`） | 剥离 `#`，记录 `headingPath`，段尾增加自然停顿 | 便于目录与章节跳转 |
| 多行代码块 / HTML 块 | 默认跳过并可选播报提示（如“此处略过一段代码。”） | 支持策略切换 |
| 行内代码 `` `var` `` | 剥离反引号，保留标识符文本 | 保护英文技术词空格 |
| GFM 表格 | **优先按表头与行转为自然语言朗读**（可切换跳过） | 修正 V0.1 默认跳过吞信息的不足 |
| 链接 `[文本](url)` / 双链 `[[target\|alias]]` | 提取显示文本或别名，忽略 URL / 目标路径 | 支持知识库双链语法 |
| 图片 `![alt](url)` | 丢弃 URL，非空 `alt` 可选朗读 | 不朗读文件路径 |
| 数学公式（行内 / 块级） | 简单公式规则化朗读，复杂公式提示略过而非静默删除 | MVP 不追求复杂公式全自然语言化 |
| 技术术语 / 版本号 / 缩写 | 分句器屏蔽 `v2.0.3`、`node.js`、`e.g.`、URL 内部小数点误切 | 建立 Golden Fixtures 回归测试 |

- **分段策略**：提供「原文 / 语义（默认）/ 精简」三种朗读模式；**首段适当缩短**以压低首播延迟，后续段落按自然停顿与模型单次推理上限安全切分（80–150 字仅作为 P0 初始实验参数，依实测模型上限与取消延迟动态调优）。

---

## 7. 离线 TTS 推理、统一音频播放与生命周期

### 7.1 端侧 TTS 引擎与候选模型（基于 `sherpa-onnx`）

| 候选模型 | 验证定位 | 重点实测与审计项 |
| --- | --- | --- |
| `matcha-icefall-zh-en` | 性能基线候选 | 实际采样率与声码器耗时、中英切分自然度、权重与前端许可证 |
| `kokoro-multi-lang-v1_1`（INT8） | 音质 / 多音色基线 | 中英混读一致性、ARM64 CPU RTF、峰值内存、音素前端是否依赖 GPL 组件 |
| `vits-melo-tts-zh_en` | 低算力对照组 | 实际采样率、推理速率、老机型发热降频表现 |

**硬性工程纪律**：
1. **禁止硬编码采样率或未实测性能结论**：一律运行时读取 `tts.sampleRate()` 与模型元数据。
2. **模型单例与单线程隔离**：`OfflineTts` 加载、推理、切换、释放由同一所有权机制串行化；若 native 层存在线程亲和要求，使用专用单线程执行器（不能仅依赖不绑线程的协程限流）。
3. **RTF 基准公式**：$\text{RTF} = \frac{\text{推理耗时}}{\text{生成音频时长}}$。1x 播放需持续 $\text{RTF} < 1.0$（建议留余量 $\le 0.85$）；1.5x 播放要求持续 $\text{RTF} < 0.667$。算力不达标时降级至更轻量化模型或预生成模式，不损害纯阅读与纯音频能力。

### 7.2 统一播放策略：Media3 优先 + Tail Reader 备选

#### 默认方案（MVP 优先）：分段 WAV 原子提交 + Media3 动态 Playlist
1. 根据文档快照与 `VoiceConfig` 构建 `SpeechManifest`，检索段缓存。
2. 从当前阅读位置起，按优先级单并发合成缺失段；每段完成后立即回填 44 字节 WAV 头并原子提交。
3. 首段提交后即推入 Media3 `ExoPlayer` Playlist 开播；后台继续按序预取后续段，维持目标缓冲水位（初始建议 10–30 秒，按实测校准）。
4. 下一段尚未就绪时进入 `BUFFERING` 并保持播放意图，新 `MediaItem` 加入后自动续播，**不得误报全文 `ENDED`**。
5. 全局进度以 `segmentId + 段内位置` 为权威坐标；全文未完成时明确展示已生成范围与估算时长，不承诺任意 Seek 到未生成时间点。

#### 备选优化方案（P0 指标不达标时触发）：File-Backed Tail Reader
仅当分段切换间隙或首段延迟无法满足验收门槛时，才启用自定义 Media3 `DataSource` 或 `AudioTrack` 尾随读播，并且**必须先修复 V0.2 第 12 节识别的全部 P0 缺陷**：
- 合成提交与播放结束解耦（不得 `joinAll` 后才提交，避免停止播放误删已完成音频）
- 校验 `AudioTrack` 初始化、`bufferSize` 及每次 `write()` 返回值与设备重建错误
- 正常播完须完成 drain 再 `stop/flush/release`，防止截断尾音
- 保留 PCM16 2 字节偶数对齐（`and 1.inv()`）、外层 `try/finally` 资源与临时文件兜底、事件驱动暂停恢复（消除 `delay(50)` 忙等轮询）
- 实测 native JNI 数组与模型工作区峰值内存（不宣称总内存仅几十 KB）

### 7.3 双状态机与 Android 14+ 后台生命周期

- **Synthesis 状态机**：`IDLE -> PREPARING -> GENERATING -> FINALIZING -> COMPLETED`，另含 `FAILED` / `CANCELLED`
- **Playback 状态机**：`IDLE -> BUFFERING -> PLAYING / PAUSED -> ENDED`，另含 `STOPPED` / `ERROR`
- **解耦组合语义**：允许 `(GENERATING, PLAYING)`、`(GENERATING, PAUSED)`、`(GENERATING, BUFFERING)`、`(COMPLETED, PLAYING)`、`(COMPLETED, STOPPED)` 等独立演进。
- **Android 后台合规与核心托管架构（强约束）**：
  - **必须将 `SlidingWindowTtsCoordinator` 包进标准的 `MediaSessionService` + `FOREGROUND_SERVICE_MEDIA_PLAYBACK`**，这样不仅能防 HyperOS 等厂商 ROM 锁屏 15–30 分钟后杀后台，还能原生接管**锁屏/通知栏播控卡片、蓝牙耳机双击暂停/切段和强杀续播**，并正确处理 `AudioFocus`、耳机拔出（`ACTION_AUDIO_BECOMING_NOISY`）与来电打断。
  - 必要时施加有边界的 `WakeLock`，进程被杀后依据 `Manifest` + `ReadingProgress` 恢复。
  - **严禁在停止播放后无条件滥用 `mediaPlayback` 前台服务做后台批量合成**：停止播放默认仅完成当前段或暂停后续队列；用户主动触发的“离线整篇预生成”走合规后台任务（如 `WorkManager` / 对应 FGS 类型）。

---

## 8. 实施路线图与验收门槛

### 8.1 分阶段里程碑

| 阶段 | 核心交付 | 退出门槛（Exit Criteria） |
| --- | --- | --- |
| **P0 技术验证 & 选型冻结** | 技术栈决策（ADR）；三候选模型真机（含中端/老机型）RTF/内存/发热 Benchmark；依赖与模型全量许可证审计；分段 Media3 Playlist vs 尾随首播实测对比 | 锁定技术栈与至少 1 个合规可用模型；明确默认播放策略与首段切分阈值 |
| **P1 基础内容资产** | SAF 持久授权目录树、多级 Markdown 新建/编辑/渲染预览；独立本地音频打开/导入；`ReaderItem` 资料库 | 文本读写编辑与本地音频管理可完全独立运行，不依赖 TTS |
| **P2 统一音频播放器** | Media3 `ExoPlayer` + `MediaSessionService`、倍速、Seek、通知栏/锁屏/蓝牙播控、断点续播 | 外部音频 30 分钟锁屏/耳机播控与杀进程恢复稳定达标 |
| **P3 离线 TTS 闭环** | Markdown 语义清洗与分段器（含 Golden Tests）、模型加载管理、段级 WAV 缓存与 single-flight、优先级预取调度 | 首段可播、后台平滑续生成、重复打开命中缓存零推理 |
| **P4 听读同步** | `SpeechManifest`、`SpeechAlignment`、三模式无断音切换、点击定位、高亮跟随开关、编辑后版本快照一致性 | 文本点击/音频 Seek/手动滚动/文档编辑各边界场景全部通过 |
| **P5 体验与存储增强** | `WorkManager` + Media3 `Transformer` 异步 WAV → 64kbps M4A 转码与多段合并导出至 SAF、LRU 治理完善、多音色管理 | 转码前后时长对齐校验通过，存储空间下降约 75–80%，无源文件误删 |

### 8.2 关键验收指标（MVP 目标，须经 P0 真机校准）

- **首播延迟 P95**：热启动 $\le 3\text{s}$，冷启动 $\le 6\text{s}$；缓存命中首播 $\le 1\text{s}$
- **推理与连续性**：30 分钟长文 1x 持续合成 $\text{RTF} \le 0.85$（记录热降频），无明显段间卡顿；30 分钟锁屏与耳机按键稳定
- **响应与恢复**：停止播放 $\le 500\text{ms}$；协作取消合成 P95 $\le 3\text{s}$；杀进程重启后音频进度误差 $\le 2\text{s}$
- **正确性与合规**：纯飞行模式核心链路 100% 可用；Golden Fixtures 清洗无关键语义丢失；完整 SBOM 无未审批 copyleft 依赖；缓存异常/断电/并发均不损坏或删除用户原始文件
