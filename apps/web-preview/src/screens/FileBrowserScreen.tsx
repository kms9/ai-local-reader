import React, { useMemo, useState } from "react";
import {
  AudioLines,
  ChevronRight,
  ClipboardPaste,
  FilePlus2,
  Folder,
  FolderPlus,
  Headphones,
  Plus,
  RefreshCw,
  X
} from "lucide-react";
import type { FileFolderNode, ReaderItem, WorkspaceMode } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { formatBytes } from "../utils/speech-driver";

interface FileBrowserScreenProps {
  folders: FileFolderNode[];
  items: ReaderItem[];
  palette: ThemePalette;
  onOpenDocument: (itemId: string, mode?: WorkspaceMode) => void;
  onOpenAudio: (itemId: string) => void;
  onCreateFolder: (parentPath: string, name: string) => void;
  onOpenQuickPaste: (targetFolder: string) => void;
  onCreateBlankDoc: (targetFolder: string) => void;
  onImportAudio: (targetFolder: string) => void;
  onRefresh: () => void;
}

export function FileBrowserScreen({
  folders,
  items,
  palette,
  onOpenDocument,
  onOpenAudio,
  onCreateFolder,
  onOpenQuickPaste,
  onCreateBlankDoc,
  onImportAudio,
  onRefresh
}: FileBrowserScreenProps) {
  const [currentPath, setCurrentPath] = useState("内部存储/Knowledge/AI Research");
  const [fabOpen, setFabOpen] = useState(false);
  const [newFolderMode, setNewFolderMode] = useState(false);
  const [folderName, setFolderName] = useState("");

  const breadcrumbs = useMemo(() => {
    const parts = currentPath.split("/");
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join("/")
    }));
  }, [currentPath]);

  const childFolders = useMemo(
    () => folders.filter((f) => f.parentPath === currentPath),
    [folders, currentPath]
  );

  const childItems = useMemo(
    () => items.filter((item) => item.folderPath === currentPath),
    [items, currentPath]
  );

  const countInFolder = (folderPath: string) =>
    items.filter((i) => i.folderPath === folderPath || i.folderPath.startsWith(`${folderPath}/`)).length;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", background: palette.bg, position: "relative" }}>
      {/* Top Bar */}
      <div
        style={{
          padding: "14px 16px 8px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between"
        }}
      >
        <div style={{ fontSize: 22, fontWeight: 700, color: palette.textPrimary }}>文件</div>
        <button
          onClick={onRefresh}
          title="扫描外部目录变更"
          style={{
            height: 32,
            padding: "0 10px",
            borderRadius: 999,
            background: palette.surface,
            border: `1px solid ${palette.border}`,
            color: palette.textSecondary,
            fontSize: 12,
            display: "flex",
            alignItems: "center",
            gap: 5
          }}
        >
          <RefreshCw size={13} /> 同步目录
        </button>
      </div>

      {/* Breadcrumbs */}
      <div
        style={{
          padding: "4px 16px 10px",
          display: "flex",
          alignItems: "center",
          gap: 4,
          overflowX: "auto",
          whiteSpace: "nowrap"
        }}
      >
        {breadcrumbs.map((bc, idx) => {
          const isLast = idx === breadcrumbs.length - 1;
          return (
            <React.Fragment key={bc.path}>
              {idx > 0 && <ChevronRight size={13} color={palette.textMuted} style={{ flexShrink: 0 }} />}
              <button
                onClick={() => setCurrentPath(bc.path)}
                style={{
                  fontSize: 12.5,
                  fontWeight: isLast ? 600 : 400,
                  color: isLast ? palette.textPrimary : palette.textMuted,
                  padding: "2px 4px",
                  borderRadius: 6
                }}
              >
                {bc.name}
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* Directory List */}
      <div className="scroll-area" style={{ padding: "0 16px 84px", display: "flex", flexDirection: "column", gap: 8 }}>
        {childFolders.map((folder) => (
          <button
            key={folder.path}
            onClick={() => setCurrentPath(folder.path)}
            style={{
              width: "100%",
              textAlign: "left",
              background: palette.surface,
              border: `1px solid ${palette.border}`,
              borderRadius: 14,
              padding: "12px 14px",
              display: "flex",
              alignItems: "center",
              gap: 12
            }}
          >
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: palette.accentSoft,
                color: palette.accent,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <Folder size={18} />
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 14.5, fontWeight: 600, color: palette.textPrimary }}>{folder.name}</div>
              <div style={{ fontSize: 11.5, color: palette.textMuted, marginTop: 2 }}>
                {countInFolder(folder.path)} 个文件
              </div>
            </div>
            <ChevronRight size={16} color={palette.textMuted} />
          </button>
        ))}

        {childItems.map((item) => {
          const isAudio = item.kind === "audio";
          return (
            <button
              key={item.id}
              onClick={() => (isAudio ? onOpenAudio(item.id) : onOpenDocument(item.id, "read"))}
              style={{
                width: "100%",
                textAlign: "left",
                background: palette.surface,
                border: `1px solid ${palette.border}`,
                borderRadius: 14,
                padding: "12px 14px",
                display: "flex",
                alignItems: "center",
                gap: 12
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
                  fontWeight: 700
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
                  {item.fileName}
                </div>
                <div style={{ fontSize: 11.5, color: palette.textMuted, marginTop: 2 }}>
                  {formatBytes(item.sizeBytes)} · {item.updatedAt}
                </div>
              </div>
            </button>
          );
        })}

        {childFolders.length === 0 && childItems.length === 0 && (
          <div style={{ padding: 36, textAlign: "center", color: palette.textMuted, fontSize: 13 }}>
            当前目录为空，点击右下角 + 粘贴或新建 Markdown
          </div>
        )}
      </div>

      {/* Floating + FAB */}
      <button
        aria-label="新建或导入"
        onClick={() => setFabOpen(true)}
        style={{
          position: "absolute",
          right: 18,
          bottom: 16,
          width: 50,
          height: 50,
          borderRadius: 999,
          background: palette.accent,
          color: "#fff",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 8px 20px rgba(62, 107, 93, 0.35)"
        }}
      >
        <Plus size={24} />
      </button>

      {/* FAB Action Sheet */}
      {fabOpen && (
        <div
          onClick={() => {
            setFabOpen(false);
            setNewFolderMode(false);
          }}
          style={{
            position: "absolute",
            inset: 0,
            background: "rgba(15, 22, 19, 0.4)",
            zIndex: 55,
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
              padding: "16px 16px 24px",
              display: "flex",
              flexDirection: "column",
              gap: 10
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 15, fontWeight: 700, color: palette.textPrimary }}>
                在「{breadcrumbs[breadcrumbs.length - 1]?.name}」中新建
              </span>
              <button onClick={() => setFabOpen(false)} style={{ color: palette.textMuted }}>
                <X size={18} />
              </button>
            </div>

            {newFolderMode ? (
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  autoFocus
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                  placeholder="输入子文件夹名称"
                  style={{
                    flex: 1,
                    padding: "10px 12px",
                    borderRadius: 12,
                    border: `1px solid ${palette.border}`,
                    background: palette.bg,
                    fontSize: 14
                  }}
                />
                <button
                  onClick={() => {
                    onCreateFolder(currentPath, folderName);
                    setFolderName("");
                    setNewFolderMode(false);
                    setFabOpen(false);
                  }}
                  style={{
                    padding: "0 16px",
                    borderRadius: 12,
                    background: palette.accent,
                    color: "#fff",
                    fontSize: 13.5,
                    fontWeight: 600
                  }}
                >
                  创建
                </button>
              </div>
            ) : (
              <>
                <button
                  onClick={() => {
                    setFabOpen(false);
                    onOpenQuickPaste(currentPath);
                  }}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 13,
                    background: palette.accentSoft,
                    color: palette.accent,
                    fontWeight: 600,
                    fontSize: 14,
                    display: "flex",
                    alignItems: "center",
                    gap: 10
                  }}
                >
                  <ClipboardPaste size={18} /> 粘贴新建 Markdown（支持 2 万字+）
                </button>
                <button
                  onClick={() => {
                    setFabOpen(false);
                    onCreateBlankDoc(currentPath);
                  }}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 13,
                    background: palette.bg,
                    color: palette.textPrimary,
                    fontSize: 14,
                    display: "flex",
                    alignItems: "center",
                    gap: 10
                  }}
                >
                  <FilePlus2 size={18} color={palette.textSecondary} /> 新建空白 Markdown 文档
                </button>
                <button
                  onClick={() => setNewFolderMode(true)}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 13,
                    background: palette.bg,
                    color: palette.textPrimary,
                    fontSize: 14,
                    display: "flex",
                    alignItems: "center",
                    gap: 10
                  }}
                >
                  <FolderPlus size={18} color={palette.textSecondary} /> 新建子文件夹
                </button>
                <button
                  onClick={() => {
                    setFabOpen(false);
                    onImportAudio(currentPath);
                  }}
                  style={{
                    padding: "12px 14px",
                    borderRadius: 13,
                    background: palette.bg,
                    color: palette.textPrimary,
                    fontSize: 14,
                    display: "flex",
                    alignItems: "center",
                    gap: 10
                  }}
                >
                  <Headphones size={18} color={palette.textSecondary} /> 导入外部本地音频（MP3/M4A/WAV）
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
