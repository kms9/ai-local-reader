---
title: "Local AI Reader 复用 Learn Pace 技术栈（tech-stack.md）可行性评估"
status: "架构选型评估（待最终拍板 ADR）"
date: "2026-12-11"
references:
  - "./architecture-unified.md"
  - "./tech-stack.md"
---

# 复用 `docs/tech-stack.md`（Learn Pace 技术栈）可行性评估报告

> 本文档对照 [Local AI Reader 统一产品与技术架构方案](./architecture-unified.md) 的全部核心需求与硬性约束，对 [Learn Pace 技术栈方案](./tech-stack.md)（Expo 58 / React Native 0.88.1 / TypeScript Monorepo）进行逐项可行性、风险与改造代价评估。

---

## 1. 评估结论（TL;DR）

**结论：有条件可用（Conditional Go），但绝不能按纯 JS / Expo 社区插件方式照搬；必须执行“大幅裁剪 AI/云依赖 + 核心底座下沉为定制 Kotlin Expo Native Modules”的改造。**

核心权衡本质在于：**Local AI Reader 最重的三块核心能力（SAF 多级目录树、Media3 后台媒体服务、`sherpa-onnx` 离线推理与锁屏连续调度）在 Android 上全部必须用原生 Kotlin/JNI 实现。**

- **采用 `tech-stack.md`（混合方案）** = 用 **TypeScript + Expo/RN** 承载 UI、领域规则、Markdown 解析/渲染与工程测试基建 + 用 **定制 Kotlin Expo Modules** 承载 SAF / Media3 / `sherpa-onnx` 原生引擎。
- **采用 V0.2 原案（纯原生 Android）** = 全链路 **Kotlin + Jetpack Compose + Media3 + `sherpa-onnx`**，单语言、单运行时、零跨桥负担。

### 选型快判建议

- **建议选用 `tech-stack.md` 改造版**，当且仅当满足以下多数条件：
  1. 你/团队主力技术栈是 TypeScript / React Native，希望直接复用已跑通的 Learn Pace Monorepo 工程模板、OpenSpec 规范、Vitest 故障注入测试与本地构建环境（JDK 21 / SDK 37 / NDK 27 / pnpm 10）；
  2. 希望直接复用已踩过坑的 `react-native-enriched-markdown`（Markdown + RaTeX/KaTeX 渲染），避免在 Compose 侧从零选型与适配公式/Markdown 渲染器；
  3. 规划未来扩展到 **iOS**（`sherpa-onnx` 提供官方 iOS XCFramework，复用 TS 领域层与 UI 收益显著）。
- **建议坚持纯原生 Android（Kotlin + Compose）**，如果：
  1. 明确中短期**只做 Android 单端**，尤其是要优先保障红米 K20 Pro 等老机型的内存余量与 30 分钟锁屏后台稳定性；
  2. 不希望同时维护 `pnpm + Metro + Expo Prebuild` 与 `Gradle + NDK + CMake` 两套构建调试链，以及 JS ↔ Native 跨运行时状态同步复杂度。

---

## 2. 逐项需求适配度与风险矩阵

| 评估维度 | Local AI Reader 需求 | `tech-stack.md` 现状能力 | 适配评级 | 差距与改造要求 |
| --- | --- | --- | --- | --- |
| **分层架构与测试治理** | 清洁分层、纯领域规则、Golden Tests、可测状态机 | `pnpm` Workspace 5 包分层（`domain`/`app-host`/`infra`/`mobile`）+ `Vitest 3` + 故障注入 + `OpenSpec` | **极佳（直接复用）** | 去掉 `runtime`（Pi Agent）包即可与 V1.0 四层架构 1:1 对齐；Node 侧跑 Markdown 清洗与状态机单测极快 |
| **Markdown 渲染与公式** | Markdown 渲染阅读 + 公式 + 句段级高亮 + 点击段落跳转 | `react-native-enriched-markdown 1.1.1` + RaTeX (Android) / KaTeX (Web)（已含 ProGuard 规则与补丁） | **良好（补齐 V0.2 缺口）** | 解决了 V0.2 中 Compose 渲染器未定的问题；但该库是渲染器而非完整编辑器（编辑可用源码编辑器）；听读同步建议按 `SpeechSegment` 块级列表（`FlatList`/`FlashList`）分块渲染以天然支持点击 Seek 与高亮滚动 |
| **Markdown AST 语义分段** | GFM + 双链/Frontmatter 解析，严格保留 UTF-16 原文 offset | 原方案用 Kotlin `org.jetbrains:markdown`；`tech-stack.md` 未含 AST 清洗器 | **极佳（纯 TS 替代）** | 在 `packages/domain` 引入纯 TS 的 `remark-parse` + `remark-gfm`（MIT），原生提供精确 UTF-16 `position.start/end.offset`，Hermes 与 Vitest 行为完全一致 |
| **本地多级目录 SAF 读写** | SAF `OPEN_DOCUMENT_TREE` 持久授权、多级子目录增删改、外部冲突检测 | `expo-file-system` / `expo-document-picker` | **不足（须原生模块）** | `expo-document-picker` 偏单文件拷贝，Expo SAF 接口难以可靠支撑多级目录树递归、持久化权限续期与文件元数据冲突检查；**必须写薄封装 Kotlin Expo Module 调用 `DocumentFile`/`DocumentsContract`** |
| **离线中英混读 TTS** | `sherpa-onnx` Android AAR、ARM64 CPU 推理、单线程 JNI 隔离、动态采样率 | 无 TTS 能力，但**已具备 `expo-dev-client` + Prebuild + NDK 27 + CMake 3.22 + Prefab 长度适配** | **可行（须原生模块）** | 利用 Expo Modules API 封装 `sherpa-onnx` AAR；音频 PCM 直接在 Kotlin 层写盘提交 WAV，**绝不跨 JSI/Bridge 传输 `FloatArray` PCM 数据** |
| **统一音频与后台锁屏播控** | Media3 `ExoPlayer` + `MediaSessionService` + 动态 Playlist + 倍速/耳机/锁屏/AudioFocus | `tech-stack.md` 无音频播放栈（仅系统 IME 语音输入） | **高风险（须原生模块）** | **不建议**在 Expo 58 / RN 0.88.1 / React 19.3 前沿版本上引入 `react-native-track-player`（New Arch 适配滞后风险高），`expo-av` 已废弃；**必须自建基于 AndroidX Media3 的 Kotlin Expo Module** |
| **锁屏持续预取与进程存活** | 锁屏 30 分钟内边播边自动预取后续语义段，不中断播放 | RN 应用切后台或 Activity 销毁时，JS/Hermes 线程可能被系统限流或挂起 | **关键风险点（架构硬约束）** | **绝对不能把“循环合成下一段并追加 Playlist”的调度循环写在 JS 层**；必须将「激活中的播放 + 段级预取合成队列」整体下沉到原生 Kotlin `MediaSessionService` / 协调器运行，JS 只下发 Manifest 与指令、订阅状态事件 |
| **本地元数据持久化** | `ReaderItem`、`SpeechManifest`、`SpeechAlignment`、`ReadingProgress`、缓存索引 | `expo-sqlite 58`（WAL 模式 + 原子迁移 + 串行写队列 `write-queue.ts`） | **优秀（优于 JSON）** | 比 V0.2 原本的手写 JSON 原子替换更可靠；但需明确**后台原生 Service 写进度**时的并发策略（如原生通过轻量进度文件/独立表落盘，回到前台同步给 SQLite，或由原生层持有 SQLite 访问） |
| **内存与老机型热降频** | 红米 K20 Pro 等机型加载 150–300MB 模型并连续 30 分钟推理 | 额外承载 Hermes VM + React Native 视图树 + RaTeX 引擎 | **中风险（须 P0 实测）** | 相比纯 Kotlin+Compose 会多占约 40–80MB 基线内存与一定 APK 体积；必须在 P0 阶段于真机叠加 `sherpa-onnx` 模型实测峰值 RSS 与后台被杀率 |
| **许可证合规（Apache-2.0 / MIT）** | 严格目标 Apache-2.0 / MIT，全量 SBOM 审计 | Expo / RN / TS / Hermes / Vitest / `expo-sqlite` / `remark` / `@noble/hashes` 多为 MIT | **待审计项增加** | 除了 `sherpa-onnx` + 模型 + 音素前端（严防 `espeak-ng` GPL-3.0）外，还须补充审计 `react-native-enriched-markdown` 及其底层 **RaTeX** 原生数学引擎与字体文件的许可证 |

---

## 3. 对 `docs/tech-stack.md` 组件的裁剪与改造清单

如果决定基于 `tech-stack.md` 启动 Local AI Reader，**严禁整库拷贝 Learn Pace 依赖**，应按以下四类精确处置：

### 3.1 直接保留与复用（Keep）
- **工程与工具链**：`pnpm@10.34.9` Workspace（含 `virtualStoreDirMaxLength: 40`）、Node `>=22`、`TypeScript ^5.8.3`（strict 模式）、`Vitest 3.1.3`、`OpenSpec`
- **移动框架与构建**：`Expo 58` + `React Native 0.88.1` + `React 19.3`（Hermes）+ `expo-dev-client` + Prebuild（`expo-build-properties` 配置 ARM64、R8、ProGuard）、JDK 21 / Android SDK 37 / NDK 27.1 / CMake 3.22
- **路由与 UI**：`expo-router`、`react-native-screens`、`react-native-safe-area-context`、React Context + Hooks + `StyleSheet`
- **渲染与本地基础库**：`react-native-enriched-markdown` + `katex`（经许可证复核通过后）、`expo-sqlite`（WAL + `write-queue`）、`@noble/hashes`（SHA-256 缓存键与版本指纹）、`expo-sharing` / `expo-clipboard`（导出分享辅助）

### 3.2 坚决剔除（Drop — 与本项目定位冲突或无用）
- **DeepTutor Mobile**（`repo/deeptutor-mobile/`）及 `upstream/*` Submodule
- **全部 AI Agent / 云端大模型栈**：`@earendil-works/pi-durable`、`@earendil-works/pi-ai`、`@earendil-works/chord`、`@earendil-works/pi-schema`、`@learn-pace/runtime`、DeepSeek/OpenAI 网关代码与 `patchedDependencies` 中针对 `pi-ai` 的补丁（**严格遵守 Local AI Reader 无云 API / 无 LLM-Agent 约束**）
- **无关业务能力**：`expo-secure-store`（无 API Key 凭据）、`expo/fetch`、`@expo/dom-webview`（无联网探测需求）、`expo-notifications`（媒体通知由 Media3 `MediaSessionService` 原生接管，无需本地定时推送）、`ima OpenAPI`、Skills ZIP/市场、`yaml`、`fflate`、三层学习记忆表

### 3.3 新增纯 TS 领域依赖（Add in TS）
- `remark-parse` + `remark-gfm`（或 `mdast` 工具链，MIT）：放在 `packages/domain`，负责 Markdown AST 语义清洗、表格自然语言化、双链/Frontmatter 偏移保留、句段切分，直接通过 `Vitest` 跑 Golden Fixtures 回归测试。
- 虚拟列表组件（如 RN `FlatList` 或经许可核查的 `@shopify/flash-list`，MIT）：按语义段分块渲染长文，实现低内存滚动、高亮跟随与点击定位。

### 3.4 必须新建的原生 Expo Modules（Build Native in Kotlin）

建议合并设计为 **2 个职责清晰、高内聚的本地 Expo Modules**（位于 `modules/` 目录，由 Expo Prebuild 自动链接）：

1. **`modules/local-saf-fs`（原生目录与文件模块）**
   - 封装 Android SAF `OPEN_DOCUMENT_TREE`、`takePersistableUriPermission`、`DocumentFile` / `DocumentsContract`
   - 提供多级目录树惰性列举、Markdown 读写/新建/重命名/删除、外部修改冲突检测（`lastModified` + 大小/内容哈希）、外部音频持久化 URI 引用或复制导入、用户主动导出音频至 SAF 目录
2. **`modules/local-media-tts`（原生统一媒体与离线 TTS 引擎模块）**
   - **合并封装 Media3（`ExoPlayer` + `MediaSessionService`）与 `sherpa-onnx`（单例 `OfflineTts` + 专用单线程执行器）**
   - **为什么合并在原生层协同？** 为了彻底规避 RN 锁屏后台 JS 挂起问题！JS 侧仅负责：
     - 解析 Markdown 生成 `SpeechManifest`（含 `segmentId`、`spokenText`、`segmentHash`、`pauseAfterMs` 等纯文本/元数据 JSON）
     - 通过一次 JSI 调用将 `Manifest` 或外部音频 URI 交给原生引擎，发送 `play / pause / seekToSegment / setSpeed / setMode / stop / cancelSynthesis` 命令
     - 订阅节流后的轻量原生事件（`onPlaybackState`、`onSynthesisState`、`onProgressTick`、`onSegmentCommitted`、`onError`）
   - 原生 Kotlin 层全权负责：
     - 段级缓存查询、single-flight 去重、后台优先级预取合成（维持 10–30s 缓冲水位）、WAV 头回填与原子提交
     - Media3 动态 Playlist 更新、`BUFFERING` vs `ENDED` 状态维护、`AudioFocus` / 耳机拔出 / 锁屏媒体按键
     - 后台播放期间将最新 `ReadingProgress` 原子写入 App 私有进度快照，确保强杀进程后误差 $\le 2\text{s}$

---

## 4. 适配后的混合架构蓝图（若选用 `tech-stack.md`）

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ TypeScript / React Native Layer (Expo 58 + Hermes)                      │
│                                                                         │
│  apps/mobile (Expo Router UI)                                           │
│    ├── Library / SAF Directory Tree / Markdown Editor & Block Reader    │
│    └── Mini Player & Fullscreen Player (订阅原生节流状态快照)            │
│                         │                                               │
│  packages/app-host (用例协调: 文档快照、版本冲突提示、资料库管理)       │
│  packages/domain   (纯 TS: ReaderItem / remark AST 语义分段 / 状态模型) │
│  packages/infra    (expo-sqlite WAL 索引 + Native Module TypeScript 端口)│
└─────────────────────────┬───────────────────────────┬───────────────────┘
                          │ Expo Modules JSI (仅传控制指令 / JSON Manifest / 状态事件)
                          ▼                           ▼
┌─────────────────────────────────────┐ ┌─────────────────────────────────┐
│ Native Module: local-saf-fs (Kotlin)│ │ Native Module: local-media-tts  │
│  - SAF OPEN_DOCUMENT_TREE 持久授权   │ │ (Kotlin + JNI)                  │
│  - 多级目录树读写 & 外部变更校验     │ │  - MediaSessionService + Media3 │
│  - 外部音频引用/导入 & 主动导出      │ │  - sherpa-onnx 单线程推理隔离   │
│                                     │ │  - 段级 WAV 原子提交 & 预取队列 │
│                                     │ │  - AudioFocus / 锁屏 / 蓝牙播控 │
│                                     │ │  - (P5) MediaCodec/Muxer M4A    │
└─────────────────────────────────────┘ └─────────────────────────────────┘
```

---

## 5. 两条路线综合对比：纯原生 Android vs. `tech-stack.md` 改造版

| 对比维度 | 路线 A：纯原生 Android（Kotlin + Compose） | 路线 B：`tech-stack.md` 改造版（Expo 58 + 2 个 Kotlin Native Modules） |
| --- | --- | --- |
| **核心引擎代码量（SAF + Media3 + sherpa-onnx）** | 100% Kotlin | **同样需要 ~100% Kotlin**，另加 Expo Modules JSI 绑定与事件桥接胶水代码 |
| **后台锁屏与进程存活可靠性** | **极高**（单进程单运行时，Service 直连仓库与协调器） | **较高（前提是按第 3.4 节将调度循环下沉原生）**；若误把预取循环放 JS 会导致严重锁屏断流 |
| **Markdown + 公式渲染落地速度** | 中（需重新调研 Compose Markdown + LaTeX 方案及其许可证） | **快**（复用 Learn Pace 已验证的 `react-native-enriched-markdown` + RaTeX，但仍需补做分段高亮与源码编辑） |
| **团队开发与单测效率** | 依赖团队 Jetpack Compose 熟练度 | **极高**（直接沿用现有 TS/RN 能力、Vitest 毫秒级单测、OpenSpec 与本地真机脚本） |
| **老机型内存与 APK 体积** | **最优**（无 Hermes/RN/RaTeX 额外开销，对红米 K20 Pro 最友好） | **偏高**（额外叠加 JS 引擎与 RN 运行时内存，需在 P0 真机压测验证是否 OOM/杀后台） |
| **构建与调试复杂度** | **低**（纯 Gradle + Android Studio） | **中高**（pnpm + Metro + Expo Prebuild + Gradle + NDK 双链路，JNI 崩溃调试更重） |
| **未来 iOS 扩展成本** | 高（全量重写） | **低**（UI、Domain、Markdown 分段、SQLite 逻辑全复用，仅补 Swift 原生音频/TTS 模块） |

---

## 6. P0 阶段前置验证建议（先做决定再全量开工）

无论选择路线 A 还是路线 B，以下 **3 项验证**必须在重投入业务 UI 之前完成（预计 1–2 天即可出结论）：

1. **明确产品平台边界（决定路线 A vs B）**：确认未来 6–12 个月是否需要 iOS 版本，以及团队更偏好纯 Kotlin+Compose 还是复用 Learn Pace 的 TS+Expo 工程体系。
2. **许可证快审（阻塞项）**：
   - 若走路线 B：立即核查 `react-native-enriched-markdown` 及其内置 **RaTeX** 原生引擎的许可证是否严格符合 Apache-2.0 / MIT；
   - 两条路线共同核查：`sherpa-onnx` 目标 Android AAR、ONNX Runtime、候选模型（`matcha-icefall-zh-en` / `kokoro-multi-lang-v1_1` INT8 / `vits-melo-tts-zh_en`）及其音素前端是否包含 GPL/LGPL（尤其是 `espeak-ng`）。
3. **最小原生 Spike 真机验证**：在目标真机（含较旧机型如红米 K20 Pro）上直接跑通：`sherpa-onnx` 单线程分段生成 WAV → Media3 动态 Playlist 连续播 30 分钟锁屏 → 实测首段延迟、RTF、段间间隙与峰值内存（若走路线 B，直接套在 Expo Prebuild Dev Client 壳中测真实内存占用）。
