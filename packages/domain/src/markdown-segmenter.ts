import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type {
  HeadingItem,
  SanitizationPolicy,
  SegmentKind,
  SpeechDocument,
  SpeechSegment
} from "./models";

export const DEFAULT_SANITIZATION_POLICY: SanitizationPolicy = {
  mode: "semantic",
  speakCodePlaceholder: true,
  speakTablesAsNaturalLanguage: true,
  splitTechnicalSlash: true,
  convertArrowsAndSymbols: true,
  tapParagraphToPlay: "single"
};

interface MdastNode {
  type: string;
  value?: string;
  depth?: number;
  alt?: string;
  children?: MdastNode[];
  position?: {
    start?: { offset?: number };
    end?: { offset?: number };
  };
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** Fast deterministic FNV-1a hash (pure TS, zero Node/crypto dependency). */
export function hashString(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export function extractTitleFromMarkdown(raw: string, fallback = "未命名文档"): string {
  const withoutFrontmatter = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
  const lines = withoutFrontmatter.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const headingMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (headingMatch?.[1]) {
      return headingMatch[1].replace(/[*_`[\]]/g, "").trim().slice(0, 40);
    }
    const clean = trimmed.replace(/[*_`#>\-[\]]/g, "").trim();
    if (clean.length > 0) {
      return clean.slice(0, 24);
    }
  }
  return fallback;
}

const PROTECTED_TECH_BRANDS = new Set([
  "ios",
  "macos",
  "hyperos",
  "harmonyos",
  "sqlite",
  "mysql",
  "postgres",
  "postgresql",
  "mongodb",
  "github",
  "gitlab",
  "typescript",
  "javascript",
  "nodejs",
  "nextjs",
  "reactjs",
  "vuejs",
  "pytorch",
  "tensorflow",
  "deepseek",
  "openai",
  "chatgpt",
  "wechat",
  "bytedance",
  "exoplayer",
  "webview",
  "proguard",
  "graphql",
  "devops",
  "mlops",
  "ratex",
  "katex",
  "latex",
  "espeak",
  "iphone",
  "ipad",
  "lora",
  "qlora",
  "saas",
  "paas",
  "iaas",
  "wifi",
  "logcat",
  "localhost",
  "oauth",
  "protobuf",
  "webpack",
  "esbuild",
  "monorepo",
  "turborepo",
  "worktree",
  "codebase",
  "subagent",
  "markdown",
  "frontmatter",
  "minsdk",
  "targetsdk",
  "compilesdk",
  "buildtools",
  "nnapi",
  "xnnpack",
  "ffmpeg",
  "tailwindcss",
  "cloudflare"
]);

function splitCamelAndDigits(token: string): string {
  if (PROTECTED_TECH_BRANDS.has(token.toLowerCase())) {
    return token;
  }
  return token
    // Split letter<->digit boundaries: FP32 -> FP 32, 16KB -> 16 KB, M4A -> M 4 A
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, "$1 $2")
    // Split CamelCase: MediaSessionService -> Media Session Service, XMLParser -> XML Parser
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

function normalizeSpokenText(text: string, policy: SanitizationPolicy): string {
  let out = text
    // Wiki-links [[target|alias]] -> alias, [[target]] -> target
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, "$1")
    // HTML comments
    .replace(/<!--[\s\S]*?-->/g, "")
    // Math blocks $$...$$
    .replace(/\$\$[\s\S]*?\$\$/g, "（此处略过一段公式）");

  if (policy.convertArrowsAndSymbols) {
    out = out
      .replace(/->|→|⇒/g, " 到 ")
      .replace(/<-|←/g, " 来自 ")
      .replace(/⇄|↔/g, " 双向切换 ")
      .replace(/\s*\+\s*/g, " 加 ")
      .replace(/≥/g, " 大于等于 ")
      .replace(/≤/g, " 小于等于 ");
  }

  if (policy.splitTechnicalSlash) {
    // Split technical slashes and backslashes in paths (e.g. Skills/Tools, docs/2026/note, C:\Users\demo)
    // Preserve full URLs protocol :// and standard YYYY/MM/DD dates
    out = out
      .replace(/([A-Za-z\u4e00-\u9fa5])[/\\]([A-Za-z0-9\u4e00-\u9fa5])/g, "$1 $2")
      .replace(/([0-9])[/\\]([A-Za-z\u4e00-\u9fa5])/g, "$1 $2")
      // Split dots inside package names & filenames (e.g. App.tsx, app.logo.localaimdreader) while preserving decimals
      .replace(/([A-Za-z])\.([A-Za-z])/g, "$1 $2");
  }

  if (policy.mode !== "raw") {
    // Version numbers: v2.0.3 -> v 2 点 0 点 3
    out = out.replace(/\b[vV](\d+(?:\.\d+){1,3})\b/g, (_m, ver: string) => {
      return `v ${ver.replace(/\./g, " 点 ")}`;
    });

    // Common numeric units in Chinese-English technical prose
    out = out
      .replace(/(\d+(?:\.\d+)?)\s*ms\b/gi, "$1 毫秒")
      .replace(/(\d+(?:\.\d+)?)\s*kHz\b/gi, "$1 千赫兹")
      .replace(/(\d+(?:\.\d+)?)\s*MHz\b/g, "$1 兆赫兹")
      .replace(/(\d+(?:\.\d+)?)\s*GHz\b/g, "$1 吉赫兹")
      .replace(/(\d+(?:\.\d+)?)\s*Hz\b/g, "$1 赫兹")
      .replace(/(\d+(?:\.\d+)?)\s*fps\b/gi, "$1 帧每秒")
      .replace(/(\d+(?:\.\d+)?)\s*px\b/gi, "$1 像素")
      .replace(/(\d+(?:\.\d+)?)[xX](?=\s*倍)/g, "$1 ")
      .replace(/(\d+(?:\.\d+)?)[xX](?=\s|$|[，。、；：！？）)\]])/g, "$1 倍");

    // Underscores and technical hyphens between words (preserve dates like 2026-12-11 & ranges like 15-30)
    out = out
      .replace(/([A-Za-z0-9])_([A-Za-z0-9])/g, "$1 $2")
      .replace(/([A-Za-z])\-([A-Za-z0-9])/g, "$1 $2")
      .replace(/([0-9])\-([A-Za-z])/g, "$1 $2");

    // Split letter/digit glue & CamelCase per alphanumeric token while protecting known tech brands
    out = out.replace(/[A-Za-z0-9]+/g, (tok) => splitCamelAndDigits(tok));
  }

  return out
    .replace(/\*\*/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n+/g, " ")
    .trim();
}

function extractInlineText(node: MdastNode): string {
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value ?? "";
    case "image":
      return node.alt ? `图片：${node.alt}` : "";
    case "break":
      return " ";
    case "html":
      return "";
    default:
      if (!node.children) return "";
      return node.children.map(extractInlineText).join("");
  }
}

function tableToNaturalLanguage(node: MdastNode): string {
  const rows = node.children ?? [];
  if (rows.length === 0) return "";
  const headerCells = (rows[0]?.children ?? []).map(extractInlineText);
  const parts: string[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = (rows[r]?.children ?? []).map(extractInlineText);
    const pairs = cells
      .map((cell, idx) => {
        const h = headerCells[idx]?.trim();
        const v = cell.trim();
        if (!v) return "";
        return h ? `${h}为${v}` : v;
      })
      .filter(Boolean);
    if (pairs.length > 0) {
      parts.push(pairs.join("，") + "。");
    }
  }
  return parts.join(" ");
}

function estimateSpeechDurationMs(spokenText: string): number {
  if (!spokenText) return 600;
  // Chinese ~4.5 chars/sec (~220ms/char), English words ~2.5 words/sec
  const cjk = (spokenText.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const nonCjk = Math.max(0, spokenText.length - cjk);
  const seconds = cjk / 4.4 + nonCjk / 13.5 + 0.35;
  return Math.max(1200, Math.round(seconds * 1000));
}

export function parseMarkdownToSpeechDocument(
  documentId: string,
  rawMarkdown: string,
  policy: SanitizationPolicy = DEFAULT_SANITIZATION_POLICY
): SpeechDocument {
  const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();

  // Strip YAML frontmatter while tracking exact UTF-16 offset
  let baseOffset = 0;
  let body = rawMarkdown;
  const fmMatch = rawMarkdown.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  if (fmMatch) {
    baseOffset = fmMatch[0].length;
    body = rawMarkdown.slice(baseOffset);
  }

  const tree = parser.parse(body) as unknown as MdastNode;
  const children = tree.children ?? [];

  const segments: SpeechSegment[] = [];
  const headings: HeadingItem[] = [];
  const headingStack: { level: number; text: string }[] = [];

  for (const node of children) {
    const localStart = node.position?.start?.offset ?? 0;
    const localEnd = node.position?.end?.offset ?? localStart;
    const sourceStart = baseOffset + localStart;
    const sourceEnd = baseOffset + localEnd;
    const rawSlice = rawMarkdown.slice(sourceStart, sourceEnd);

    let kind: SegmentKind = "paragraph";
    let headingLevel: number | undefined;
    let rawSpoken = "";
    let speakable = true;

    if (node.type === "heading") {
      kind = "heading";
      headingLevel = node.depth ?? 1;
      const headingText = normalizeSpokenText(extractInlineText(node), policy);
      while (headingStack.length > 0 && (headingStack[headingStack.length - 1]?.level ?? 0) >= headingLevel) {
        headingStack.pop();
      }
      headingStack.push({ level: headingLevel, text: headingText });
      headings.push({
        id: `h-${segments.length}`,
        text: headingText,
        level: headingLevel,
        segmentIndex: segments.length
      });
      rawSpoken = headingText;
    } else if (node.type === "code") {
      kind = "code";
      if (policy.mode === "raw") {
        rawSpoken = node.value ?? "";
      } else if (policy.speakCodePlaceholder) {
        rawSpoken = "此处略过一段代码。";
      } else {
        rawSpoken = "";
        speakable = false;
      }
    } else if (node.type === "table") {
      kind = "table";
      if (policy.speakTablesAsNaturalLanguage && policy.mode !== "concise") {
        rawSpoken = tableToNaturalLanguage(node);
      } else {
        rawSpoken = "此处略过一张表格。";
      }
    } else if (node.type === "list") {
      kind = "list";
      const items = (node.children ?? []).map((li) => extractInlineText(li).trim()).filter(Boolean);
      rawSpoken = items.join("；");
    } else if (node.type === "blockquote") {
      kind = "blockquote";
      rawSpoken = extractInlineText(node);
    } else if (node.type === "thematicBreak") {
      kind = "hr";
      rawSpoken = "";
      speakable = false;
    } else if (node.type === "html") {
      continue;
    } else {
      kind = "paragraph";
      rawSpoken = extractInlineText(node);
    }

    const spokenText = normalizeSpokenText(rawSpoken, policy);
    if (!spokenText) speakable = false;

    const index = segments.length;
    segments.push({
      id: `${documentId}-seg-${index}`,
      index,
      kind,
      headingLevel,
      headingPath: headingStack.map((h) => h.text),
      rawMarkdown: rawSlice,
      spokenText,
      sourceStart,
      sourceEnd,
      estimatedMs: estimateSpeechDurationMs(spokenText),
      contentHash: hashString(`${spokenText}|${policy.mode}|${policy.splitTechnicalSlash}`),
      speakable
    });
  }

  const endTime = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    documentId,
    contentVersion: hashString(rawMarkdown),
    charCount: rawMarkdown.length,
    segments,
    headings,
    parseDurationMs: Math.round((endTime - startTime) * 10) / 10
  };
}
