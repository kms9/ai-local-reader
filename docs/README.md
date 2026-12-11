# Local AI Reader 文档目录

本目录包含项目整合后的主架构文档、技术栈评估报告以及历史参考文档。

## 当前主文档

| 文档 | 说明 | 状态 |
| --- | --- | --- |
| [Local AI Reader 统一产品与技术架构方案（V1.0 整合版）](./architecture-unified.md) | 整合 V0.1 基线与 V0.2 评审稿后的单一权威架构基线 | 整合评审版（待 P0 验证） |
| [复用 `docs/tech-stack.md`（Learn Pace 技术栈）可行性评估](./tech-stack-evaluation.md) | 评估 Expo 58 / RN 0.88.1 Monorepo 技术栈对本项目的适配度、风险与改造方案 | 已定案：采用路线 B |
| [ADR-001：路线 B 可行性评估与 P0 前置验证计划](./route-b-blueprint-and-p0-plan.md) | 路线 B 原生/JS 边界切分、可行性红线与 11 项独立验证门槛 | 已定案 |
| [ADR-002：十万字流式架构与音频缓存策略决策](./adr-002-long-book-and-ephemeral-cache.md) | 锁定 Kokoro FP32（6T + 1.25x 原生 + 启动预加载）、纯 CPU、10 万字滑动窗口与 150MB 临时缓存策略 | 已定案 |
| [Local AI Reader 页面架构与主流程交互规格（V2.0）](./ui-pages-and-interactions.md) | 聚焦主流程的 5 核心页架构、2 万字+大文本粘贴编辑/阅读/语音三模式工作台、去掉虚假时长与 72% 进度条 | 已收敛定稿 |

## 原始同步与参考文档

| 文档 | 说明 | 来源 / 最后编辑 |
| --- | --- | --- |
| [本地 AI 阅读器安卓界面系统展示.png](./本地%20AI%20阅读器安卓界面系统展示.png) | 外部产品 UI 概念草稿（8 屏视觉与交互参考） | 本地引入 |
| [Local AI Reader V0.2｜文本阅读与音频播放统一架构方案](./architecture-v0.2.md) | Notion 综合架构评审稿 V0.2（历史参考） | Notion `2026-12-11T03:39:12Z` |
| [安卓端本地 Markdown 离线流式 TTS（边播边存）方案](./offline-streaming-tts-baseline.md) | Notion 基线 TTS 调研与 File-Backed Tail Reader 参考实现（历史参考） | Notion `2026-12-11T03:35:44Z` |
| [Learn Pace 技术栈方案](./tech-stack.md) | 现有项目技术栈参考基线（Expo 58 / RN / TypeScript Monorepo） | 本地引入 |
