import { describe, expect, it } from "vitest";
import {
  buildTwentyThousandCharSample,
  DEFAULT_SANITIZATION_POLICY,
  extractTitleFromMarkdown,
  normalizePastedMarkdown,
  parseMarkdownToSpeechDocument
} from "./index";

describe("parseMarkdownToSpeechDocument", () => {
  it("strips YAML frontmatter while keeping exact UTF-16 source offsets", () => {
    const raw = `---\ntitle: Test\n---\n\n# 标题一\n\n第一段包含 Skills/Tools 和流程 → 输出。`;
    const doc = parseMarkdownToSpeechDocument("doc-1", raw);

    expect(doc.headings).toHaveLength(1);
    expect(doc.headings[0]?.text).toBe("标题一");

    const headingSeg = doc.segments[0]!;
    expect(raw.slice(headingSeg.sourceStart, headingSeg.sourceEnd)).toBe("# 标题一");

    const bodySeg = doc.segments[1]!;
    expect(raw.slice(bodySeg.sourceStart, bodySeg.sourceEnd)).toBe(
      "第一段包含 Skills/Tools 和流程 → 输出。"
    );
    // Fixes Xiaomi 15 real OOV bug: Skills/Tools must be split with space
    expect(bodySeg.spokenText).toContain("Skills Tools");
    expect(bodySeg.spokenText).toContain("到");
  });

  it("converts GFM tables to natural language and respects code placeholder policy", () => {
    const raw = `| 模块 | 职责 |\n| --- | --- |\n| Planner | 任务拆解 |\n\n\`\`\`ts\nconst a = 1;\n\`\`\``;
    const doc = parseMarkdownToSpeechDocument("doc-2", raw, DEFAULT_SANITIZATION_POLICY);

    expect(doc.segments[0]?.kind).toBe("table");
    expect(doc.segments[0]?.spokenText).toContain("模块为Planner");
    expect(doc.segments[0]?.spokenText).toContain("职责为任务拆解");

    expect(doc.segments[1]?.kind).toBe("code");
    expect(doc.segments[1]?.spokenText).toBe("此处略过一段代码。");
  });

  it("parses a 20,000+ character document rapidly and extracts titles reliably", () => {
    const longMd = buildTwentyThousandCharSample();
    expect(longMd.length).toBeGreaterThan(20_000);
    expect(extractTitleFromMarkdown(longMd)).toContain("端侧 AI 与本地知识库工程实战");

    const doc = parseMarkdownToSpeechDocument("doc-20k", longMd);
    expect(doc.segments.length).toBeGreaterThan(100);
    expect(doc.headings.length).toBeGreaterThan(50);
    expect(doc.parseDurationMs).toBeLessThan(500);
  });

  it("normalizes technical acronyms, letter-digit compounds, units, versions, and camelCase", () => {
    const raw =
      "使用 SAF 与 API 读写本地目录，Kokoro FP32 6线程 1.25x 原生倍速，24kHz，延迟 150ms，16KB 对齐，版本 v2.0.3，MediaSessionService 与 SQLite WAL。";
    const doc = parseMarkdownToSpeechDocument("doc-tn", raw);
    const spoken = doc.segments[0]?.spokenText ?? "";

    expect(spoken).toContain("SAF");
    expect(spoken).toContain("API");
    expect(spoken).toContain("FP 32");
    expect(spoken).toContain("1.25 倍");
    expect(spoken).toContain("24 千赫兹");
    expect(spoken).toContain("150 毫秒");
    expect(spoken).toContain("16 KB");
    expect(spoken).toContain("v 2 点 0 点 3");
    expect(spoken).toContain("Media Session Service");
    expect(spoken).toContain("SQLite");
  });

  it("handles messy local paths, filenames, and mixed-case acronyms like Fp32", () => {
    const raw =
      "路径 /Users/demo/repo/local-ai-reader/apps/mobile/src/App.tsx，包名 app.logo.localaimdreader，模型 Fp32，草稿 my_note_01/test-v2_final.md。";
    const doc = parseMarkdownToSpeechDocument("doc-messy", raw);
    const spoken = doc.segments[0]?.spokenText ?? "";

    expect(spoken).toContain("App tsx");
    expect(spoken).toContain("app logo localaimdreader");
    expect(spoken).toContain("Fp 32");
    expect(spoken).toContain("my note 01 test v 2 final md");
  });

  it("recovers single-newline paragraphs, tables without blank lines, and list exits with exact offsets", () => {
    const raw = [
      "第一段内容结束。",
      "第二段直接单换行开头：",
      " * 列表项一",
      "   * 子项一",
      "二、紧跟列表的标题行",
      "| 列A | 列B |",
      "|---|---|",
      "| 值1 | 值2 |",
      "紧跟表格的正文。",
      "> 引用流程图 ──(提取)──▶ 输出",
      "紧跟引用的总结段。"
    ].join("\n");

    const doc = parseMarkdownToSpeechDocument("doc-loose", raw);
    // Verify every segment slices back to the exact original UTF-16 range
    for (const seg of doc.segments) {
      expect(raw.slice(seg.sourceStart, seg.sourceEnd)).toBe(seg.rawMarkdown);
    }

    const kinds = doc.segments.map((s) => s.kind);
    expect(kinds).toEqual([
      "paragraph",
      "paragraph",
      "list",
      "paragraph",
      "table",
      "paragraph",
      "blockquote",
      "paragraph"
    ]);
    expect(doc.segments[2]?.spokenText).toContain("列表项一。 子项一");
    expect(doc.segments[4]?.spokenText).toContain("列A为值1");
    expect(doc.segments[6]?.spokenText).toContain("到 输出");

    const normalized = normalizePastedMarkdown(raw);
    expect(normalized).toContain("第一段内容结束。\n\n第二段直接单换行开头：");
    expect(normalized).toContain("二、紧跟列表的标题行\n\n| 列A | 列B |");
  });
});
