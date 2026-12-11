import React, { useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  BookMarked,
  ClipboardPaste,
  FileText,
  FolderOpen,
  Power,
  RotateCcw,
  Settings,
  Volume2
} from "lucide-react";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import { ReaderAppHost, THEME_PALETTES } from "@local-ai-reader/app-host";
import { createBrowserSpeechDriver } from "./utils/speech-driver";
import { createWebPersistencePort } from "./utils/web-persistence";
import { MiniPlayer } from "./components/MiniPlayer";
import { QuickPasteModal } from "./components/Modals";
import { LibraryScreen } from "./screens/LibraryScreen";
import { FileBrowserScreen } from "./screens/FileBrowserScreen";
import { DocumentWorkspaceScreen } from "./screens/DocumentWorkspaceScreen";
import { AudioPlayerScreen } from "./screens/AudioPlayerScreen";
import { SettingsScreen } from "./screens/SettingsScreen";

type MainTab = "library" | "files" | "settings";
type ActiveOverlay =
  | { type: "none" }
  | { type: "workspace"; itemId: string; initialMode: WorkspaceMode }
  | { type: "audioPlayer" };

const appHost = new ReaderAppHost(createBrowserSpeechDriver(), createWebPersistencePort());

export function App() {
  const state = useSyncExternalStore(appHost.subscribe, appHost.getSnapshot);
  const palette = THEME_PALETTES[state.readingTheme];

  const [tab, setTab] = useState<MainTab>("library");
  const [overlay, setOverlay] = useState<ActiveOverlay>({ type: "none" });
  const [quickPasteFolder, setQuickPasteFolder] = useState<string | null>(null);

  const openDocument = (itemId: string, mode: WorkspaceMode = "read") => {
    appHost.markOpened(itemId, mode);
    setOverlay({ type: "workspace", itemId, initialMode: mode });
    if (mode === "voice") {
      const target = state.items.find((i) => i.id === itemId);
      if (state.playback.activeItemId !== itemId) {
        appHost.playMarkdownFromSegment(itemId, target?.lastSegmentIndex ?? 0);
      }
    }
  };

  const openExternalAudio = (itemId: string) => {
    appHost.playExternalAudio(itemId);
    setOverlay({ type: "audioPlayer" });
  };

  const handleCreateBlankDoc = (folder = "内部存储/Inbox 粘贴剪藏") => {
    const created = appHost.createDocumentFromText("", folder, "未命名笔记");
    openDocument(created.id, "edit");
  };

  const handleQuickPasteCreate = (text: string, openMode: WorkspaceMode) => {
    const folder = quickPasteFolder ?? "内部存储/Inbox 粘贴剪藏";
    const created = appHost.createDocumentFromText(text, folder);
    openDocument(created.id, openMode);
  };

  const workspaceItem =
    overlay.type === "workspace"
      ? state.items.find((i) => i.id === overlay.itemId) ?? null
      : null;

  const workspaceSpeechDoc = useMemo(() => {
    if (!workspaceItem || workspaceItem.kind !== "markdown") return null;
    return appHost.getSpeechDocument(workspaceItem.id);
  }, [workspaceItem, state.policy]);

  return (
    <div className="stage-shell">
      {/* Android Phone Preview Frame */}
      <div
        className="phone-frame"
        style={{
          background: palette.bg,
          color: palette.textPrimary
        }}
      >
        {/* Subtle Status Bar */}
        <div
          style={{
            height: 28,
            padding: "0 18px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 11.5,
            fontWeight: 600,
            color: palette.textSecondary,
            background: overlay.type === "none" ? palette.bg : palette.surface,
            flexShrink: 0
          }}
        >
          <span>14:56</span>
          <span style={{ fontSize: 10.5, opacity: 0.75 }}>Local AI Reader · Offline</span>
          <span>5G · 92%</span>
        </div>

        {/* Main Screen Content */}
        <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", flexDirection: "column" }}>
          {overlay.type === "workspace" && workspaceItem ? (
            <DocumentWorkspaceScreen
              key={workspaceItem.id}
              item={workspaceItem}
              initialMode={overlay.initialMode}
              speechDoc={workspaceSpeechDoc}
              playback={state.playback}
              palette={palette}
              readingTheme={state.readingTheme}
              fontSize={state.fontSize}
              lineHeight={state.lineHeight}
              tapToPlay={state.policy.tapParagraphToPlay}
              onBack={() => setOverlay({ type: "none" })}
              onModeChanged={(m) => appHost.markOpened(workspaceItem.id, m)}
              onReadProgressChange={(idx, total) =>
                appHost.updateReadProgress(workspaceItem.id, idx, total)
              }
              onSave={(content, force) => appHost.saveDocument(workspaceItem.id, content, force)}
              onSaveAsCopy={(content) => {
                const copy = appHost.createDocumentFromText(
                  content,
                  workspaceItem.folderPath,
                  `${workspaceItem.title}（副本）`
                );
                setOverlay({ type: "workspace", itemId: copy.id, initialMode: "edit" });
                appHost.showToast("已另存为新副本，双方改动均已保留");
              }}
              onPlayFromSegment={(segIdx) => appHost.playMarkdownFromSegment(workspaceItem.id, segIdx)}
              onTogglePlay={() => appHost.togglePlayPause()}
              onStepSegment={(d) => appHost.stepSegment(d)}
              onCycleSpeed={(s) => appHost.setPlaybackSpeed(s)}
              onOpenImmersiveAudio={() => setOverlay({ type: "audioPlayer" })}
              onChangeTheme={(t) => appHost.setReadingTheme(t)}
              onChangeTypography={(fs, lh) => appHost.setTypography(fs, lh)}
              onNotify={(msg) => appHost.showToast(msg)}
            />
          ) : overlay.type === "audioPlayer" ? (
            <AudioPlayerScreen
              playback={state.playback}
              palette={palette}
              onCollapse={() => setOverlay({ type: "none" })}
              onOpenSourceText={() => {
                if (state.playback.activeItemId && state.playback.activeItemKind === "markdown") {
                  setOverlay({
                    type: "workspace",
                    itemId: state.playback.activeItemId,
                    initialMode: "voice"
                  });
                }
              }}
              onTogglePlay={() => appHost.togglePlayPause()}
              onStepSegment={(d) => appHost.stepSegment(d)}
              onSeekAudio={(ms) => appHost.seekExternalAudio(ms)}
              onReplay15s={() => appHost.replayRecent15s()}
              onCycleSpeed={(s) => appHost.setPlaybackSpeed(s)}
            />
          ) : (
            <>
              <div style={{ flex: 1, minHeight: 0 }}>
                {tab === "library" && (
                  <LibraryScreen
                    items={state.items}
                    palette={palette}
                    onOpenDocument={openDocument}
                    onOpenAudio={openExternalAudio}
                    onOpenQuickPaste={() => setQuickPasteFolder("内部存储/Inbox 粘贴剪藏")}
                    onCreateBlankDoc={() => handleCreateBlankDoc()}
                    onImportAudio={() => {
                      const audio = appHost.importExternalAudio("端侧 AI 深度访谈.m4a");
                      openExternalAudio(audio.id);
                    }}
                    onDeleteItem={(id) => appHost.deleteItem(id)}
                  />
                )}
                {tab === "files" && (
                  <FileBrowserScreen
                    folders={state.folders}
                    items={state.items}
                    palette={palette}
                    onOpenDocument={openDocument}
                    onOpenAudio={openExternalAudio}
                    onCreateFolder={(parent, name) => appHost.createFolder(parent, name)}
                    onOpenQuickPaste={(folder) => setQuickPasteFolder(folder)}
                    onCreateBlankDoc={(folder) => handleCreateBlankDoc(folder)}
                    onImportAudio={(folder) => {
                      const audio = appHost.importExternalAudio("外部 AI 导出的播客.mp3", folder);
                      openExternalAudio(audio.id);
                    }}
                    onRefresh={() => appHost.showToast("已完成目录增量同步（200+ 文件 < 500ms）")}
                  />
                )}
                {tab === "settings" && (
                  <SettingsScreen
                    voiceModels={state.voiceModels}
                    activeModelId={state.activeModelId}
                    activeVoiceId={state.activeVoiceId}
                    policy={state.policy}
                    cacheStats={state.ephemeralCache}
                    useBrowserSpeech={state.useBrowserSpeech}
                    palette={palette}
                    onSelectModel={(id) => appHost.setActiveModel(id)}
                    onSelectVoice={(vid) => appHost.setActiveVoice(vid)}
                    onPreviewTest={(txt) => appHost.previewTestSentence(txt)}
                    onUpdatePolicy={(p) => appHost.setPolicy(p)}
                    onSetCacheLimitMb={(mb) => appHost.setEphemeralCacheLimitMb(mb)}
                    onClearEphemeralCache={() => appHost.clearEphemeralCache()}
                    onToggleBrowserSpeech={(enabled) => appHost.setUseBrowserSpeech(enabled)}
                  />
                )}
              </div>

              {/* Persistent Global Mini-Player */}
              <MiniPlayer
                playback={state.playback}
                palette={palette}
                onExpand={() => {
                  if (state.playback.activeItemKind === "markdown" && state.playback.activeItemId) {
                    setOverlay({
                      type: "workspace",
                      itemId: state.playback.activeItemId,
                      initialMode: "voice"
                    });
                  } else {
                    setOverlay({ type: "audioPlayer" });
                  }
                }}
                onTogglePlay={() => appHost.togglePlayPause()}
                onClose={() => appHost.stopPlayback(true)}
              />

              {/* 3-Tab Bottom Navigation */}
              <div
                style={{
                  height: 58,
                  borderTop: `1px solid ${palette.border}`,
                  background: palette.surface,
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  flexShrink: 0
                }}
              >
                {(
                  [
                    { id: "library", label: "资料库", icon: BookMarked },
                    { id: "files", label: "文件", icon: FolderOpen },
                    { id: "settings", label: "设置", icon: Settings }
                  ] as const
                ).map((t) => {
                  const Icon = t.icon;
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      onClick={() => setTab(t.id)}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 3,
                        color: active ? palette.accent : palette.textMuted,
                        fontSize: 11,
                        fontWeight: active ? 700 : 500
                      }}
                    >
                      <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Quick Paste Modal */}
        <QuickPasteModal
          open={quickPasteFolder !== null}
          palette={palette}
          onCreate={handleQuickPasteCreate}
          onClose={() => setQuickPasteFolder(null)}
        />

        {/* Toast Banner */}
        {state.toastMessage && (
          <div
            style={{
              position: "absolute",
              top: 42,
              left: 18,
              right: 18,
              padding: "9px 14px",
              borderRadius: 12,
              background: "rgba(26, 34, 30, 0.92)",
              color: "#ffffff",
              fontSize: 12.5,
              textAlign: "center",
              zIndex: 90,
              pointerEvents: "none",
              boxShadow: "0 8px 20px rgba(0,0,0,0.2)"
            }}
          >
            {state.toastMessage}
          </div>
        )}
      </div>

      {/* Desktop Companion Lab Panel (auto-hidden on narrow/mobile viewports) */}
      <aside className="side-lab-panel">
        <div className="side-lab-title">
          <span>交互打磨测试台</span>
          <span style={{ fontSize: 11, fontWeight: 600, color: "#3E6B5D", background: "#E6F0EC", padding: "2px 8px", borderRadius: 99 }}>
            Route B 共享内核
          </span>
        </div>
        <p className="side-lab-desc">
          页面底层运行的是未来 Expo/RN 共用的 <code>@local-ai-reader/domain</code> 与 <code>@local-ai-reader/app-host</code>，可直接单文件打开并重点验证以下交互细节：
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <button
            className="lab-btn lab-btn-primary"
            onClick={() => setQuickPasteFolder("内部存储/Inbox 粘贴剪藏")}
          >
            <ClipboardPaste size={15} /> 测试「粘贴新建 2 万字+ 长文」
          </button>
          <button
            className="lab-btn"
            onClick={() => openDocument("doc-long-20k", "read")}
          >
            <FileText size={15} /> 打开 22,000 字长文（测分段 & 跳转）
          </button>
          <button
            className="lab-btn"
            onClick={() => {
              const targetId =
                overlay.type === "workspace" ? overlay.itemId : "doc-agent-runtime";
              appHost.simulateExternalConflict(targetId);
              openDocument(targetId, "edit");
            }}
          >
            <AlertTriangle size={15} /> 模拟外部修改冲突（点保存拦截）
          </button>
          <button
            className="lab-btn"
            onClick={() => appHost.setUseBrowserSpeech(!state.useBrowserSpeech)}
          >
            <Volume2 size={15} />
            浏览器发声预览：{state.useBrowserSpeech ? "已开启" : "已静音（仅走节奏）"}
          </button>
          <button
            className="lab-btn"
            onClick={() => {
              appHost.pausePlayback();
              window.location.reload();
            }}
          >
            <Power size={15} /> 模拟强杀进程并重启（验断点续播）
          </button>
          <button
            className="lab-btn"
            onClick={() => {
              setOverlay({ type: "none" });
              appHost.resetDemoState();
            }}
          >
            <RotateCcw size={15} /> 重置初始演示数据
          </button>
        </div>

        <div
          style={{
            fontSize: 11.5,
            padding: "8px 10px",
            borderRadius: 10,
            background: state.restoredFromDisk ? "#E6F0EC" : "#F2F5F3",
            color: state.restoredFromDisk ? "#2F5448" : "#526059",
            lineHeight: 1.5
          }}
        >
          {state.restoredFromDisk
            ? "✓ 本次启动已从本地持久化恢复每篇文档进度与上次断点（Mini-Player 与继续听读卡可直接 1 键续播）。"
            : "断点实时落盘中：切到任意段落朗读或滑屏阅读后，点「模拟强杀进程并重启」即可验证断点恢复。"}
        </div>

        <div style={{ borderTop: "1px solid #e3e8e4", paddingTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#1a221e", marginBottom: 6 }}>
            建议重点体验项：
          </div>
          <ul className="lab-checklist">
            <li>文档顶栏 <strong>编辑 | 阅读 | 语音</strong> 一键切换，语音播放中切模式不断音</li>
            <li>语音模式手动滑屏看下文，验证 <strong>不打断音频 + 浮现「回到当前朗读」</strong></li>
            <li>流式 TTS 仅展示 <strong>第 X / N 段</strong>，无虚假总时长与 72% 生成条</li>
            <li>点击外部 MP3 音频，验证独立播放器精确时间轴与受保护资产</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
