import type { FileFolderNode, ReaderItem, VoiceModelInfo } from "./models";

const AGENT_RUNTIME_DOC = `---
title: Agent Runtime 架构解析
tags: [Agent, Runtime, AI]
---

# Agent Runtime 架构解析

## 1. 什么是 Agent Runtime

Agent Runtime 是一个用于构建、运行和管理 AI Agent 的执行环境，它为 Agent 提供了统一的运行时能力，包括上下文管理、工具调用、状态维护和任务编排等。

与传统的 LLM 应用不同，Agent Runtime 不仅关注模型本身的推理能力，更关注 Agent 在真实场景中的“执行能力”，使其能够完成更复杂、更长期的任务。

## 2. 核心架构

一个典型的 Agent Runtime 通常由以下几个核心模块组成：

- **Agent Core**：负责 Agent 的生命周期管理，包括创建、运行、暂停和恢复；
- **Skills/Tools 调度层**：统一管理工具注册、权限隔离与并发调用，把推理意图 → 实际系统动作；
- **Memory & Snapshot**：持久化会话状态，在进程重启后无损恢复任务上下文。

### 关键组件对比

| 模块 | 核心职责 | 典型延迟要求 |
| --- | --- | --- |
| Planner | 任务拆解与路径规划 | 1s - 3s |
| Tool Executor | 沙箱执行 Skills/Tools 调用 | 50ms - 500ms |
| State Store | 本地 SQLite WAL 状态落盘 | ≤ 20ms |

\`\`\`ts
export interface AgentRuntime {
  dispatch(turnId: string, prompt: string): Promise<void>;
  cancel(turnId: string): void;
}
\`\`\`

## 3. 本地优先与离线流式协同

在移动端场景下，例如 \`v2.0.3\` 版本的本地知识阅读器，系统不再强依赖云端接口，而是通过滑动窗口预取机制将长文本按语义段流式转为语音。这样即使面对十万字长书，内存与存储占用依然保持有界可控。

> 核心设计原则：文本阅读、源码编辑与语音听读共享同一份文档资产，切换模式绝不中断后台正在播放的声音。
`;

const LLM_TO_AGENT_DOC = `# 从 LLM 到 Agent：核心能力演进

## 1. 为什么单轮问答不够用

早期的大语言模型主要解决单次文本补全问题，但在真实研发与研究场景中，用户需要的是跨文档阅读、代码检索、工具执行与多轮校验的完整闭环。

## 2. 四项关键跃迁

1. **工具使用（Tool Calling）**：从纯文本输出演进到结构化函数调用。
2. **长期记忆与状态机**：支持跨天、跨会话恢复上下文，避免重复解释背景。
3. **验证与自我修正**：在沙箱内运行测试脚本，根据真实报错迭代修复。
4. **本地优先执行**：越来越多高频能力（如文档解析、离线语音朗读）正在下沉到终端设备，以获得更低延迟和更高隐私保障。
`;

const MCP_DOC = `# MCP 协议与工具调用实践

## 1. 协议定位

Model Context Protocol（MCP）为模型运行时与外部数据源/工具之间定义了标准化的 JSON-RPC 通信契约，避免每个应用重复编写胶水适配层。

## 2. 三大核心原语

- **Tools**：由模型主动发起的可执行操作，例如检索文档或写入文件；
- **Resources**：可被客户端读取的结构化上下文资源；
- **Prompts**：可复用的标准工作流模板。
`;

/** Generates a genuine 22,000+ character structured Chinese-English technical long document for stress-testing paste, edit, lazy reading, and jumping. */
export function buildTwentyThousandCharSample(): string {
  const sections: string[] = [
    "# 端侧 AI 与本地知识库工程实战（2万字长文压测样本）\n\n本文专为测试 Local AI Reader 在 20,000+ 字规模下的大文本粘贴、编辑流畅度、分块渲染、目录秒跳与滑动窗口语音听读体验而构造。\n"
  ];
  const topics = [
    "本地优先存储与 SAF 目录树治理",
    "Markdown AST 语义清洗与中英混读符号规则",
    "端侧 ONNX 推理性能与热降频控制",
    "十万字长书的 O(1) 有界滑动窗口预取",
    "Media3 统一播放器与后台锁屏保活",
    "听读同步坐标映射与防打断跟随交互",
    "轻量临时 LRU 缓存与显式导出边界",
    "多端架构演进与开源许可证 SBOM 审计"
  ];
  for (let i = 0; i < topics.length; i++) {
    const title = topics[i]!;
    sections.push(`\n## ${i + 1}. ${title}\n`);
    for (let p = 1; p <= 8; p++) {
      sections.push(
        `\n### ${i + 1}.${p} 工程实践要点与边界条件\n\n` +
          `在真实移动设备（如搭载骁龙芯片与 Android 15/17 系统的主流终端）上落地「${title}」时，架构团队需要同时权衡首屏响应速度、后台稳定性与电池发热表现。` +
          `当用户从 AI 工具一次性复制粘贴超过两万字的长篇研究报告或整本技术书籍进入编辑模式时，如果前端在每次击键都同步触发完整 Markdown AST 解析或叠加复杂语法高亮 Span，界面必然出现明显掉帧甚至输入法假死。` +
          `因此我们采用纯原生文本承载编辑态，将 AST 解析严格延迟到切入阅读模式或语音模式时按块懒执行。\n\n` +
          `在语音听读链路中，我们通过 Skills/Tools 语义清洗管线先将技术符号（例如版本号 v2.0.${p}、路径分隔符以及流程箭头 → ）转换为自然朗读文本，再以滑动窗口方式仅提前合成当前段之后的 2 到 3 个语义段。` +
          `当缓冲水位达到 20 到 45 秒后，后台推理线程立即进入零 CPU 占用的休眠状态；即便用户突然从第 1 章直接跳到第 ${i + 1} 章的第 ${p} 小节，调度器也会协作取消旧任务并在两秒内从新锚点开播，配合 150MB 临时环形缓存即可实现毫秒级回听 15 秒与无感断电续播。\n`
      );
    }
  }
  return sections.join("");
}

export const INITIAL_FOLDERS: FileFolderNode[] = [
  { path: "内部存储", name: "内部存储", parentPath: null },
  { path: "内部存储/Knowledge", name: "Knowledge", parentPath: "内部存储" },
  { path: "内部存储/Knowledge/AI Research", name: "AI Research", parentPath: "内部存储/Knowledge" },
  { path: "内部存储/Knowledge/AI Research/Agent", name: "Agent", parentPath: "内部存储/Knowledge/AI Research" },
  { path: "内部存储/Knowledge/AI Research/LLM", name: "LLM", parentPath: "内部存储/Knowledge/AI Research" },
  { path: "内部存储/Knowledge/AI Research/MCP", name: "MCP", parentPath: "内部存储/Knowledge/AI Research" },
  { path: "内部存储/Inbox 粘贴剪藏", name: "Inbox 粘贴剪藏", parentPath: "内部存储" }
];

const LONG_SAMPLE = buildTwentyThousandCharSample();

export const INITIAL_ITEMS: ReaderItem[] = [
  {
    id: "doc-agent-runtime",
    title: "Agent Runtime 架构解析",
    fileName: "Agent Runtime 架构解析.md",
    kind: "markdown",
    folderPath: "内部存储/Knowledge/AI Research",
    updatedAt: "2026-12-11",
    sizeBytes: new TextEncoder().encode(AGENT_RUNTIME_DOC).length,
    markdownContent: AGENT_RUNTIME_DOC,
    charCount: AGENT_RUNTIME_DOC.length,
    lastSegmentIndex: 3,
    totalSegments: 11,
    lastMode: "voice",
    lastOpenedAt: Date.now() - 1000 * 60 * 5
  },
  {
    id: "audio-agent-podcast",
    title: "Agent Runtime 播客精讲",
    fileName: "Agent Runtime 播客精讲.mp3",
    kind: "audio",
    folderPath: "内部存储/Knowledge/AI Research",
    updatedAt: "2026-12-10",
    sizeBytes: 28_101_836,
    audioFormat: "MP3",
    durationMs: 28 * 60 * 1000 + 40 * 1000,
    lastAudioPositionMs: 12 * 60 * 1000 + 35 * 1000,
    lastOpenedAt: Date.now() - 1000 * 60 * 25
  },
  {
    id: "doc-long-20k",
    title: "端侧 AI 与本地知识库工程实战（2万字长文）",
    fileName: "端侧 AI 工程实战-2万字样本.md",
    kind: "markdown",
    folderPath: "内部存储/Inbox 粘贴剪藏",
    updatedAt: "2026-12-11",
    sizeBytes: new TextEncoder().encode(LONG_SAMPLE).length,
    markdownContent: LONG_SAMPLE,
    charCount: LONG_SAMPLE.length,
    lastSegmentIndex: 0,
    lastMode: "read",
    lastOpenedAt: Date.now() - 1000 * 60 * 40
  },
  {
    id: "doc-llm-to-agent",
    title: "从 LLM 到 Agent：核心能力演进",
    fileName: "从 LLM 到 Agent：核心能力演进.md",
    kind: "markdown",
    folderPath: "内部存储/Knowledge/AI Research/LLM",
    updatedAt: "2026-12-09",
    sizeBytes: new TextEncoder().encode(LLM_TO_AGENT_DOC).length,
    markdownContent: LLM_TO_AGENT_DOC,
    charCount: LLM_TO_AGENT_DOC.length,
    lastSegmentIndex: 0,
    lastMode: "read",
    lastOpenedAt: Date.now() - 1000 * 60 * 90
  },
  {
    id: "doc-mcp-practice",
    title: "MCP 协议与工具调用实践",
    fileName: "MCP 协议与工具调用实践.md",
    kind: "markdown",
    folderPath: "内部存储/Knowledge/AI Research/MCP",
    updatedAt: "2026-12-08",
    sizeBytes: new TextEncoder().encode(MCP_DOC).length,
    markdownContent: MCP_DOC,
    charCount: MCP_DOC.length,
    lastSegmentIndex: 0,
    lastMode: "read",
    lastOpenedAt: Date.now() - 1000 * 60 * 150
  }
];

export const INITIAL_VOICE_MODELS: VoiceModelInfo[] = [
  {
    id: "matcha-icefall-zh-en",
    name: "Matcha ZH-EN",
    badge: "本地 · 推荐",
    recommended: true,
    description: "非自回归流匹配架构，中英混读均衡流畅，适合长文滑动窗口流式朗读",
    sizeLabel: "约 115 MB",
    sampleRate: 22050,
    status: "ready",
    voices: [{ id: 0, label: "默认知性女声（中英）", group: "中文女声" }]
  },
  {
    id: "vits-melo-tts-zh_en",
    name: "MeloTTS ZH-EN",
    badge: "本地 · 轻量极速",
    description: "体积轻快、推理速度快，原生词典驱动（无 espeak 依赖），老机型友好",
    sizeLabel: "约 167 MB",
    sampleRate: 44100,
    status: "ready",
    voices: [{ id: 0, label: "标准普通话女声（中英）", group: "中文女声" }]
  },
  {
    id: "kokoro-int8-multi-lang-v1_1",
    name: "Kokoro INT8 v1.1",
    badge: "本地 · 高自然度",
    description: "103 音色、自然度高；内存占用较高（约 500MB PSS），建议中高端机型使用",
    sizeLabel: "约 187 MB",
    sampleRate: 24000,
    status: "not_downloaded",
    voices: [
      { id: 45, label: "知性中文女声（zf_045）", group: "中文女声" },
      { id: 18, label: "柔和中文女声（zf_018）", group: "中文女声" },
      { id: 60, label: "沉稳中文男声（zm_060）", group: "中文男声" },
      { id: 72, label: "播客中文男声（zm_072）", group: "中文男声" }
    ]
  }
];
