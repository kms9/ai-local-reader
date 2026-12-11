# Learn Pace 技术栈方案

> 本文档汇总当前仓库的技术栈选型、分层架构、核心依赖版本、构建工具链及双应用技术方案对照，信息与代码库实际配置保持同步。

---

## 1. 总体架构选型

仓库采用 **双应用并行 + 上游只读 Submodule** 结构：

| 应用 / 目录 | 架构定位 | 运行模式 |
| --- | --- | --- |
| `repo/learn-pace-mobile/` | **主应用（Learn Pace）** | **本地优先（Local-First）**：Agent 调度、学习领域规则与数据持久化全部运行于手机端进程内，无需自建业务后端，仅直连外部大模型与可选知识库 API |
| `repo/deeptutor-mobile/apps/mobile/` | **配套客户端（DeepTutor Mobile）** | **服务端驱动薄客户端**：通过 REST + WebSocket 连接 DeepTutor Python/FastAPI 服务端，复用同仓库 `web/` 协议层 |
| `upstream/*` | 上游参考（`deeptutor`、`deeptutor-lite`、`cherry-studio-mobile`） | Git Submodule 锁定提交，仅做业务与工程参考，不作为运行时依赖 |

### Learn Pace 本地优先分层架构

```text
Mobile UI (apps/mobile: Expo 58 / React Native 0.88.1 / Expo Router)
   │  dispatch commands / subscribe projections
   ▼
Application Host (packages/app-host: 用例编排、Turn 协调、记忆/技能/知识库/备份)
   ├── Domain  (packages/domain: 纯 TypeScript 领域模型与规则，零框架/IO 依赖)
   ├── Runtime (packages/runtime: AgentRuntime 端口 + Pi Durable / Pi AI 适配)
   └── Infra   (packages/infra: SQLite / SecureStore / Clock 端口与 Expo/Node 适配)
         ├── Local SQLite (WAL, Schema v12) & SecureStore
         └── External APIs (OpenAI Completions / DeepSeek Flash, ima OpenAPI, Skill Registries)
```

---

## 2. Learn Pace 核心技术栈（`repo/learn-pace-mobile/`）

### 2.1 工程基建与语言工具链

| 类别 | 选型与版本 | 说明 |
| --- | --- | --- |
| 包管理 & Monorepo | `pnpm@10.34.9`（via `corepack`） | Workspace 管理 `apps/*` 与 `packages/*`；配置 `virtualStoreDirMaxLength: 40` 兼容 Android Prefab |
| Node.js | `>= 22.0.0`（`@learn-pace/runtime` 要求 `>= 22.19.0`） | 研发、测试及 Smoke 脚本运行环境 |
| 开发语言 | `TypeScript ^5.8.3` | 全仓 `strict: true`、`noUncheckedIndexedAccess: true`、`target/lib: ES2022`、`moduleResolution: Bundler` |
| 依赖补丁 | pnpm `patchedDependencies` | 维护 2 个最小补丁：`@earendil-works/pi-ai@1.6.0`（24 行 Metro/Android 原生 auth 上下文补丁）、`react-native-enriched-markdown@1.1.1` |
| 脚本执行器 | `tsx 4.23.15` | 运行 Node 侧模型/知识库/记忆/技能 Smoke 脚本 |

### 2.2 Workspace 分层包与边界约束

| 包名 | 路径 | 职责与依赖边界 |
| --- | --- | --- |
| `@learn-pace/domain` | `packages/domain` | 纯 TypeScript 领域层（掌握度算法、复习调度、学习证据、大纲与教学策略）；**严禁引入 RN / Expo / Pi / SQLite** |
| `@learn-pace/runtime` | `packages/runtime` | `AgentRuntime` 抽象端口、Pi Durable 适配、模型配置校验、结构化出题、定性/语义评估与快速自测 |
| `@learn-pace/infra` | `packages/infra` | 存储/凭据/可控时钟接口与 SQLite 迁移；通过条件导出区分通用端口（`.`）、Expo 原生实现（`./expo`）与故障注入测试实现（`./testing`） |
| `@learn-pace/app-host` | `packages/app-host` | 应用服务层：会话与 Turn 协调、LF01/LF02 业务编排、三层记忆、技能管理、ima 知识库接入、备份恢复、复习提醒 |
| `@learn-pace/mobile` | `apps/mobile` | 移动端 UI 壳与页面路由；仅派发命令与渲染投影，不承载业务规则 |

### 2.3 移动端框架、UI 与原生能力

| 类别 | 选型与版本 | 说明 |
| --- | --- | --- |
| 跨端框架 | `Expo 58.0.22` + `React Native 0.88.1` + `React 19.3.0` | JS 引擎采用 **Hermes**；使用 `expo-dev-client 58.0.18` 与 Prebuild 原生工程（非 Expo Go） |
| 路由与导航 | `expo-router 58.0.29`、`react-native-screens 4.30.1`、`react-native-safe-area-context ~5.10.1` | 基于文件系统的原生栈/Tab 路由与 Deep Link（URL Scheme: `learnpace`） |
| 状态管理与样式 | React Context + 自定义 Hooks + RN 原生 `StyleSheet` | 零第三方状态库/CSS 框架；集中主题常量（`src/theme.ts`），订阅 `app-host` 投影快照 |
| Markdown 与公式渲染 | `react-native-enriched-markdown 1.1.1` + `katex 0.17.0` | 原生渲染 Markdown 与 LaTeX 数学公式（Android 侧由 **RaTeX** 排版，Web 侧用 KaTeX）；关闭代码高亮与视频以控制体积；ProGuard 保留块级公式反射构造器 |
| 网络与在线检测 | `expo/fetch`、`@expo/dom-webview 58.0.2` | `expo/fetch` 承担可取消流式请求；`@expo/dom-webview` 用于端侧网络状态探测 |
| 本地系统能力 | `expo-notifications 58.1.7` | 本地定时复习提醒（禁用远程推送 `enableRemoteNotifications: false`） |
| 文件 / 分享 / 加密 | `expo-file-system ~58.0.13`、`expo-document-picker ~58.0.4`、`expo-sharing ~58.0.21`、`expo-clipboard ~58.0.4`、`expo-crypto 58.0.7`、`expo-constants ~58.0.14` | 备份导入导出、技能文件读取、UUID 与随机字节源 |
| 语音输入 | 系统输入法（IME） | 直接复用设备系统语音输入，不引入独立语音 SDK |

### 2.4 AI Agent 运行时与外部模型接入

| 类别 | 选型与版本 | 说明 |
| --- | --- | --- |
| Agent Runtime | `@earendil-works/pi-durable 1.6.0` | 进程内内存 Harness（禁用内置 compaction，以本地 SQLite 为权威状态）；负责工具注册、多轮工具循环与取消控制 |
| LLM 传输与协议 | `@earendil-works/pi-ai 1.6.0`、`@earendil-works/chord 1.6.0`、`@earendil-works/pi-schema 1.6.0` | 使用 `openai-completions` 传输协议，支持流式输出、Tool Calling、JSON 输出与 reasoning 档位 |
| 默认模型接入 | DeepSeek Flash（`https://api.deepseek.com` / `deepseek-flash`） | 支持配置自定义 OpenAI 兼容网关及模型参数（`contextWindow`、`maxTokens`、`reasoning`） |
| Metro 打包适配 | 自定义 `apps/mobile/metro.config.js` | 直接从源码解析 workspace `.ts`；统一 Expo peer 实例；按 `browser` 字段为 Android/iOS 切换 Pi 原生上下文，不打包 Node 文件系统及 Anthropic/GenAI/Bedrock SDK |

### 2.5 本地持久化、安全与备份

| 类别 | 选型与实现 | 说明 |
| --- | --- | --- |
| 本地关系数据库 | `expo-sqlite 58.0.15`（WAL 模式，Schema **v12**） | 使用 `PRAGMA journal_mode = WAL`、`BEGIN IMMEDIATE` 原子迁移与串行写队列（`write-queue.ts`）避免并发锁冲突 |
| 数据表域（v12） | 共 19 张业务表 | 会话层（`sessions` 含长课压缩摘要、`messages`、`session_threads`、`personas`）；精通与测评层（`learning_progress`、`interactions`、`domain_events`）；学习资产层（`knowledge_cards`、`settings`）；扩展层（`skills`、`skill_revisions`、`skill_bindings`、`provider_connections`、`source_bindings`）；记忆层（`memory_docs`、`memory_meta`、`memory_snapshots`、`memory_snapshot_changes`、`memory_traces`） |
| 凭据隔离 | `expo-secure-store 58.0.2` | 独立存储模型 API Key 与 ima 鉴权凭据；SQLite 数据库与导出备份文件严格零明文凭据 |
| 本地备份与校验 | `fflate 0.8.3` + `@noble/hashes ^1.8.0` | 纯 JS 打包与 SHA-256 完整性校验；支持备份格式 v2（含历史 v1 Schema 5/6 向前兼容恢复），篡改或截断文件直接拒绝 |

### 2.6 纯 JS 业务扩展技术栈（零新增原生模块）

| 能力模块 | 技术选型与机制 |
| --- | --- |
| 技能包管理（Skills） | 纯 JS 解析与校验：`yaml 2.9.0`（解析 `SKILL.md` frontmatter）、`fflate 0.8.3`（ZIP 安全解压）、`@noble/hashes`（版本哈希）；支持本地文件/ZIP、公开 GitHub 与远程技能市场（EduHub / SkillHub / ClawHub） |
| 外部知识库（ima OpenAPI） | 只读 HTTPS 接入（`get_doc_content` 与受控 COS 下载，单文件上限 `5 MiB`）；以只读 Agent 工具（`knowledge_search`、`knowledge_read`）提供受限查询与离线引用溯源 |
| 三层学习记忆 | 基于本地 SQLite 实现 L1（活动快照与轨迹）→ L2（模块摘要：`chat`/`quiz`/`notebook`/`kb`）→ L3（长期画像：`recent`/`profile`/`scope`/`preferences`）的聚合、溯源与建议生成 |

### 2.7 原生构建与目标平台

| 平台 | 构建工具链与约束 |
| --- | --- |
| **Android** | 目标平台 Android 7.0+（ARM64 优先发布）；真机构建工具链：JDK 21、Android Platform 37.0、Build Tools 37.0.0、NDK `27.1.12297006`、CMake `3.22.1`；Release 启用 R8 + 内置 Hermes bundle（`expo-build-properties 58.0.12` 配置 `buildArchs` 与 `extraProguardRules`） |
| **iOS** | 最低系统版本 iOS 16.4；构建工具链：Xcode 26.4+、CocoaPods；Bundle ID `app.learnpace.m1`；构建前通过 `ios:prepare` 准备 `react-native-enriched-markdown` 原生公式依赖 |

---

## 3. 配套客户端技术栈：DeepTutor Mobile（`repo/deeptutor-mobile/apps/mobile/`）

用于与 DeepTutor 官方服务端架构保持兼容的移动端客户端，与 Learn Pace 的核心技术差异如下：

| 维度 | Learn Pace (`repo/learn-pace-mobile`) | DeepTutor Mobile (`repo/deeptutor-mobile/apps/mobile`) |
| --- | --- | --- |
| 后端依赖 | 无（本地运行 Agent 与数据库，仅直连 LLM API） | 依赖自托管 DeepTutor Python/FastAPI 服务 |
| 包管理 | `pnpm` Workspace | `npm`（独立应用目录）+ `patch-package 8.0.1` |
| Expo / RN / React | Expo `58.0.22` / RN `0.88.1` / React `19.3.0` | Expo `57.0.34` / RN `0.86.3` / React `19.2.3` |
| TypeScript | `^5.8.3` | `~6.0.3` |
| 通信与协议复用 | 进程内 Pi Durable + `expo/fetch` | HTTP REST (`/api/auth/*`) + WebSocket (`/ws`)；通过 `@/` 别名直接复用同仓库 `web/` 的 `TurnRuntimeClient` 与协议契约 |
| 状态同步 | React Context + 自定义 Hooks | `useSyncExternalStore` 订阅会话与运行时快照 |
| 本地存储 | `expo-sqlite` (WAL, v12) + `expo-secure-store` | `@react-native-async-storage/async-storage 2.2.0` + 原生 Cookie Store |
| 动画 / 原生工程 | 轻量原生组件；Prebuild 管理 | `react-native-reanimated 4.5.1` + `react-native-worklets 0.10.1`；`android/` 与 `ios/` 原生工程直接纳入 Git 管理 |
| 测试与代码检查 | `Vitest 3.1.3` + `tsc --noEmit` | `Jest 29.6.3` + `jest-expo` + `@testing-library/react-native` + `ESLint 8` + `Prettier 2` |

---

## 4. 测试、规格与工程治理工具链

| 维度 | 工具与机制 |
| --- | --- |
| 规格驱动开发 | **OpenSpec**（`openspec/config.yaml`，`schema: spec-driven`），通过主规格与变更归档约束架构边界与技术冻结决策 |
| 单元测试（Learn Pace） | `Vitest 3.1.3`（Node 环境，`vitest.config.ts`），配合 `packages/infra/src/testing/fault-store.ts` 故障注入与可控时钟覆盖领域、存储、宿主与组件逻辑 |
| 类型与构建校验 | `corepack pnpm typecheck`（全 5 个 Workspace 包 `tsc --noEmit`）；真机验证通过隔离包名 Release 构建、`adb` 冷启动与强杀恢复测试、以及 USB 回环配置脚本（`provision-usb.mjs`）完成 |
