import React, { useRef, useState } from "react";
import { AlertTriangle, ClipboardPaste, FileText, X } from "lucide-react";
import {
  buildTwentyThousandCharSample,
  type HeadingItem,
  type ReadingTheme
} from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";

/* --- M01: 目录大纲弹窗 (TOC Sheet) --- */
interface TocSheetProps {
  open: boolean;
  headings: HeadingItem[];
  activeSegmentIndex: number;
  palette: ThemePalette;
  onSelect: (segmentIndex: number) => void;
  onClose: () => void;
}

export function TocSheet({
  open,
  headings,
  activeSegmentIndex,
  palette,
  onSelect,
  onClose
}: TocSheetProps) {
  if (!open) return null;

  let currentHeadingIdx = -1;
  for (let i = 0; i < headings.length; i++) {
    if ((headings[i]?.segmentIndex ?? 0) <= activeSegmentIndex) {
      currentHeadingIdx = i;
    }
  }

  return (
    <div
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(15, 22, 19, 0.42)",
        zIndex: 60,
        display: "flex",
        alignItems: "flex-end"
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxHeight: "68%",
          background: palette.surface,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden"
        }}
      >
        <div
          style={{
            padding: "14px 18px",
            borderBottom: `1px solid ${palette.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between"
          }}
        >
          <span style={{ fontSize: 15, fontWeight: 700, color: palette.textPrimary }}>
            目录大纲（{headings.length}）
          </span>
          <button onClick={onClose} style={{ color: palette.textMuted, padding: 4 }}>
            <X size={18} />
          </button>
        </div>
        <div className="scroll-area" style={{ padding: "8px 12px 20px" }}>
          {headings.length === 0 ? (
            <div style={{ padding: 24, textAlign: "center", color: palette.textMuted, fontSize: 13 }}>
              当前文档未检测到 Markdown 标题
            </div>
          ) : (
            headings.map((h, i) => {
              const isCurrent = i === currentHeadingIdx;
              return (
                <button
                  key={h.id}
                  onClick={() => {
                    onSelect(h.segmentIndex);
                    onClose();
                  }}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    padding: "10px 12px",
                    paddingLeft: 12 + Math.min(3, h.level - 1) * 14,
                    borderRadius: 10,
                    background: isCurrent ? palette.accentSoft : "transparent",
                    color: isCurrent ? palette.accent : palette.textPrimary,
                    fontSize: h.level <= 2 ? 14 : 13,
                    fontWeight: isCurrent || h.level === 1 ? 600 : 400,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {h.text}
                  </span>
                  <span style={{ fontSize: 11, color: palette.textMuted, flexShrink: 0 }}>
                    #{h.segmentIndex + 1}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/* --- M02: 阅读排版弹窗 (Typography Sheet) --- */
interface TypographySheetProps {
  open: boolean;
  theme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  palette: ThemePalette;
  onChangeTheme: (t: ReadingTheme) => void;
  onChangeTypography: (fontSize: number, lineHeight: number) => void;
  onClose: () => void;
}

export function TypographySheet({
  open,
  theme,
  fontSize,
  lineHeight,
  palette,
  onChangeTheme,
  onChangeTypography,
  onClose
}: TypographySheetProps) {
  if (!open) return null;

  const themes: { id: ReadingTheme; label: string; swatch: string }[] = [
    { id: "light", label: "浅白", swatch: "#F6F7F5" },
    { id: "paper", label: "护眼纸感", swatch: "#F5F1E8" },
    { id: "dark", label: "深色夜读", swatch: "#181E1B" }
  ];

  return (
    <div
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(15, 22, 19, 0.36)",
        zIndex: 60,
        display: "flex",
        alignItems: "flex-end"
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          background: palette.surface,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          padding: "16px 18px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 16
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 15, fontWeight: 700, color: palette.textPrimary }}>阅读排版</span>
          <button onClick={onClose} style={{ color: palette.textMuted, padding: 4 }}>
            <X size={18} />
          </button>
        </div>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: palette.textSecondary, marginBottom: 6 }}>
            <span>字号</span>
            <span>{fontSize} px</span>
          </div>
          <input
            type="range"
            min={14}
            max={22}
            step={1}
            value={fontSize}
            onChange={(e) => onChangeTypography(Number(e.target.value), lineHeight)}
            className="clean-range"
            style={{ background: palette.surfaceMuted }}
          />
        </div>

        <div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: palette.textSecondary, marginBottom: 6 }}>
            <span>行距</span>
            <span>{lineHeight.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={1.45}
            max={2.1}
            step={0.05}
            value={lineHeight}
            onChange={(e) => onChangeTypography(fontSize, Number(e.target.value))}
            className="clean-range"
            style={{ background: palette.surfaceMuted }}
          />
        </div>

        <div>
          <div style={{ fontSize: 12.5, color: palette.textSecondary, marginBottom: 8 }}>主题风格</div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
            {themes.map((t) => {
              const active = t.id === theme;
              return (
                <button
                  key={t.id}
                  onClick={() => onChangeTheme(t.id)}
                  style={{
                    padding: "10px 8px",
                    borderRadius: 12,
                    border: `1.5px solid ${active ? palette.accent : palette.border}`,
                    background: active ? palette.accentSoft : palette.surfaceMuted,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    fontSize: 12.5,
                    fontWeight: active ? 600 : 500,
                    color: palette.textPrimary
                  }}
                >
                  <span
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 99,
                      background: t.swatch,
                      border: "1px solid rgba(0,0,0,0.18)"
                    }}
                  />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* --- M03: 外部修改冲突弹窗 (Conflict Modal) --- */
interface ConflictModalProps {
  open: boolean;
  externalModifiedAt: string;
  palette: ThemePalette;
  onOverwrite: () => void;
  onSaveCopy: () => void;
  onCancel: () => void;
}

export function ConflictModal({
  open,
  externalModifiedAt,
  palette,
  onOverwrite,
  onSaveCopy,
  onCancel
}: ConflictModalProps) {
  if (!open) return null;

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(15, 22, 19, 0.5)",
        zIndex: 70,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20
      }}
    >
      <div
        style={{
          width: "100%",
          background: palette.surface,
          borderRadius: 20,
          padding: 20,
          boxShadow: "0 16px 40px rgba(0,0,0,0.2)"
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, color: palette.warning, marginBottom: 10 }}>
          <AlertTriangle size={20} />
          <span style={{ fontSize: 16, fontWeight: 700, color: palette.textPrimary }}>检测到文件被外部修改</span>
        </div>
        <p style={{ margin: "0 0 16px", fontSize: 13.5, lineHeight: 1.6, color: palette.textSecondary }}>
          该文件在 <strong>{externalModifiedAt}</strong> 被外部工具（如 Syncthing / Git）更新。为避免覆盖他人或另一设备的改动，请选择保存方式：
        </p>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button
            onClick={onSaveCopy}
            style={{
              padding: "11px 14px",
              borderRadius: 12,
              background: palette.accent,
              color: "#fff",
              fontSize: 13.5,
              fontWeight: 600
            }}
          >
            另存为新副本（推荐，保留双方内容）
          </button>
          <button
            onClick={onOverwrite}
            style={{
              padding: "11px 14px",
              borderRadius: 12,
              background: palette.dangerSoft,
              color: palette.danger,
              fontSize: 13.5,
              fontWeight: 600
            }}
          >
            覆盖本地原文件
          </button>
          <button
            onClick={onCancel}
            style={{
              padding: "10px 14px",
              borderRadius: 12,
              background: palette.surfaceMuted,
              color: palette.textSecondary,
              fontSize: 13.5
            }}
          >
            取消保存，返回继续编辑
          </button>
        </div>
      </div>
    </div>
  );
}

/* --- 快速粘贴新建弹窗（支持 2 万字+ 一键建文） --- */
interface QuickPasteModalProps {
  open: boolean;
  palette: ThemePalette;
  onCreate: (text: string, openMode: "edit" | "read" | "voice") => void;
  onClose: () => void;
}

export function QuickPasteModal({ open, palette, onCreate, onClose }: QuickPasteModalProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [charCount, setCharCount] = useState(0);

  if (!open) return null;

  const handleReadClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (textareaRef.current) {
        textareaRef.current.value = clip;
        setCharCount(clip.length);
      }
    } catch {
      textareaRef.current?.focus();
    }
  };

  const handleFill20k = () => {
    const sample = buildTwentyThousandCharSample();
    if (textareaRef.current) {
      textareaRef.current.value = sample;
      setCharCount(sample.length);
    }
  };

  const submit = (mode: "edit" | "read" | "voice") => {
    const val = textareaRef.current?.value ?? "";
    if (!val.trim()) return;
    onCreate(val, mode);
    setCharCount(0);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        background: "rgba(15, 22, 19, 0.48)",
        zIndex: 65,
        display: "flex",
        alignItems: "flex-end"
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          height: "78%",
          background: palette.surface,
          borderTopLeftRadius: 22,
          borderTopRightRadius: 22,
          padding: "16px 16px 18px",
          display: "flex",
          flexDirection: "column",
          gap: 10
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ClipboardPaste size={18} color={palette.accent} />
            <span style={{ fontSize: 15, fontWeight: 700, color: palette.textPrimary }}>粘贴新建文档（支持 2 万字+）</span>
          </div>
          <button onClick={onClose} style={{ color: palette.textMuted, padding: 4 }}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={handleReadClipboard}
            style={{
              flex: 1,
              padding: "8px 10px",
              borderRadius: 10,
              background: palette.accentSoft,
              color: palette.accent,
              fontSize: 12.5,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6
            }}
          >
            <ClipboardPaste size={14} /> 读取系统剪贴板
          </button>
          <button
            onClick={handleFill20k}
            style={{
              flex: 1,
              padding: "8px 10px",
              borderRadius: 10,
              background: palette.surfaceMuted,
              color: palette.textPrimary,
              fontSize: 12.5,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6
            }}
          >
            <FileText size={14} /> 填入 22,000 字压测
          </button>
        </div>

        <textarea
          ref={textareaRef}
          placeholder="直接粘贴 AI 生成的长文、技术文档或书籍章节（纯原生输入承载，不卡顿）..."
          onChange={(e) => setCharCount(e.target.value.length)}
          style={{
            flex: 1,
            width: "100%",
            resize: "none",
            borderRadius: 14,
            border: `1px solid ${palette.border}`,
            background: palette.bg,
            padding: 12,
            fontSize: 14,
            lineHeight: 1.6,
            outline: "none"
          }}
        />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12, color: palette.textMuted }}>
          <span>当前已粘贴：{charCount.toLocaleString()} 字</span>
          <span>自动提取首行作为文件名</span>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.2fr", gap: 8 }}>
          <button
            disabled={charCount === 0}
            onClick={() => submit("edit")}
            style={{
              padding: "11px 8px",
              borderRadius: 12,
              background: palette.surfaceMuted,
              color: palette.textPrimary,
              fontSize: 13,
              fontWeight: 600
            }}
          >
            去编辑
          </button>
          <button
            disabled={charCount === 0}
            onClick={() => submit("read")}
            style={{
              padding: "11px 8px",
              borderRadius: 12,
              background: palette.accentSoft,
              color: palette.accent,
              fontSize: 13,
              fontWeight: 600
            }}
          >
            去阅读
          </button>
          <button
            disabled={charCount === 0}
            onClick={() => submit("voice")}
            style={{
              padding: "11px 8px",
              borderRadius: 12,
              background: palette.accent,
              color: "#fff",
              fontSize: 13,
              fontWeight: 600
            }}
          >
            立即语音朗读
          </button>
        </div>
      </div>
    </div>
  );
}
