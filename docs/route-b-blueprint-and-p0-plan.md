---
title: "ADR-001：路线 B（Expo 58 + 定制原生 Kotlin 模块）可行性评估与独立验证拆分计划"
status: "已确认技术路线（路线 B + Media3 Transformer，不引 FFmpeg）"
date: "2026-12-11"
references:
  - "./architecture-unified.md"
  - "./tech-stack-evaluation.md"
  - "./tech-stack.md"
---

# ADR-001：路线 B（Expo 58 + 定制 Kotlin 原生模块）可行性评估与独立验证拆分计划

> 本文档已锁定以下架构基线决策：
> 1. 采用 **路线 B**：基于 [tech-stack.md](./tech-stack.md) 裁剪改造（`Expo 58 / RN 0.88.1 / TypeScript Monorepo` + 定制 Kotlin Expo Modules）；
> 2. **不引入 FFmpeg**，严格坚持 Apache-2.0 / MIT 路线；缓存压缩与多段合并导出优先采用 Android 官方 **Media3 `Transformer`**（通过 `AudioTranscoder` 接口解耦，保留未来扩展弹性）；
> 3. 将所有高风险技术点拆分为 **11 个可独立运行、可量化验收的功能验证点（V01–V11）**，在投入正式业务页面开发前逐一击破。

---

## 1. 路线 B 整体可行性与架构红线

### 1.1 已核实的关键底座与合规信号（仍须在 V02 对最终打包产物二次审计）

- **`react-native-enriched-markdown`**：代码为 **MIT** 协议。
- **RaTeX（Android 原生公式渲染引擎）**：Rust 代码为 **MIT** 协议，内置 KaTeX 字体为 **SIL OFL 1.1**（允许嵌入分发，需保留字体声明，非 GPL）。
- **`sherpa-onnx` v2.x**：从 v2.0.0 起移除核心仓库与官方标准 AAR 中的 `espeak-ng` / `piper-phonemize`（消除 GPL-3.0 传染）；但须实测 `matcha-icefall-zh-en`、`kokoro-multi-lang-v1_1` 在无 `espeak-ng` 下的英文技术词 OOV 读音（`vits-melo-tts-zh_en` 本身基于 `lexicon.txt` + `dict/`，不依赖 `espeak-ng`）。
- **Media3 全家桶（`exoplayer` / `session` / `transformer`）**：纯 **Apache-2.0** 协议，零额外 C/C++ `.so` 体积，天然兼容 Android 15+ **16KB 内存页对齐**，与播放核心共享同一依赖体系。

### 1.2 两条绝对架构红线

1. **红线 1 — 锁屏后台调度绝不可放 JS 层**：退后台或 Activity 销毁后 Hermes/JS 线程会被系统限流或挂起。激活中的「播音 + 后续语义段预取合成 + 动态追加 Playlist」循环必须完全运行在原生 Kotlin `MediaSessionService` 内部。
2. **红线 2 — 原始 PCM 绝不可跨 JSI/Bridge 传输**：`sherpa-onnx` 产出的 `FloatArray` / PCM16 必须在原生 Kotlin 线程直接落盘回填 WAV 头并原子提交；JS 只下发控制指令与 JSON Manifest、订阅节流后的轻量状态事件。

---

## 2. 原生能力 vs JS/TS 层切分总览

### 2.1 必须使用原生能力（Kotlin / JNI，通过 Expo Modules API 封装）

| 原生模块 | 核心职责 | 实现方案与可行性 |
| --- | --- | --- |
| **`modules/local-saf-fs`** | SAF `OPEN_DOCUMENT_TREE` 持久授权、多级目录树扫描、Markdown 原地读写、外部修改冲突校验、外部音频导入、主动导出至 SAF | Kotlin 封装 `DocumentsContract` 批量投影查询（避免 `DocumentFile.listFiles()` 慢查询）与持久化权限校验；**可行性极高** |
| **`modules/local-media-tts`** | ① `sherpa-onnx` v2.0.4 单线程推理隔离（默认 `Kokoro FP32` 6 线程 + 1.25x 原生倍速 + 启动异步预加载）、动态采样率、段级 WAV 原子提交与 150MB 临时 LRU<br>② **将 `SlidingWindowTtsCoordinator` 包进标准的 `MediaSessionService` + `FOREGROUND_SERVICE_MEDIA_PLAYBACK`**，不仅防止 HyperOS 等系统锁屏 15–30 分钟后杀后台，还原生接管**锁屏/通知栏播控卡片、蓝牙耳机双击暂停/切段、AudioFocus 与强杀续播**<br>③ 统一承载外部音频与分段 TTS 动态 Playlist | 标准 AndroidX Media3 + `sherpa-onnx-2.0.4.aar`（`arm64-v8a`，100% 无 GPL）+ Expo Config Plugin 注入 Service 与 `FOREGROUND_SERVICE_MEDIA_PLAYBACK`；**可行性已真机验证高** |
| **`modules/local-media-tts` 内置 `AudioTranscoder`（P5 启用，P0 先做 V08 预验证）** | 分段 WAV 合并导出单个 `.m4a`、后台低优先级 WAV → 64kbps `.m4a` 缓存压缩（纯 `.wav` 合并由 Kotlin 直接拼字节完成） | 优先采用 AndroidX **Media3 `Transformer`**（`EditedMediaItemSequence` + AAC 编码）+ `WorkManager`；**可行性高**，需在 V08 实测 22.05kHz/24kHz 单声道机型兼容与时长偏移 |

### 2.2 保留在 TypeScript / Expo 层的能力

- **UI 与路由**：`Expo 58` + `RN 0.88.1` + `expo-router` + React Context/Hooks + `StyleSheet`
- **纯领域层（`packages/domain`）**：`ReaderItem`、`SpeechDocument`、`SpeechSegment`、版本快照、状态机、策略规则 + `Vitest` 单测
- **Markdown AST 语义清洗与分段**：纯 TS `remark-parse` + `remark-gfm`（MIT，保留精确 UTF-16 `offset`）
- **Markdown 与公式渲染**：`react-native-enriched-markdown` + RaTeX（按语义段分块接入虚拟列表）
- **元数据持久化与哈希**：`expo-sqlite`（WAL + 串行 `write-queue`）+ `@noble/hashes`（SHA-256）

---

## 3. 独立功能点验证矩阵（V01–V11 · 实时进度同步）

> **最新验证进度（2026-12-11，Xiaomi 15 / Android 17 实测）**：
> - ✅ **已通过**：
>   - **V01**（Expo 58 + RN 0.88.2 + 双原生模块 `local-media-tts` / `local-saf-fs` + `react-native-enriched-markdown` + `expo-sqlite` WAL，**开启 R8 Release APK `69.96 MB`** 编包与冷启动零闪退；**24/24 `.so` 100% 通过 16KB 页对齐**；Hermes 基线 PSS `117 MB`，叠加 `Kokoro FP32` 冷预热 `1154ms` 后总 PSS `615.8 MB`）
>   - **V02**（自动化脚本 `scripts/audit-apk-v01-v02.py` 实测 APK **零 `espeak-ng` / 零 `piper-phonemize` / 零 FFmpeg / 零 GPL**，21 个 KaTeX 字体为 SIL OFL 1.1）
>   - **V03–V06**（单线程隔离 + 启动异步预加载 + `Kokoro v1.1 FP32` 6T/1.25x 原生倍速 `RTF=0.50` + 150MB 临时 LRU + Media3 滑动窗口衔接 + 10 万字跳转）
> - ⏸️ **延后至后续阶段**：**V08**（P5 Media3 `Transformer` 导出转码）、**V09**（Markdown 清洗细化打磨）、**V10**（万字分块听读 UI 细化打磨）
> - 🎯 **当前最后一项待真机交互确认**：**V11**（SAF 默认本地文件夹授权 + 200 文件多级投影扫描耗时 + 强杀重启持久权限 + 外部冲突拦截，已装入 `app.logo.localaimdreader` Release App 待点击授权实测）

为避免耦合排障，在正式开发业务 UI 前，构建一个**极简 P0 验证外壳（内置 1 个调试菜单页，每个真机验证点独立入口）**，配合纯 Node 自动化测试，将全部风险拆解为 **4 条赛道、11 个原子验证点**。

### 赛道 A：工程构建与合规基线（阻断入口，最先执行）

| 编号 | 独立验证点 | 验证方式与输入 | 量化通过门槛（Pass Criteria） | 依赖 | 失败退路 |
| --- | --- | --- | --- | --- | --- |
| **V01** | **Expo 58 Prebuild 双原生模块编译 + R8 + 16KB 对齐** | 搭建最小 pnpm Monorepo + 空壳 `local-saf-fs` / `local-media-tts`，同时引入 `sherpa-onnx` v2.x AAR（`arm64-v8a`）、Media3（`exoplayer`/`session`/`transformer`）与 `react-native-enriched-markdown`；打出 Debug 与开启 R8 的 Release APK | 1. Debug & Release 均编译安装成功、无 NDK/Prefab/R8 冲突<br>2. JSI `ping()` 双向调用正常<br>3. `zipalign` / ELF 检查通过 **16KB 页对齐** | 无 | 补齐 ProGuard 规则；若官方 AAR 与 NDK 27 / 16KB 不兼容，源码编译精简版 AAR |
| **V02** | **全量产物 SBOM 与许可证自动化审计** | 扫描 V01 实际产出的 Gradle 传递依赖树、解包 APK 内 `.so` 与 assets、三候选模型目录、RaTeX 字体资源 | 1. 零 `espeak-ng`、零 GPL/LGPL 传染依赖<br>2. 产出完整 `THIRD_PARTY_NOTICES` 草案（含 SIL OFL 1.1 字体声明） | V01 | 替换含 copyleft 的构建或模型资产，不达标不放行发布 |

### 赛道 B：离线 TTS 推理与落盘可靠性（决定产品生死）

| 编号 | 独立验证点 | 验证方式与输入 | 量化通过门槛（Pass Criteria） | 依赖 | 失败退路 |
| --- | --- | --- | --- | --- | --- |
| **V03** | **`sherpa-onnx` 单线程生命周期与协作取消压测** | 单例 `OfflineTts` 绑定专用单线程执行器；动态读取 `tts.sampleRate()`；循环测试「加载 → 合成 → 中途取消（callback 返回 0）→ 切换模型 → 释放」各 20 次 | 1. 连续循环零 JNI 崩溃、零原生内存持续上涨<br>2. 协作取消响应 P95 $\le 3\text{s}$ | V01 | 缩短单次推理最大分句字数（如压到 40–80 字）降低取消尾延迟 |
| **V04** | **三候选模型真机 Benchmark & 无 `espeak-ng` 英文 OOV 听感评测** | 固定语料（200 字短文 + 30 分钟中英技术长文，含 `API/Expo/Kubernetes/v2.0.3/node.js/SHA-256`）在主力机与老机型实测 `matcha-icefall-zh-en`、`vits-melo-tts-zh_en`、`kokoro-multi-lang-v1_1`（INT8） | 1. 至少 1 个合规模型：热首播 $\le 3\text{s}$、冷首播 $\le 6\text{s}$<br>2. 30 分钟持续 $\text{RTF} \le 0.85$（含发热降频）<br>3. 关键英文技术术语可清晰听懂 | V03 | 若 `matcha`/`kokoro` 脱离 `espeak-ng` 英文退化严重，改用 `vits-melo-tts-zh_en` 或补 Apache/MIT 英文词典+规则 G2P（如 CMUdict） |
| **V05** | **段级 WAV 原子落盘、`single-flight` 去重与强杀恢复** | 并发发起 5 个同 `segmentHash` 合成请求；合成中途执行 `adb shell am force-stop` 模拟强杀并重启 | 1. 同 Hash 并发只触发 1 次真实推理<br>2. 仅完整校验过 44 字节 WAV 头的文件进入正式缓存目录<br>3. 启动自动清理孤儿 `tmp/*.part`，零损坏缓存 | V03 | 加固文件锁与临时目录事务校验逻辑 |

### 赛道 C：Media3 播放、锁屏后台与 Transformer（核心体验与稳定性）

| 编号 | 独立验证点 | 验证方式与输入 | 量化通过门槛（Pass Criteria） | 依赖 | 失败退路 |
| --- | --- | --- | --- | --- | --- |
| **V06** | **Media3 动态 Playlist 分段切换、缓冲态与外部音频兼容** | 用预置外部 MP3/M4A/WAV + 10 段顺序动态追加的 TTS WAV（人为注入 2–4s 生成延迟），测试连续播放、Seek、0.75x–2.0x 倍速、立即停止 | 1. 外部音频与分段 WAV 共用同一播放器无切换断层<br>2. 段间切换无爆音、无明显卡顿<br>3. 后续未就绪时稳定处于 `BUFFERING` 不误报 `ENDED`<br>4. 停止播放 $\le 500\text{ms}$ | V01 | 若段间间隙或首播延迟不达标，启用自定义 Media3 `DataSource` 或修复 P0 缺陷后的 File-Backed Tail Reader |
| **V07** | **双运行时 30 分钟锁屏后台自主预取 + 内存与强杀恢复** | Release 构建下发 30 分钟 Manifest 后立即退后台 + 锁屏 + 开启“不保留活动”销毁 RN Activity；期间叠加耳机按键、拔耳机、来电打断、`adb dumpsys meminfo` 内存采样及强杀重启 | 1. RN Activity 销毁后，原生 `MediaSessionService` 自主预取不断流跑满 30 分钟<br>2. 主力机与老机型无 OOM、无系统杀后台<br>3. 耳机/蓝牙/来电行为正确，强杀重启进度误差 $\le 2\text{s}$ | V04, V06 | 老机型若因叠加 Hermes+ONNX 逼近内存上限，切更轻模型或预生成模式；极端不达标则回退路线 A |
| **V08** | **Media3 `Transformer` 多段 WAV 合并导出 & 转码 M4A 兼容性与对齐验证** | 输入 10 段 22.05kHz / 24kHz 单声道 WAV，调用 `EditedMediaItemSequence` + Media3 `Transformer` 合并转码为 64kbps AAC `.m4a`；在主力机与老机型实测 | 1. 全部测试机型转码成功，无单声道/非 44.1kHz 采样率硬编报错<br>2. 体积较 WAV 缩减 $\ge 75\%$，转码耗时可接受<br>3. 产出 `.m4a` 实测时长与原 WAV 累加时长误差可控（记录 AAC priming delay，验证对齐映射无明显漂移） | V01 | 若某老机型硬件 AAC 编码器拒绝 22.05kHz/24kHz 单声道，在 Transformer `AudioProcessor` 链路中自动先重采样至 44.1kHz/48kHz 再编码；若仍大面积不兼容，保留纯 Kotlin WAV 导出并再评估精简 Audio-only LGPL FFmpeg |

### 赛道 D：文本领域、听读 UI 与本地 SAF（可与赛道 B/C 完全并行）

| 编号 | 独立验证点 | 验证方式与输入 | 量化通过门槛（Pass Criteria） | 依赖 | 失败退路 |
| --- | --- | --- | --- | --- | --- |
| **V09** | **纯 TS Markdown AST 清洗与分段（Golden Fixtures）** | 在 `packages/domain` 用 `remark-parse` + `remark-gfm` + `Vitest` 跑 15+ 边界用例（Frontmatter、HTML 注释、双链 `[[a\|b]]`、代码块、GFM 表格转自然语言、公式、`v2.0.3`/`node.js`/URL 防误切） | 1. 全量 Golden 用例 100% 通过<br>2. 每段 `sourceStart`/`sourceEnd` 精准回切原文（UTF-16 零错位）<br>3. 首段短句与常规段切分策略可配置 | **无（纯 Node，Day 1 可直接跑）** | 补充自定义 AST 节点访问器与正则边界保护规则 |
| **V10** | **`react-native-enriched-markdown` 万字分块渲染、点击 Seek 与高亮跟随** | 1 万字含表格/代码块/LaTeX 公式的文档经 V09 拆为 `SpeechSegment[]`，放入虚拟列表并用模拟音频时钟驱动高亮；测试点击段落、自动居中滚动、手动滚动打断跟随、切换源码编辑 | 1. 万字文档快速滑动流畅无明显掉帧<br>2. 点击任意段精准回传 `segmentId`，高亮不跳动<br>3. 手动滚动不触发 Seek；源码编辑保存回切正常 | V01, V09 | 若每段独立挂载 `enriched-markdown` 实例偏重，按自然段组/章节合块，或纯文本段用轻量原生 `Text`、仅复杂/公式块用 `enriched-markdown` |
| **V11** | **Android SAF 多级目录 `DocumentsContract` 投影扫描、持久授权与冲突检测** | 真机准备含 200+ `.md` 的 4 级嵌套本地目录；测试 `OPEN_DOCUMENT_TREE`、重启持久权限、递归扫描耗时、新建/编辑/重命名、外部文件管理器修改同文件后触发冲突提示、外部音频 URI 引用与失联标记 | 1. 200+ 文件多级扫描耗时 $\le 500\text{ms}$<br>2. 重启 App 无需重新授权<br>3. 外部改动 100% 被检出且绝不静默覆盖 | V01 | 增加按目录层级懒加载 + SQLite 节点缓存 + 下拉增量同步 |

---

## 4. 验证执行依赖图与推荐排期顺序

```text
Day 1 (可完全并行启动):
  ├── [纯 Node，零原生阻塞] V09 (remark AST 语义分段 & Golden Fixtures)
  └── [Android 骨架构建]   V01 (Expo 58 Prebuild + 双模块 + Media3 + sherpa-onnx + R8/16KB)
                              │
                              ├──► V02 (全量 SBOM & 许可证审计)
                              ├──► V08 (Media3 Transformer 合并转码与时长对齐验证)
                              ├──► V11 (SAF 200+ 文件扫描 & 持久授权 & 冲突检测)
                              ├──► V10 (万字分块 Markdown 渲染 & 听读高亮跟随)  ◄── 依赖 V09
                              ├──► V06 (Media3 动态 Playlist 间隙/缓冲/外部音频)
                              └──► V03 (sherpa-onnx 单线程生命周期 & 取消压测)
                                      │
                                      ├──► V05 (段级 WAV 原子落盘 & single-flight & 强杀恢复)
                                      └──► V04 (三模型真机 Benchmark & 无 espeak 英文读音)
                                              │
                                              └──► V07 (30 分钟锁屏自主预取 + 叠加内存压测) ◄── 依赖 V06
```

### 建议执行批次（每批有明确验收交付物）

- **第 1 批（地基，立即开工）**：**V09 + V01 + V02** —— 先让纯 TS 语义清洗和 Android Release 构建/合规双双绿灯。
- **第 2 批（核心音频与 TTS，决定架构是否锁死）**：**V03 + V04 + V05 + V06 → V07** —— 跑出真机模型选型结论与 30 分钟锁屏内存报告。
- **第 3 批（生态与体验补齐）**：**V08 + V10 + V11** —— 确认 Media3 Transformer 转码兼容、万字听读渲染流畅度与 SAF 目录性能，全部绿灯后直接切入 P1 正式业务开发。
