import React from "react";
import type { SpeechSegment } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";

function renderInline(text: string): React.ReactNode[] {
  // Lightweight inline parser for **bold**, `code`, [label](url), [[target|alias]]
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|\[\[[^\]]+\]\])/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**") && tok.endsWith("**")) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith("`") && tok.endsWith("`")) {
      return (
        <code key={i} className="md-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    const linkMatch = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (linkMatch) {
      return (
        <span key={i} style={{ textDecoration: "underline", textUnderlineOffset: 3 }}>
          {linkMatch[1]}
        </span>
      );
    }
    const wikiMatch = tok.match(/^\[\[(?:[^|\]]+\|)?([^\]]+)\]\]$/);
    if (wikiMatch) {
      return (
        <span key={i} style={{ fontWeight: 600 }}>
          {wikiMatch[1]}
        </span>
      );
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

interface MarkdownBlockProps {
  segment: SpeechSegment;
  palette: ThemePalette;
  fontSize: number;
  lineHeight: number;
}

export const MarkdownBlock = React.memo(function MarkdownBlock({
  segment,
  palette,
  fontSize,
  lineHeight
}: MarkdownBlockProps) {
  const raw = segment.rawMarkdown.trim();

  if (segment.kind === "heading") {
    const level = segment.headingLevel ?? 2;
    const text = raw.replace(/^#{1,6}\s+/, "");
    const sizeMap: Record<number, number> = {
      1: fontSize + 6,
      2: fontSize + 3,
      3: fontSize + 1,
      4: fontSize
    };
    return (
      <div
        style={{
          fontSize: sizeMap[level] ?? fontSize,
          fontWeight: 700,
          lineHeight: 1.38,
          color: palette.textPrimary,
          letterSpacing: "-0.01em"
        }}
      >
        {renderInline(text)}
      </div>
    );
  }

  if (segment.kind === "code") {
    const cleanCode = raw.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "");
    return (
      <pre
        className="md-code-block"
        style={{
          background: palette.surfaceMuted,
          color: palette.textPrimary,
          border: `1px solid ${palette.border}`
        }}
      >
        {cleanCode}
      </pre>
    );
  }

  if (segment.kind === "table") {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parseRow = (line: string) =>
      line
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim());
    const headers = lines[0] ? parseRow(lines[0]) : [];
    const bodyRows = lines.slice(2).map(parseRow);
    return (
      <div style={{ overflowX: "auto" }}>
        <table className="md-table" style={{ color: palette.textPrimary }}>
          <thead>
            <tr>
              {headers.map((h, i) => (
                <th key={i}>{renderInline(h)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td key={ci}>{renderInline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (segment.kind === "list") {
    const items = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return (
      <ul
        style={{
          margin: 0,
          paddingLeft: 18,
          fontSize,
          lineHeight,
          color: palette.textPrimary,
          display: "flex",
          flexDirection: "column",
          gap: 5
        }}
      >
        {items.map((line, i) => (
          <li key={i}>{renderInline(line.replace(/^([-*+]|\d+\.)\s+/, ""))}</li>
        ))}
      </ul>
    );
  }

  if (segment.kind === "blockquote") {
    const text = raw.replace(/^>\s?/gm, "");
    return (
      <div
        style={{
          borderLeft: `3px solid ${palette.accent}`,
          paddingLeft: 12,
          color: palette.textSecondary,
          fontSize: fontSize - 0.5,
          lineHeight,
          fontStyle: "normal"
        }}
      >
        {renderInline(text)}
      </div>
    );
  }

  if (segment.kind === "hr") {
    return <hr style={{ border: "none", borderTop: `1px solid ${palette.border}`, margin: "8px 0" }} />;
  }

  return (
    <div style={{ fontSize, lineHeight, color: palette.textPrimary, wordBreak: "break-word" }}>
      {renderInline(raw)}
    </div>
  );
});
