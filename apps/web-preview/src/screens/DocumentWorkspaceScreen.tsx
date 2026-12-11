import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  AudioLines,
  BookOpen,
  Check,
  ClipboardPaste,
  Edit3,
  FileText,
  Headphones,
  List,
  LocateFixed,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Trash2,
  Type
} from "lucide-react";
import {
  buildTwentyThousandCharSample,
  type PlaybackSnapshot,
  type ReaderItem,
  type ReadingTheme,
  type SpeechDocument,
  type WorkspaceMode
} from "@local-ai-reader/domain";
import type { SaveDocumentResult, ThemePalette } from "@local-ai-reader/app-host";
import { MarkdownBlock } from "../components/MarkdownBlock";
import { ConflictModal, TocSheet, TypographySheet } from "../components/Modals";

const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];

interface DocumentWorkspaceScreenProps {
  item: ReaderItem;
  initialMode: WorkspaceMode;
  speechDoc: SpeechDocument | null;
  playback: PlaybackSnapshot;
  palette: ThemePalette;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  tapToPlay: "single" | "longpress";
  onBack: () => void;
  onModeChanged: (mode: WorkspaceMode) => void;
  onReadProgressChange: (readSegmentIndex: number, totalSegments: number) => void;
  onSave: (content: string, forceOverwrite?: boolean) => SaveDocumentResult;
  onSaveAsCopy: (content: string) => void;
  onPlayFromSegment: (segmentIndex: number) => void;
  onTogglePlay: () => void;
  onStepSegment: (delta: -1 | 1) => void;
  onCycleSpeed: (speed: number) => void;
  onOpenImmersiveAudio: () => void;
  onChangeTheme: (t: ReadingTheme) => void;
  onChangeTypography: (fontSize: number, lineHeight: number) => void;
  onNotify: (msg: string) => void;
}

export function DocumentWorkspaceScreen({
  item,
  initialMode,
  speechDoc,
  playback,
  palette,
  readingTheme,
  fontSize,
  lineHeight,
  tapToPlay,
  onBack,
  onModeChanged,
  onReadProgressChange,
  onSave,
  onSaveAsCopy,
  onPlayFromSegment,
  onTogglePlay,
  onStepSegment,
  onCycleSpeed,
  onOpenImmersiveAudio,
  onChangeTheme,
  onChangeTypography,
  onNotify
}: DocumentWorkspaceScreenProps) {
  const [mode, setMode] = useState<WorkspaceMode>(initialMode);
  const [tocOpen, setTocOpen] = useState(false);
  const [typoOpen, setTypoOpen] = useState(false);
  const [conflictAt, setConflictAt] = useState<string | null>(null);
  const [pendingModeAfterSave, setPendingModeAfterSave] = useState<WorkspaceMode | null>(null);

  // Uncontrolled textarea ref + debounced charCount for 20,000+ char paste smoothness!
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [dirty, setDirty] = useState(false);
  const [editCharCount, setEditCharCount] = useState(item.markdownContent?.length ?? 0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reading / Voice scroll container & auto-follow management
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const segmentRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticScrollUntil = useRef<number>(0);
  const [autoFollow, setAutoFollow] = useState(true);
  const [showBackToActive, setShowBackToActive] = useState(false);

  // Sync textarea value when item changes or switching into edit mode
  useEffect(() => {
    if (mode === "edit" && textareaRef.current) {
      textareaRef.current.value = item.markdownContent ?? "";
      setEditCharCount((item.markdownContent ?? "").length);
      setDirty(false);
    }
  }, [item.id, mode]);

  const isThisDocActive = playback.activeItemId === item.id && playback.activeItemKind === "markdown";
  const activeSegIdx = isThisDocActive ? playback.currentSegmentIndex : (item.lastSegmentIndex ?? 0);
  const segments = speechDoc?.segments ?? [];

  const scrollToSegment = (segIdx: number, behavior: ScrollBehavior = "smooth") => {
    const el = segmentRefs.current.get(segIdx);
    const container = readerScrollRef.current;
    if (!el || !container) return;
    programmaticScrollUntil.current = Date.now() + 650;
    const targetTop = Math.max(0, el.offsetTop - container.clientHeight * 0.28);
    container.scrollTo({ top: targetTop, behavior });
  };

  // Restore exact saved scroll breakpoint when entering Read or Voice mode
  const restoredForModeRef = useRef<string | null>(null);
  const readScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (mode === "edit" || segments.length === 0) return;
    const key = `${item.id}:${mode}`;
    if (restoredForModeRef.current === key) return;
    restoredForModeRef.current = key;

    const savedIdx =
      mode === "voice"
        ? activeSegIdx
        : (item.lastReadSegmentIndex ?? item.lastSegmentIndex ?? 0);

    if (savedIdx > 0) {
      requestAnimationFrame(() => {
        scrollToSegment(savedIdx, "auto");
      });
    }
  }, [item.id, mode, segments.length]);

  // Auto-follow active segment in Voice mode
  useEffect(() => {
    if (mode === "voice" && isThisDocActive && autoFollow) {
      scrollToSegment(activeSegIdx, "smooth");
    }
  }, [mode, isThisDocActive, activeSegIdx, autoFollow]);

  const handleReaderScroll = () => {
    if (Date.now() < programmaticScrollUntil.current) return;

    // In Read mode, record the top-visible paragraph as independent reading breakpoint
    if (mode === "read" && readerScrollRef.current && segments.length > 0) {
      if (readScrollTimerRef.current) clearTimeout(readScrollTimerRef.current);
      readScrollTimerRef.current = setTimeout(() => {
        const container = readerScrollRef.current;
        if (!container) return;
        const scrollTop = container.scrollTop + 40;
        let topIdx = 0;
        for (const [idx, el] of segmentRefs.current.entries()) {
          if (el.offsetTop <= scrollTop && idx >= topIdx) {
            topIdx = idx;
          }
        }
        onReadProgressChange(topIdx, segments.length);
      }, 220);
      return;
    }

    if (mode !== "voice" || !isThisDocActive) return;
    // User manually scrolled! Pause auto-follow WITHOUT interrupting playback!
    if (autoFollow) {
      setAutoFollow(false);
      setShowBackToActive(true);
    }
  };

  const handleBackToActive = () => {
    setAutoFollow(true);
    setShowBackToActive(false);
    scrollToSegment(activeSegIdx, "smooth");
  };

  const commitSave = (forceOverwrite = false, nextMode?: WorkspaceMode): boolean => {
    const content = textareaRef.current?.value ?? item.markdownContent ?? "";
    const res = onSave(content, forceOverwrite);
    if (!res.ok && res.conflict) {
      setConflictAt(res.conflict.externalModifiedAt);
      if (nextMode) setPendingModeAfterSave(nextMode);
      return false;
    }
    setDirty(false);
    setConflictAt(null);
    if (nextMode) {
      setMode(nextMode);
      onModeChanged(nextMode);
    }
    return true;
  };

  const switchMode = (target: WorkspaceMode) => {
    if (target === mode) return;
    if (mode === "edit" && dirty) {
      const ok = commitSave(false, target);
      if (!ok) return;
      if (target === "voice" && !isThisDocActive) {
        setTimeout(() => onPlayFromSegment(item.lastSegmentIndex ?? 0), 40);
      }
      return;
    }
    setMode(target);
    onModeChanged(target);
    if (target === "voice") {
      setAutoFollow(true);
      setShowBackToActive(false);
      if (!isThisDocActive) {
        onPlayFromSegment(item.lastSegmentIndex ?? 0);
      }
    }
  };

  const handleEditorChange = () => {
    setDirty(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      if (textareaRef.current) {
        setEditCharCount(textareaRef.current.value.length);
      }
    }, 240);
  };

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    el.value = el.value.slice(0, start) + snippet + el.value.slice(end);
    el.focus();
    const nextPos = start + snippet.length;
    el.setSelectionRange(nextPos, nextPos);
    setDirty(true);
    setEditCharCount(el.value.length);
  };

  const handlePasteFromClipboard = async () => {
    const el = textareaRef.current;
    if (!el) return;
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        onNotify("剪贴板为空，也可直接 Cmd/Ctrl+V 粘贴");
        return;
      }
      insertSnippet(text);
      onNotify(`已粘贴 ${text.length.toLocaleString()} 字`);
    } catch {
      el.focus();
      onNotify("请直接使用系统粘贴（Cmd/Ctrl+V）");
    }
  };

  const handleFill20kSample = () => {
    const el = textareaRef.current;
    if (!el) return;
    const sample = buildTwentyThousandCharSample();
    el.value = sample;
    setDirty(true);
    setEditCharCount(sample.length);
    onNotify(`已写入 ${sample.length.toLocaleString()} 字压测长文`);
  };

  const nextSpeed = () => {
    const idx = SPEEDS.indexOf(playback.playbackSpeed);
    return SPEEDS[(idx + 1) % SPEEDS.length] ?? 1.0;
  };

  const modeTabs: { id: WorkspaceMode; label: string; icon: React.ReactNode }[] = useMemo(
    () => [
      { id: "edit", label: "编辑", icon: <Edit3 size={13} /> },
      { id: "read", label: "阅读", icon: <BookOpen size={13} /> },
      { id: "voice", label: "语音", icon: <AudioLines size={13} /> }
    ],
    []
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: palette.surface, position: "relative" }}>
      {/* Top Bar with Unified [ 编辑 | 阅读 | 语音 ] Segmented Control */}
      <div
        style={{
          padding: "10px 12px",
          borderBottom: `1px solid ${palette.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          background: palette.surface,
          flexShrink: 0
        }}
      >
        <button
          aria-label="返回"
          onClick={() => {
            if (mode === "edit" && dirty) {
              const ok = commitSave(false);
              if (!ok) return;
            }
            onBack();
          }}
          style={{
            width: 34,
            height: 34,
            borderRadius: 999,
            color: palette.textPrimary,
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
        >
          <ArrowLeft size={20} />
        </button>

        {/* 3-Mode Switcher */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            background: palette.surfaceMuted,
            borderRadius: 12,
            padding: 3,
            gap: 2
          }}
        >
          {modeTabs.map((t) => {
            const active = mode === t.id;
            return (
              <button
                key={t.id}
                onClick={() => switchMode(t.id)}
                style={{
                  padding: "6px 11px",
                  borderRadius: 9,
                  background: active ? palette.accent : "transparent",
                  color: active ? "#fff" : palette.textSecondary,
                  fontSize: 12.5,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  transition: "background 0.15s ease"
                }}
              >
                {t.icon}
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Right Action */}
        {mode === "edit" ? (
          <button
            onClick={() => commitSave(false)}
            style={{
              height: 32,
              padding: "0 12px",
              borderRadius: 10,
              background: dirty ? palette.accent : palette.surfaceMuted,
              color: dirty ? "#fff" : palette.textMuted,
              fontSize: 12.5,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: 4
            }}
          >
            <Check size={14} /> 保存
          </button>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <button
              aria-label="排版设置"
              onClick={() => setTypoOpen(true)}
              style={{
                width: 32,
                height: 32,
                borderRadius: 999,
                color: palette.textPrimary,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <Type size={18} />
            </button>
            {mode === "voice" && (
              <button
                aria-label="沉浸纯音频模式"
                onClick={onOpenImmersiveAudio}
                title="切换沉浸纯音频视图（不断音）"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  background: palette.accentSoft,
                  color: palette.accent,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center"
                }}
              >
                <Headphones size={16} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* ================= MODE 1: EDIT MODE (20,000+ char paste optimized) ================= */}
      {mode === "edit" && (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0, background: palette.bg }}>
          {/* Quick Paste Banner for Empty or Fast Paste */}
          <div
            style={{
              padding: "8px 12px",
              background: palette.surface,
              borderBottom: `1px solid ${palette.border}`,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8
            }}
          >
            <div style={{ display: "flex", gap: 6 }}>
              <button
                onClick={handlePasteFromClipboard}
                style={{
                  padding: "6px 10px",
                  borderRadius: 9,
                  background: palette.accentSoft,
                  color: palette.accent,
                  fontSize: 12,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: 4
                }}
              >
                <ClipboardPaste size={13} /> 粘贴剪贴板
              </button>
              <button
                onClick={handleFill20kSample}
                style={{
                  padding: "6px 10px",
                  borderRadius: 9,
                  background: palette.surfaceMuted,
                  color: palette.textPrimary,
                  fontSize: 12,
                  fontWeight: 500,
                  display: "flex",
                  alignItems: "center",
                  gap: 4
                }}
              >
                <FileText size={13} /> 填入 22,000 字
              </button>
            </div>
            <div style={{ fontSize: 11.5, color: palette.textMuted, fontVariantNumeric: "tabular-nums" }}>
              {editCharCount.toLocaleString()} 字{dirty ? " · 未保存" : ""}
            </div>
          </div>

          {/* Pure Native Textarea: NO line-number gutter, NO live AST parse, ZERO lag at 20,000+ chars */}
          <textarea
            ref={textareaRef}
            defaultValue={item.markdownContent ?? ""}
            onChange={handleEditorChange}
            spellCheck={false}
            autoCorrect="off"
            placeholder="在这里直接粘贴 2 万字以上的 AI 文稿、文章或 Markdown 内容...\n\n保存后点击顶部「阅读」或「语音」即可立即排版与流式朗读。"
            style={{
              flex: 1,
              width: "100%",
              resize: "none",
              border: "none",
              outline: "none",
              background: palette.surface,
              color: palette.textPrimary,
              padding: "14px 16px",
              fontSize: 14.5,
              lineHeight: 1.7
            }}
          />

          {/* Compact Editor Formatting & Navigation Toolbar */}
          <div
            style={{
              padding: "8px 10px",
              borderTop: `1px solid ${palette.border}`,
              background: palette.surface,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 4
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {[
                { label: "H", snippet: "\n## " },
                { label: "B", snippet: "**重点**" },
                { label: "列表", snippet: "\n- " },
                { label: "引用", snippet: "\n> " },
                { label: "代码", snippet: "\n```\n\n```\n" }
              ].map((btn) => (
                <button
                  key={btn.label}
                  onClick={() => insertSnippet(btn.snippet)}
                  style={{
                    padding: "6px 9px",
                    borderRadius: 8,
                    background: palette.surfaceMuted,
                    color: palette.textPrimary,
                    fontSize: 12,
                    fontWeight: 600
                  }}
                >
                  {btn.label}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <button
                title="回到顶部"
                onClick={() => {
                  if (textareaRef.current) textareaRef.current.scrollTop = 0;
                }}
                style={{ padding: 6, borderRadius: 8, color: palette.textSecondary }}
              >
                <ArrowUp size={15} />
              </button>
              <button
                title="跳到底部"
                onClick={() => {
                  if (textareaRef.current) textareaRef.current.scrollTop = textareaRef.current.scrollHeight;
                }}
                style={{ padding: 6, borderRadius: 8, color: palette.textSecondary }}
              >
                <ArrowDown size={15} />
              </button>
              <button
                title="清空正文"
                onClick={() => {
                  if (!textareaRef.current) return;
                  textareaRef.current.value = "";
                  setDirty(true);
                  setEditCharCount(0);
                }}
                style={{ padding: 6, borderRadius: 8, color: palette.danger }}
              >
                <Trash2 size={15} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODE 2 & MODE 3: READ MODE & VOICE MODE ================= */}
      {(mode === "read" || mode === "voice") && (
        <>
          <div
            ref={readerScrollRef}
            onScroll={handleReaderScroll}
            className="scroll-area"
            style={{
              padding: "16px 16px 28px",
              display: "flex",
              flexDirection: "column",
              gap: 10,
              position: "relative"
            }}
          >
            {/* Performance Badge for 20k+ docs */}
            {speechDoc && speechDoc.charCount >= 10000 && (
              <div
                style={{
                  fontSize: 11.5,
                  color: palette.textMuted,
                  background: palette.surfaceMuted,
                  padding: "6px 10px",
                  borderRadius: 10,
                  display: "flex",
                  justifyContent: "space-between"
                }}
              >
                <span>长文懒分段：{speechDoc.charCount.toLocaleString()} 字 · {segments.length} 段</span>
                <span>解析耗时 {speechDoc.parseDurationMs} ms</span>
              </div>
            )}

            {segments.length === 0 ? (
              <div style={{ padding: "48px 16px", textAlign: "center", color: palette.textMuted, fontSize: 13.5 }}>
                当前文档为空，点击顶部「编辑」粘贴或输入内容
              </div>
            ) : (
              segments.map((seg) => {
                const isHighlighted = mode === "voice" && isThisDocActive && seg.index === activeSegIdx;
                return (
                  <div
                    key={seg.id}
                    ref={(el) => {
                      if (el) segmentRefs.current.set(seg.index, el);
                      else segmentRefs.current.delete(seg.index);
                    }}
                    onClick={() => {
                      if (!seg.speakable) return;
                      if (tapToPlay === "single") {
                        if (mode !== "voice") {
                          setMode("voice");
                          onModeChanged("voice");
                        }
                        setAutoFollow(true);
                        setShowBackToActive(false);
                        onPlayFromSegment(seg.index);
                      }
                    }}
                    onDoubleClick={() => {
                      if (!seg.speakable || tapToPlay === "single") return;
                      if (mode !== "voice") {
                        setMode("voice");
                        onModeChanged("voice");
                      }
                      setAutoFollow(true);
                      setShowBackToActive(false);
                      onPlayFromSegment(seg.index);
                    }}
                    style={{
                      padding: isHighlighted ? "10px 12px" : "4px 6px",
                      borderRadius: 12,
                      background: isHighlighted ? palette.accentHighlightBg : "transparent",
                      borderLeft: isHighlighted
                        ? `3px solid ${palette.accentHighlightBorder}`
                        : "3px solid transparent",
                      transition: "background 0.2s ease, padding 0.15s ease",
                      cursor: seg.speakable ? "pointer" : "default"
                    }}
                  >
                    <MarkdownBlock
                      segment={seg}
                      palette={palette}
                      fontSize={fontSize}
                      lineHeight={lineHeight}
                    />
                  </div>
                );
              })
            )}
          </div>

          {/* Floating "Back to Active Paragraph" Pill when user manually scrolls in Voice Mode */}
          {mode === "voice" && isThisDocActive && showBackToActive && (
            <button
              onClick={handleBackToActive}
              style={{
                position: "absolute",
                right: 16,
                bottom: 132,
                padding: "8px 13px",
                borderRadius: 999,
                background: palette.accent,
                color: "#fff",
                fontSize: 12.5,
                fontWeight: 600,
                display: "flex",
                alignItems: "center",
                gap: 6,
                boxShadow: "0 8px 22px rgba(47, 84, 72, 0.34)",
                zIndex: 20
              }}
            >
              <LocateFixed size={14} /> 回到当前朗读（第 {activeSegIdx + 1} 段）
            </button>
          )}

          {/* READ MODE Bottom Lightweight Bar */}
          {mode === "read" && (
            <div
              style={{
                padding: "10px 16px 14px",
                borderTop: `1px solid ${palette.border}`,
                background: palette.surface,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10
              }}
            >
              <button
                onClick={() => setTocOpen(true)}
                style={{
                  padding: "9px 13px",
                  borderRadius: 12,
                  background: palette.surfaceMuted,
                  color: palette.textPrimary,
                  fontSize: 13,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  gap: 6
                }}
              >
                <List size={15} /> 目录（{speechDoc?.headings.length ?? 0}）
              </button>
              <button
                onClick={() => {
                  setMode("voice");
                  onModeChanged("voice");
                  setAutoFollow(true);
                  setShowBackToActive(false);
                  onPlayFromSegment(item.lastSegmentIndex ?? 0);
                }}
                style={{
                  flex: 1,
                  padding: "10px 16px",
                  borderRadius: 12,
                  background: palette.accent,
                  color: "#fff",
                  fontSize: 13.5,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6
                }}
              >
                <Play size={15} /> 从当前段语音朗读
              </button>
            </div>
          )}

          {/* VOICE MODE Bottom Clean Segment Dock (NO fake 12:35/28:40, NO 72% full-article bar!) */}
          {mode === "voice" && (
            <div
              style={{
                padding: "10px 16px 14px",
                borderTop: `1px solid ${palette.border}`,
                background: palette.surface,
                display: "flex",
                flexDirection: "column",
                gap: 10
              }}
            >
              {/* Segment Position & Subtle Buffering Status ONLY */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                <span style={{ color: palette.textSecondary, fontWeight: 600 }}>
                  第 {activeSegIdx + 1} / {Math.max(1, segments.length)} 段
                </span>
                <span style={{ color: playback.isBuffering ? palette.accent : palette.textMuted, display: "flex", alignItems: "center", gap: 5 }}>
                  {playback.isBuffering ? (
                    <>
                      <span
                        className="pulse-dot"
                        style={{ width: 7, height: 7, borderRadius: 99, background: palette.accent, display: "inline-block" }}
                      />
                      缓冲当前段...
                    </>
                  ) : (
                    <span>点击任意段落跳转</span>
                  )}
                </span>
              </div>

              {/* Segment Index Scrubber */}
              <input
                type="range"
                min={0}
                max={Math.max(0, segments.length - 1)}
                value={Math.min(activeSegIdx, Math.max(0, segments.length - 1))}
                onChange={(e) => {
                  const target = Number(e.target.value);
                  setAutoFollow(true);
                  setShowBackToActive(false);
                  onPlayFromSegment(target);
                }}
                className="clean-range"
                style={{ background: palette.surfaceMuted }}
              />

              {/* 5-Button Segment Controls */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <button
                  onClick={() => setTocOpen(true)}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 2,
                    color: palette.textSecondary,
                    width: 48
                  }}
                >
                  <List size={18} />
                  <span style={{ fontSize: 10.5 }}>目录</span>
                </button>

                <button
                  onClick={() => {
                    setAutoFollow(true);
                    setShowBackToActive(false);
                    onStepSegment(-1);
                  }}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 2,
                    color: palette.textPrimary,
                    width: 50
                  }}
                >
                  <SkipBack size={19} />
                  <span style={{ fontSize: 10.5 }}>上一段</span>
                </button>

                <button
                  onClick={() => {
                    if (!isThisDocActive) {
                      onPlayFromSegment(activeSegIdx);
                    } else {
                      onTogglePlay();
                    }
                  }}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 999,
                    background: palette.accent,
                    color: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxShadow: "0 6px 16px rgba(62, 107, 93, 0.3)"
                  }}
                >
                  {isThisDocActive && playback.isPlaying ? (
                    <Pause size={21} />
                  ) : (
                    <Play size={21} style={{ marginLeft: 2 }} />
                  )}
                </button>

                <button
                  onClick={() => {
                    setAutoFollow(true);
                    setShowBackToActive(false);
                    onStepSegment(1);
                  }}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 2,
                    color: palette.textPrimary,
                    width: 50
                  }}
                >
                  <SkipForward size={19} />
                  <span style={{ fontSize: 10.5 }}>下一段</span>
                </button>

                <button
                  onClick={() => onCycleSpeed(nextSpeed())}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 2,
                    color: palette.textPrimary,
                    width: 48
                  }}
                >
                  <span style={{ fontSize: 13.5, fontWeight: 700, lineHeight: "18px" }}>
                    {playback.playbackSpeed}x
                  </span>
                  <span style={{ fontSize: 10.5, color: palette.textSecondary }}>倍速</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modals M01, M02, M03 */}
      <TocSheet
        open={tocOpen}
        headings={speechDoc?.headings ?? []}
        activeSegmentIndex={activeSegIdx}
        palette={palette}
        onSelect={(segIdx) => {
          setAutoFollow(false);
          scrollToSegment(segIdx, "smooth");
          if (mode === "voice") {
            setAutoFollow(true);
            setShowBackToActive(false);
            onPlayFromSegment(segIdx);
          }
        }}
        onClose={() => setTocOpen(false)}
      />

      <TypographySheet
        open={typoOpen}
        theme={readingTheme}
        fontSize={fontSize}
        lineHeight={lineHeight}
        palette={palette}
        onChangeTheme={onChangeTheme}
        onChangeTypography={onChangeTypography}
        onClose={() => setTypoOpen(false)}
      />

      <ConflictModal
        open={conflictAt !== null}
        externalModifiedAt={conflictAt ?? ""}
        palette={palette}
        onOverwrite={() => {
          const next = pendingModeAfterSave ?? undefined;
          setPendingModeAfterSave(null);
          commitSave(true, next);
        }}
        onSaveCopy={() => {
          const content = textareaRef.current?.value ?? "";
          setConflictAt(null);
          setPendingModeAfterSave(null);
          setDirty(false);
          onSaveAsCopy(content);
        }}
        onCancel={() => {
          setConflictAt(null);
          setPendingModeAfterSave(null);
        }}
      />
    </div>
  );
}
