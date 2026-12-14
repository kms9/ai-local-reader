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

const TERMINAL_PUNCT_RE = /[。！？.!?:：；;，,、]$/;

type LooseLineKind =
  | "blank"
  | "fence"
  | "heading"
  | "blockquote"
  | "list"
  | "table"
  | "hr"
  | "prose";

interface ScannedLine {
  text: string;
  start: number;
  end: number; // excludes line ending
  eolEnd: number; // includes \r\n or \n
  indent: number;
  kind: LooseLineKind;
}

const TABLE_DELIM_RE =
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$|^\s*\|\s*:?-{3,}:?\s*\|\s*$/;
const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING_RE = /^\s{0,3}#{1,6}(?:\s|$)/;
const BLOCKQUOTE_RE = /^\s{0,3}>/;
const LIST_ITEM_RE = /^\s*(?:[*+-]|\d{1,9}[.)])\s+/;
const HR_RE = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;

function isPotentialTableRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || !trimmed.includes("|")) return false;
  if (HEADING_RE.test(line) || BLOCKQUOTE_RE.test(line) || FENCE_RE.test(line)) return false;
  return true;
}

/**
 * Inserts virtual blank lines at structural block boundaries where single-newline
 * pasted text (e.g. from AI chats, WeChat, web pages, notes) would otherwise be
 * collapsed by CommonMark soft-break / lazy-continuation rules, while tracking exact
 * insertion offsets so every AST span maps back losslessly to the original UTF-16 string.
 */
function prepareLooseMarkdownForParsing(body: string): {
  normalized: string;
  mapOffset: (normOffset: number) => number;
} {
  if (!body || !body.includes("\n")) {
    return {
      normalized: body,
      mapOffset: (o) => Math.max(0, Math.min(body.length, o))
    };
  }

  const lines: ScannedLine[] = [];
  let pos = 0;
  const len = body.length;
  while (pos < len) {
    const nlIdx = body.indexOf("\n", pos);
    const hasNl = nlIdx !== -1;
    const rawEnd = hasNl ? nlIdx : len;
    const end = rawEnd > pos && body[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd;
    const eolEnd = hasNl ? nlIdx + 1 : len;
    const text = body.slice(pos, end);
    let indent = 0;
    while (indent < text.length && (text[indent] === " " || text[indent] === "\t")) {
      indent += text[indent] === "\t" ? 4 : 1;
    }
    lines.push({ text, start: pos, end, eolEnd, indent, kind: "prose" });
    pos = eolEnd;
  }

  // Pass 1: classify fences, headings, lists, blockquotes, hr, blank
  let inFenceChar = "";
  let inFenceLen = 0;
  const inFenceFlags: boolean[] = new Array(lines.length).fill(false);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.text.trim();

    if (inFenceChar) {
      inFenceFlags[i] = true;
      line.kind = "fence";
      const closeMatch = line.text.match(FENCE_RE);
      if (
        closeMatch &&
        closeMatch[1]![0] === inFenceChar &&
        closeMatch[1]!.length >= inFenceLen &&
        trimmed.replace(new RegExp(`\\${inFenceChar}`, "g"), "").length === 0
      ) {
        inFenceChar = "";
        inFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = line.text.match(FENCE_RE);
    if (fenceMatch) {
      inFenceChar = fenceMatch[1]![0]!;
      inFenceLen = fenceMatch[1]!.length;
      inFenceFlags[i] = true;
      line.kind = "fence";
      continue;
    }

    if (!trimmed) {
      line.kind = "blank";
    } else if (HEADING_RE.test(line.text)) {
      line.kind = "heading";
    } else if (BLOCKQUOTE_RE.test(line.text)) {
      line.kind = "blockquote";
    } else if (HR_RE.test(line.text)) {
      line.kind = "hr";
    } else if (LIST_ITEM_RE.test(line.text)) {
      line.kind = "list";
    } else {
      line.kind = "prose";
    }
  }

  // Pass 2: detect GFM tables outside code fences (even when preceded by single \n without blank line)
  for (let i = 0; i + 1 < lines.length; i++) {
    if (inFenceFlags[i] || inFenceFlags[i + 1]) continue;
    const cur = lines[i]!;
    const next = lines[i + 1]!;
    if (isPotentialTableRow(cur.text) && TABLE_DELIM_RE.test(next.text)) {
      cur.kind = "table";
      next.kind = "table";
      let j = i + 2;
      while (j < lines.length && !inFenceFlags[j]) {
        const row = lines[j]!;
        if (row.kind === "blank" || !isPotentialTableRow(row.text)) break;
        row.kind = "table";
        j++;
      }
      i = j - 1;
    }
  }

  // Pass 3: insert virtual \n between block boundaries that lack a blank line
  const outParts: string[] = [];
  const insertedOffsets: number[] = [];
  let normLen = 0;
  let inList = false;

  for (let i = 0; i < lines.length; i++) {
    const cur = lines[i]!;
    const rawLineWithEol = body.slice(cur.start, cur.eolEnd);
    outParts.push(rawLineWithEol);
    normLen += rawLineWithEol.length;

    if (inFenceFlags[i]) {
      inList = false;
      continue;
    }

    if (cur.kind === "list") {
      inList = true;
    } else if (cur.kind === "blank") {
      inList = false;
    } else if (!(cur.kind === "prose" && cur.indent > 0 && inList)) {
      inList = false;
    }

    if (i + 1 >= lines.length || inFenceFlags[i + 1]) continue;
    const next = lines[i + 1]!;
    if (cur.kind === "blank" || next.kind === "blank") continue;

    let needBlank = false;
    if (next.kind === "table" && cur.kind !== "table") {
      needBlank = true;
    } else if (cur.kind === "table" && next.kind !== "table") {
      needBlank = true;
    } else if (inList && next.kind !== "list" && next.indent === 0) {
      // Stop CommonMark lazy continuation from swallowing headings/tables/paragraphs into a list
      needBlank = true;
    } else if (cur.kind === "blockquote" && next.kind !== "blockquote") {
      // Stop blockquote lazy continuation
      needBlank = true;
    } else if (cur.kind === "prose" && next.kind === "prose" && !inList && next.indent === 0) {
      // Preserve single-newline paragraph breaks common in copied plain text / AI chat replies
      needBlank = true;
    } else if (
      cur.kind === "prose" &&
      !inList &&
      (next.kind === "heading" || next.kind === "blockquote" || next.kind === "list")
    ) {
      needBlank = true;
    }

    if (needBlank && cur.eolEnd > cur.end) {
      insertedOffsets.push(normLen);
      outParts.push("\n");
      normLen += 1;
    }
  }

  if (insertedOffsets.length === 0) {
    return {
      normalized: body,
      mapOffset: (o) => Math.max(0, Math.min(body.length, o))
    };
  }

  const normalized = outParts.join("");
  const mapOffset = (normOffset: number): number => {
    let lo = 0;
    let hi = insertedOffsets.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (insertedOffsets[mid]! < normOffset) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, Math.min(body.length, normOffset - lo));
  };

  return { normalized, mapOffset };
}

/**
 * Normalizes externally pasted text (from AI chats, WeChat, web pages, notes) into clean Markdown:
 * - Unifies line breaks (\r\n, \r, Unicode line/paragraph separators) and non-breaking spaces.
 * - Restores missing blank lines around tables, headings, blockquotes, list exits, and single-newline paragraphs
 *   while leaving fenced code blocks and nested list indentation intact.
 */
export function normalizePastedMarkdown(raw: string): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/[\r\u2028\u2029]/g, "\n")
    .replace(/\u00A0/g, " ");
  return prepareLooseMarkdownForParsing(cleaned).normalized;
}

function ensurePauseEnding(text: string): string {
  const t = text.trim();
  if (!t) return "";
  return TERMINAL_PUNCT_RE.test(t) ? t : `${t}。`;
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
      .replace(/[─—-]+▶|->|→|⇒|▶/g, " 到 ")
      .replace(/<-|←/g, " 来自 ")
      .replace(/⇄|↔/g, " 双向切换 ")
      .replace(/[─—]{2,}/g, " ")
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
      .replace(/(\d+(?:\.\d+)?)\s*(?:㎡|m²)/g, "$1 平方米")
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
    .replace(/([。！？.!?:：；;，,、])\s*\n+\s*/g, "$1 ")
    .replace(/\s*\n+\s*/g, "，")
    .replace(/[ \t]+/g, " ")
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
      return "\n";
    case "html":
      return "";
    case "list": {
      const items = (node.children ?? [])
        .map((li) => extractInlineText(li).trim())
        .filter(Boolean)
        .map(ensurePauseEnding);
      return items.join(" ");
    }
    case "listItem":
    case "blockquote": {
      const blocks = (node.children ?? [])
        .map((ch) => extractInlineText(ch).trim())
        .filter(Boolean);
      if (blocks.length <= 1) return blocks[0] ?? "";
      return blocks.map(ensurePauseEnding).join(" ");
    }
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

  const { normalized: parseBody, mapOffset } = prepareLooseMarkdownForParsing(body);
  const tree = parser.parse(parseBody) as unknown as MdastNode;
  const children = tree.children ?? [];

  const segments: SpeechSegment[] = [];
  const headings: HeadingItem[] = [];
  const headingStack: { level: number; text: string }[] = [];

  const pushSegment = (
    kind: SegmentKind,
    sourceStart: number,
    sourceEnd: number,
    rawSpoken: string,
    speakableInit: boolean,
    headingLevel?: number
  ) => {
    const rawSlice = rawMarkdown.slice(sourceStart, sourceEnd);
    const spokenText = normalizeSpokenText(rawSpoken, policy);
    const speakable = speakableInit && spokenText.length > 0;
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
  };

  for (const node of children) {
    const normStart = node.position?.start?.offset ?? 0;
    const normEnd = node.position?.end?.offset ?? normStart;
    const sourceStart = baseOffset + mapOffset(normStart);
    const sourceEnd = baseOffset + mapOffset(normEnd);

    if (node.type === "html") {
      continue;
    }

    if (node.type === "list") {
      // Emit each top-level list item as its own segment so long/nested lists stay granular & readable
      const listItems = node.children ?? [];
      if (listItems.length > 0) {
        for (const li of listItems) {
          const liNormStart = li.position?.start?.offset ?? normStart;
          const liNormEnd = li.position?.end?.offset ?? normEnd;
          const liStart = baseOffset + mapOffset(liNormStart);
          const liEnd = baseOffset + mapOffset(liNormEnd);
          const liSpoken = extractInlineText(li).trim();
          pushSegment("list", liStart, liEnd, liSpoken, true);
        }
        continue;
      }
      pushSegment("list", sourceStart, sourceEnd, extractInlineText(node), true);
      continue;
    }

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
    } else if (node.type === "blockquote") {
      kind = "blockquote";
      rawSpoken = extractInlineText(node);
    } else if (node.type === "thematicBreak") {
      kind = "hr";
      rawSpoken = "";
      speakable = false;
    } else {
      kind = "paragraph";
      rawSpoken = extractInlineText(node);
    }

    pushSegment(kind, sourceStart, sourceEnd, rawSpoken, speakable, headingLevel);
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
