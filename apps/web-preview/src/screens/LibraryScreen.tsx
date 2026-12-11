import React, { useMemo, useState } from "react";
import {
  AudioLines,
  ChevronRight,
  ClipboardPaste,
  FilePlus2,
  FolderPlus,
  Headphones,
  Play,
  Search,
  Trash2,
  X
} from "lucide-react";
import type { ReaderItem, WorkspaceMode } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { formatBytes, formatDurationMs } from "../utils/speech-driver";

interface LibraryScreenProps {
  items: ReaderItem[];
  palette: ThemePalette;
  onOpenDocument: (itemId: string, mode?: WorkspaceMode) => void;
  onOpenAudio: (itemId: string) => void;
  onOpenQuickPaste: () => void;
  onCreateBlankDoc: () => void;
  onImportAudio: () => void;
  onDeleteItem: (itemId: string) => void;
}

export function LibraryScreen({
  items,
  palette,
  onOpenDocument,
  onOpenAudio,
  onOpenQuickPaste,
  onCreateBlankDoc,
  onImportAudio,
  onDeleteItem
}: LibraryScreenProps) {
  const [filter, setFilter] = useState<"all" | "markdown" | "audio">("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuItemId, setMenuItemId] = useState<string | null>(null);

  const sortedItems = useMemo(() => {
    return [...items]
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
      .filter((item) => {
        if (filter !== "all" && item.kind !== filter) return false;
        if (query.trim()) {
          const q = query.trim().toLowerCase();
          return (
            item.title.toLowerCase().includes(q) ||
            item.fileName.toLowerCase().includes(q) ||
            item.folderPath.toLowerCase().includes(q)
          );
        }
        return true;
      });
  }, [items, filter, query]);

  const recentItem = sortedItems[0] ?? items[0] ?? null;

  const openItem = (item: ReaderItem) => {
    if (item.kind === "audio") {
      onOpenAudio(item.id);
    } else {
      onOpenDocument(item.id, item.lastMode ?? "read");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: palette.bg }}>
      {/* Top Bar */}
      <div
        style={{
          padding: "14px 16px 10px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10
        }}
      >
        <div style={{ fontSize: 22, fontWeight: 700, color: palette.textPrimary, letterSpacing: "-0.02em" }}>
          资料库
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            onClick={onOpenQuickPaste}
            title="粘贴新建（支持 2 万字+）"
            style={{
              height: 34,
              padding: "0 11px",
              borderRadius: 999,
              background: palette.accent,
              color: "#fff",
              fontSize: 12.5,
              fontWeight: 600,
              display: "flex",
              alignItems: "center",
              gap: 5
            }}
          >
            <ClipboardPaste size={14} /> 粘贴新建
          </button>
          <button
            aria-label="搜索"
            onClick={() => {
              setSearchOpen((v) => !v);
              setQuery("");
            }}
            style={{
              width: 34,
              height: 34,
              borderRadius: 999,
              background: searchOpen ? palette.accentSoft : palette.surface,
              border: `1px solid ${palette.border}`,
              color: searchOpen ? palette.accent : palette.textSecondary,
              display: "flex",
              alignItems: "center",
              justifyContent: "center"
            }}
          >
            {searchOpen ? <X size={16} /> : <Search size={16} />}
          </button>
        </div>
      </div>

      {searchOpen && (
        <div style={{ padding: "0 16px 10px" }}>
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="按标题或目录筛选..."
            style={{
              width: "100%",
              padding: "9px 12px",
              borderRadius: 12,
              border: `1px solid ${palette.border}`,
              background: palette.surface,
              fontSize: 13.5,
              outline: "none"
            }}
          />
        </div>
      )}

      <div className="scroll-area" style={{ padding: "2px 16px 16px", display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Continue Card OR Empty Onboarding */}
        {recentItem ? (
          <div
            onClick={() => openItem(recentItem)}
            style={{
              background: palette.surfaceMuted,
              border: `1px solid ${palette.border}`,
              borderRadius: 18,
              padding: "13px 14px",
              display: "flex",
              alignItems: "center",
              gap: 12,
              cursor: "pointer"
            }}
          >
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 999,
                background: palette.accent,
                color: "#fff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0
              }}
            >
              <Play size={18} style={{ marginLeft: 2 }} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: palette.accent }}>
                {recentItem.kind === "audio" ? "继续收听 · 外部音频" : "继续听读"}
              </div>
              <div
                style={{
                  fontSize: 14.5,
                  fontWeight: 700,
                  color: palette.textPrimary,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  marginTop: 2
                }}
              >
                {recentItem.title}
              </div>
            </div>
            <div style={{ textAlign: "right", flexShrink: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: palette.textSecondary }}>
                {recentItem.kind === "audio"
                  ? `${formatDurationMs(recentItem.lastAudioPositionMs ?? 0)} / ${formatDurationMs(recentItem.durationMs ?? 0)}`
                  : recentItem.totalSegments
                    ? `第 ${(recentItem.lastSegmentIndex ?? 0) + 1} / ${recentItem.totalSegments} 段`
                    : `${(recentItem.charCount ?? 0).toLocaleString()} 字`}
              </div>
              <ChevronRight size={15} color={palette.textMuted} style={{ marginLeft: "auto", marginTop: 2 }} />
            </div>
          </div>
        ) : (
          <div
            style={{
              background: palette.surface,
              border: `1px dashed ${palette.border}`,
              borderRadius: 18,
              padding: 18,
              textAlign: "center",
              display: "flex",
              flexDirection: "column",
              gap: 10
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 700, color: palette.textPrimary }}>开始你的本地知识听读</div>
            <div style={{ fontSize: 12.5, color: palette.textSecondary }}>
              粘贴 2 万字长文即可编辑、阅读或流式朗读，也可直接导入本地音频。
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center" }}>
              <button
                onClick={onOpenQuickPaste}
                style={{
                  padding: "9px 14px",
                  borderRadius: 12,
                  background: palette.accent,
                  color: "#fff",
                  fontSize: 13,
                  fontWeight: 600
                }}
              >
                粘贴长文开始
              </button>
              <button
                onClick={onImportAudio}
                style={{
                  padding: "9px 14px",
                  borderRadius: 12,
                  background: palette.surfaceMuted,
                  color: palette.textPrimary,
                  fontSize: 13,
                  fontWeight: 600
                }}
              >
                导入音频
              </button>
            </div>
          </div>
        )}

        {/* Quick Create Strip */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button
            onClick={onCreateBlankDoc}
            style={{
              padding: "9px 12px",
              borderRadius: 12,
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              display: "flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12.5,
              fontWeight: 600,
              color: palette.textPrimary
            }}
          >
            <FilePlus2 size={15} color={palette.accent} /> 空白新建编辑
          </button>
          <button
            onClick={onImportAudio}
            style={{
              padding: "9px 12px",
              borderRadius: 12,
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              display: "flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12.5,
              fontWeight: 600,
              color: palette.textPrimary
            }}
          >
            <Headphones size={15} color={palette.accent} /> 导入外部音频
          </button>
        </div>

        {/* Filter Chips */}
        <div style={{ display: "flex", gap: 8 }}>
          {(
            [
              { id: "all", label: "全部" },
              { id: "markdown", label: "文档" },
              { id: "audio", label: "音频" }
            ] as const
          ).map((chip) => {
            const active = filter === chip.id;
            return (
              <button
                key={chip.id}
                onClick={() => setFilter(chip.id)}
                style={{
                  padding: "6px 14px",
                  borderRadius: 999,
                  fontSize: 12.5,
                  fontWeight: active ? 600 : 500,
                  background: active ? palette.accent : palette.surface,
                  color: active ? "#fff" : palette.textSecondary,
                  border: `1px solid ${active ? palette.accent : palette.border}`
                }}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Asset List */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {sortedItems.map((item) => {
            const isAudio = item.kind === "audio";
            const showActions = menuItemId === item.id;
            return (
              <div
                key={item.id}
                style={{
                  background: palette.surface,
                  border: `1px solid ${palette.border}`,
                  borderRadius: 15,
                  overflow: "hidden"
                }}
              >
                <div
                  onClick={() => openItem(item)}
                  style={{
                    padding: "12px 12px",
                    display: "flex",
                    alignItems: "center",
                    gap: 11,
                    cursor: "pointer"
                  }}
                >
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      background: isAudio ? palette.accentSoft : palette.surfaceMuted,
                      color: isAudio ? palette.accent : palette.textSecondary,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 11,
                      fontWeight: 700,
                      flexShrink: 0
                    }}
                  >
                    {isAudio ? <AudioLines size={17} /> : "MD"}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 14,
                        fontWeight: 600,
                        color: palette.textPrimary,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis"
                      }}
                    >
                      {item.title}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: palette.textMuted,
                        marginTop: 2,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        flexWrap: "wrap"
                      }}
                    >
                      <span>{item.folderPath.replace("内部存储/", "")}</span>
                      <span>·</span>
                      {isAudio ? (
                        <span>
                          {item.lastAudioPositionMs && item.lastAudioPositionMs > 0
                            ? `已听 ${formatDurationMs(item.lastAudioPositionMs)} / ${formatDurationMs(item.durationMs ?? 0)}`
                            : `${formatDurationMs(item.durationMs ?? 0)}`} · {formatBytes(item.sizeBytes)}
                        </span>
                      ) : (
                        <>
                          <span>{(item.charCount ?? 0).toLocaleString()} 字</span>
                          {item.lastSegmentIndex !== undefined && item.lastSegmentIndex > 0 && item.totalSegments ? (
                            <>
                              <span>·</span>
                              <span style={{ color: palette.accent, fontWeight: 600 }}>
                                听读断点 {item.lastSegmentIndex + 1}/{item.totalSegments} 段
                              </span>
                            </>
                          ) : item.lastReadSegmentIndex !== undefined && item.lastReadSegmentIndex > 0 && item.totalSegments ? (
                            <>
                              <span>·</span>
                              <span style={{ color: palette.textSecondary, fontWeight: 600 }}>
                                阅读至第 {item.lastReadSegmentIndex + 1}/{item.totalSegments} 段
                              </span>
                            </>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    aria-label="更多"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuItemId(showActions ? null : item.id);
                    }}
                    style={{
                      padding: "4px 6px",
                      color: palette.textMuted,
                      fontSize: 16,
                      lineHeight: 1
                    }}
                  >
                    ⋮
                  </button>
                </div>

                {showActions && (
                  <div
                    style={{
                      borderTop: `1px solid ${palette.border}`,
                      background: palette.bg,
                      padding: "8px 12px",
                      display: "flex",
                      alignItems: "center",
                      gap: 8
                    }}
                  >
                    {!isAudio && (
                      <>
                        <button
                          onClick={() => {
                            setMenuItemId(null);
                            onOpenDocument(item.id, "voice");
                          }}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 8,
                            background: palette.accentSoft,
                            color: palette.accent,
                            fontSize: 12,
                            fontWeight: 600
                          }}
                        >
                          语音朗读
                        </button>
                        <button
                          onClick={() => {
                            setMenuItemId(null);
                            onOpenDocument(item.id, "edit");
                          }}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 8,
                            background: palette.surface,
                            border: `1px solid ${palette.border}`,
                            color: palette.textPrimary,
                            fontSize: 12
                          }}
                        >
                          编辑源码
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => {
                        setMenuItemId(null);
                        onDeleteItem(item.id);
                      }}
                      style={{
                        marginLeft: "auto",
                        padding: "5px 10px",
                        borderRadius: 8,
                        background: palette.dangerSoft,
                        color: palette.danger,
                        fontSize: 12,
                        display: "flex",
                        alignItems: "center",
                        gap: 4
                      }}
                    >
                      <Trash2 size={12} /> 移出
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
