import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  Pressable,
  StyleSheet,
  Text,
  View
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import { THEME_PALETTES } from "@local-ai-reader/app-host";
import { AppIcon, type AppIconName } from "./components/AppIcons";
import { MiniPlayer } from "./components/MiniPlayer";
import { QuickPasteModal } from "./components/Modals";
import { AudioPlayerScreen } from "./screens/AudioPlayerScreen";
import { DocumentWorkspaceScreen } from "./screens/DocumentWorkspaceScreen";
import { LibraryScreen } from "./screens/LibraryScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { useReaderController } from "./state/useReaderController";
import type { ActiveOverlay, MainTab, MobileReaderItem } from "./types";

function ReaderShell() {
  const ctrl = useReaderController();
  const palette = THEME_PALETTES[ctrl.settings.readingTheme];

  const [tab, setTab] = useState<MainTab>("library");
  const [overlay, setOverlay] = useState<ActiveOverlay>({ type: "none" });
  const [browserPath, setBrowserPath] = useState<string>("");
  const [quickPasteFolder, setQuickPasteFolder] = useState<string | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);
  const [librarySelectionMode, setLibrarySelectionMode] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);

  const workspaceDirtyRef = useRef(false);
  const workspaceModeRef = useRef<WorkspaceMode>("read");
  const lastBackPressRef = useRef(0);
  const lastLightThemeRef = useRef<"light" | "paper">("light");

  useEffect(() => {
    if (ctrl.settings.readingTheme === "light" || ctrl.settings.readingTheme === "paper") {
      lastLightThemeRef.current = ctrl.settings.readingTheme;
    }
  }, [ctrl.settings.readingTheme]);

  // Initialize directory browser path when root changes
  useEffect(() => {
    if (!browserPath || !ctrl.folders.some((f) => f.path === browserPath)) {
      setBrowserPath(ctrl.rootFolderPath);
    }
  }, [ctrl.rootFolderPath, ctrl.folders, browserPath]);

  const openDocument = useCallback(
    async (
      itemId: string,
      mode: WorkspaceMode = "read",
      returnTo: "tab" | "audioPlayer" = "tab"
    ) => {
      ctrl.markOpened(itemId, mode);
      setWorkspaceMenuOpen(false);
      setOverlay({ type: "workspace", itemId, initialMode: mode, returnTo });

      const target = ctrl.items.find((i) => i.id === itemId);
      let loaded = target ?? null;
      if (target && target.source === "saf" && target.markdownContent === undefined) {
        setLoadingDocId(itemId);
        try {
          loaded = await ctrl.ensureDocumentLoaded(itemId);
        } finally {
          setLoadingDocId(null);
        }
      }

      if (mode === "voice" && loaded) {
        if (ctrl.playback.activeItemId !== itemId) {
          void ctrl.playMarkdownFromSegment(
            itemId,
            loaded.lastSegmentIndex ?? loaded.lastReadSegmentIndex ?? 0,
            loaded.markdownContent
          );
        }
      }
    },
    [ctrl]
  );

  const openPureListen = useCallback(() => {
    setLibrarySelectionMode(false);
    setOverlay({ type: "audioPlayer" });

    // Pre-load standby SAF markdown content in background so TOC & subtitle show cleanly in Standby
    const target = ctrl.playback.activeItemId
      ? ctrl.items.find((i) => i.id === ctrl.playback.activeItemId)
      : ctrl.standbyListenItem;
    if (
      target &&
      target.kind === "markdown" &&
      target.source === "saf" &&
      target.markdownContent === undefined
    ) {
      void ctrl.ensureDocumentLoaded(target.id);
    }
  }, [ctrl]);

  const openLastRead = useCallback(() => {
    setLibrarySelectionMode(false);
    const target = ctrl.standbyReadItem;
    if (!target) {
      ctrl.showToast("暂无可阅读文档，请先粘贴或新建笔记");
      return;
    }
    const mode: WorkspaceMode =
      ctrl.playback.activeItemId === target.id ? "voice" : "read";
    void openDocument(target.id, mode, "tab");
  }, [ctrl, openDocument]);

  const openExternalAudio = useCallback(
    async (itemId: string) => {
      await ctrl.playExternalAudio(itemId);
      setOverlay({ type: "audioPlayer" });
    },
    [ctrl]
  );

  const handleStartStandby = useCallback(
    async (item: MobileReaderItem, explicitSegIdx?: number) => {
      if (item.kind === "audio") {
        await ctrl.playExternalAudio(item.id, item);
        return;
      }
      const startSeg =
        explicitSegIdx !== undefined
          ? explicitSegIdx
          : item.lastSegmentIndex ?? item.lastReadSegmentIndex ?? 0;
      await ctrl.playMarkdownFromSegment(item.id, startSeg, item.markdownContent);
    },
    [ctrl]
  );

  const handleCreateBlankDoc = useCallback(
    async (folderPath?: string) => {
      const created = await ctrl.createDocumentFromText("", folderPath, "未命名笔记");
      if (created) {
        setOverlay({ type: "workspace", itemId: created.id, initialMode: "edit", returnTo: "tab" });
      }
    },
    [ctrl]
  );

  const handleQuickPasteCreate = useCallback(
    async (text: string, openMode: WorkspaceMode) => {
      const created = await ctrl.createDocumentFromText(text, quickPasteFolder ?? undefined);
      if (created) {
        setOverlay({
          type: "workspace",
          itemId: created.id,
          initialMode: openMode,
          returnTo: "tab"
        });
        if (openMode === "voice") {
          void ctrl.playMarkdownFromSegment(created.id, 0, created.markdownContent);
        }
      }
    },
    [ctrl, quickPasteFolder]
  );

  const handleImportAudio = useCallback(async () => {
    const imported = await ctrl.importAudioFile();
    if (imported) {
      await ctrl.playExternalAudio(imported.id, imported);
      setOverlay({ type: "audioPlayer" });
    }
  }, [ctrl]);

  const exitWorkspace = useCallback(() => {
    setWorkspaceMenuOpen(false);
    if (overlay.type === "workspace" && overlay.returnTo === "audioPlayer") {
      setOverlay({ type: "audioPlayer" });
    } else {
      setOverlay({ type: "none" });
    }
  }, [overlay]);

  // Full-screen edge-swipe BackHandler stack
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (quickPasteFolder !== null) {
        setQuickPasteFolder(null);
        return true;
      }
      if (overlay.type === "workspace") {
        // Edit mode owns its own BackHandler (returns to reading mode or offers 3-option save/discard Alert)
        if (workspaceModeRef.current === "edit") {
          return false;
        }
        // In pure reading mode, first edge-swipe Back reveals the reading menu;
        // second Back (or tapping top-left "<") exits back to 资料 / 听.
        if (!workspaceMenuOpen) {
          setWorkspaceMenuOpen(true);
          return true;
        }
        exitWorkspace();
        return true;
      }
      if (overlay.type === "audioPlayer") {
        setOverlay({ type: "none" });
        return true;
      }
      if (tab === "library" && librarySelectionMode) {
        setLibrarySelectionMode(false);
        return true;
      }
      if (
        tab === "library" &&
        ctrl.librarySubTab === "directory" &&
        browserPath &&
        browserPath !== ctrl.rootFolderPath
      ) {
        const parent = browserPath.split("/").slice(0, -1).join("/");
        setBrowserPath(parent || ctrl.rootFolderPath);
        return true;
      }
      if (tab !== "library") {
        setTab("library");
        return true;
      }

      const now = Date.now();
      if (now - lastBackPressRef.current < 2000) {
        ctrl.showToast("", 0);
        return false;
      }
      lastBackPressRef.current = now;
      ctrl.showToast("再滑一次退出应用", 1900);
      return true;
    });
    return () => sub.remove();
  }, [
    quickPasteFolder,
    overlay,
    workspaceMenuOpen,
    exitWorkspace,
    tab,
    librarySelectionMode,
    browserPath,
    ctrl
  ]);

  const workspaceItem =
    overlay.type === "workspace"
      ? ctrl.items.find((i) => i.id === overlay.itemId) ?? null
      : null;

  const workspaceSpeechDoc = useMemo(() => {
    return ctrl.getSpeechDocument(workspaceItem);
  }, [ctrl, workspaceItem]);

  const playerFocusItem = useMemo(() => {
    if (ctrl.playback.activeItemId) {
      return ctrl.items.find((i) => i.id === ctrl.playback.activeItemId) ?? null;
    }
    return ctrl.standbyListenItem;
  }, [ctrl.items, ctrl.playback.activeItemId, ctrl.standbyListenItem]);

  const playerFocusSpeechDoc = useMemo(() => {
    return ctrl.getSpeechDocument(playerFocusItem);
  }, [ctrl, playerFocusItem]);

  const standbyPreview = useMemo(() => {
    if (ctrl.playback.activeItemId || !ctrl.standbyListenItem) {
      return { text: "", heading: "" };
    }
    const segIdx =
      ctrl.standbyListenItem.lastSegmentIndex ??
      ctrl.standbyListenItem.lastReadSegmentIndex ??
      0;
    const seg = playerFocusSpeechDoc?.segments[segIdx];
    return {
      text: seg?.spokenText ?? "",
      heading: seg?.headingPath.at(-1) ?? ""
    };
  }, [ctrl.playback.activeItemId, ctrl.standbyListenItem, playerFocusSpeechDoc]);

  if (!ctrl.booted) {
    return (
      <SafeAreaView style={[styles.bootContainer, { backgroundColor: palette.bg }]}>
        <StatusBar style={ctrl.settings.readingTheme === "dark" ? "light" : "dark"} />
        <ActivityIndicator size="large" color={palette.accent} />
        <Text style={[styles.bootText, { color: palette.textSecondary }]}>
          正在启动 Local AI MD Reader...
        </Text>
      </SafeAreaView>
    );
  }

  // 4-slot bottom navigation bar (shown ONLY on 资料 & 设置; hidden in full-screen 读 & 听)
  const navEntries: {
    id: "library" | "read" | "listen" | "settings";
    icon: AppIconName;
    label: string;
    active: boolean;
    pulseDot?: boolean;
    onPress: () => void;
  }[] = [
    {
      id: "library",
      icon: "library",
      label: "资料",
      active: tab === "library",
      onPress: () => {
        setLibrarySelectionMode(false);
        setTab("library");
      }
    },
    {
      id: "read",
      icon: "book",
      label: "读",
      active: false,
      onPress: openLastRead
    },
    {
      id: "listen",
      icon: "headphones",
      label: "听",
      active: false,
      pulseDot: ctrl.playback.isPlaying || ctrl.playback.isBuffering,
      onPress: openPureListen
    },
    {
      id: "settings",
      icon: "settings",
      label: "设置",
      active: tab === "settings",
      onPress: () => {
        setLibrarySelectionMode(false);
        setTab("settings");
      }
    }
  ];

  const hideShellChrome = tab === "library" && librarySelectionMode;
  const showLibraryMiniPlayer = tab === "library" && !librarySelectionMode;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: palette.bg }]} edges={["top", "bottom"]}>
      <StatusBar style={ctrl.settings.readingTheme === "dark" ? "light" : "dark"} />

      {overlay.type === "workspace" && workspaceItem ? (
        <DocumentWorkspaceScreen
          key={workspaceItem.id}
          item={workspaceItem}
          initialMode={overlay.initialMode}
          loadingContent={loadingDocId === workspaceItem.id}
          speechDoc={workspaceSpeechDoc}
          playback={ctrl.playback}
          sleepTimerMode={ctrl.telemetry?.sleepTimerMode ?? "off"}
          sleepTimerRemainingMs={ctrl.telemetry?.sleepTimerRemainingMs ?? 0}
          wordAudioEntries={ctrl.wordAudioEntries}
          palette={palette}
          readingTheme={ctrl.settings.readingTheme}
          fontSize={ctrl.settings.fontSize}
          lineHeight={ctrl.settings.lineHeight}
          tapToPlay={ctrl.settings.policy.tapParagraphToPlay}
          menuOpen={workspaceMenuOpen}
          onMenuOpenChange={setWorkspaceMenuOpen}
          onBack={exitWorkspace}
          onModeChanged={(m) => ctrl.markOpened(workspaceItem.id, m)}
          onReadProgressChange={(idx, total) =>
            ctrl.updateReadProgress(workspaceItem.id, idx, total)
          }
          onSave={async (content, force, afterMode) => {
            const res = await ctrl.saveDocument(workspaceItem.id, content, force);
            if (res.ok && res.promotedItemId) {
              setOverlay((prev) =>
                prev.type === "workspace"
                  ? {
                      ...prev,
                      itemId: res.promotedItemId!,
                      initialMode: afterMode ?? workspaceModeRef.current
                    }
                  : prev
              );
            }
            return res;
          }}
          onSaveAsCopy={async (content) => {
            const copy = await ctrl.createDocumentFromText(
              content,
              workspaceItem.folderPath,
              `${workspaceItem.title}（副本）`
            );
            if (copy) {
              setWorkspaceMenuOpen(false);
              setOverlay({
                type: "workspace",
                itemId: copy.id,
                initialMode: "edit",
                returnTo: "tab"
              });
              ctrl.showToast("已另存为新副本，双方改动均已保留");
            }
          }}
          onReadClipboard={ctrl.readClipboardText}
          onCopyText={ctrl.copyToClipboard}
          onPlayFromSegment={(segIdx, content) =>
            ctrl.jumpToSegment(workspaceItem.id, segIdx, content)
          }
          onTogglePlay={ctrl.togglePlayPause}
          onStopPlayback={ctrl.stopPlayback}
          onOpenImmersiveAudio={() => {
            setWorkspaceMenuOpen(false);
            setOverlay({ type: "audioPlayer" });
          }}
          onStartImmersiveFromSegment={(segIdx, content) => {
            setWorkspaceMenuOpen(false);
            ctrl.jumpToSegment(workspaceItem.id, segIdx, content);
            setOverlay({ type: "audioPlayer" });
          }}
          onChangeTheme={ctrl.setReadingTheme}
          onChangeTypography={ctrl.setTypography}
          onAuditionWord={ctrl.auditionWordAudio}
          onFixWord={ctrl.fixWordPronunciation}
          onDirtyChange={(dirty, m) => {
            workspaceDirtyRef.current = dirty;
            workspaceModeRef.current = m;
          }}
        />
      ) : overlay.type === "audioPlayer" ? (
        <AudioPlayerScreen
          playback={ctrl.playback}
          standbyItem={ctrl.standbyListenItem}
          standbySegmentText={standbyPreview.text}
          standbyHeading={standbyPreview.heading}
          currentSegmentText={ctrl.effectiveCurrentSegmentText}
          totalChars={
            ctrl.telemetry?.totalChars ??
            playerFocusItem?.charCount ??
            playerFocusSpeechDoc?.charCount ??
            0
          }
          toc={playerFocusSpeechDoc?.headings ?? []}
          activeVoiceId={ctrl.settings.activeVoiceId}
          auditioningVoiceId={ctrl.auditioningVoiceId}
          sleepTimerMode={ctrl.telemetry?.sleepTimerMode ?? "off"}
          sleepTimerRemainingMs={ctrl.telemetry?.sleepTimerRemainingMs ?? 0}
          lastSleepTimerMinutes={ctrl.settings.lastSleepTimerMinutes}
          showSubtitle={ctrl.settings.pureListenShowSubtitle}
          readingTheme={ctrl.settings.readingTheme}
          wordAudioEntries={ctrl.wordAudioEntries}
          palette={palette}
          onCollapse={() => setOverlay({ type: "none" })}
          onOpenSourceText={(targetItemId) => {
            const id = targetItemId ?? ctrl.playback.activeItemId ?? ctrl.standbyListenItem?.id;
            if (!id) return;
            const target = ctrl.items.find((i) => i.id === id);
            if (target && target.kind === "markdown") {
              void openDocument(
                id,
                ctrl.playback.activeItemId === id ? "voice" : "read",
                "audioPlayer"
              );
            }
          }}
          onStartStandby={(item, segIdx) => void handleStartStandby(item, segIdx)}
          onTogglePlay={ctrl.togglePlayPause}
          onStepSegment={ctrl.stepSegment}
          onJumpToSegment={(segIdx) => {
            if (ctrl.playback.activeItemId) {
              ctrl.jumpToSegment(ctrl.playback.activeItemId, segIdx);
            }
          }}
          onSeekAudio={ctrl.seekExternalAudio}
          onSeekDeltaMs={ctrl.seekByDeltaMs}
          onSelectSpeed={ctrl.setPlaybackSpeed}
          onSelectVoice={ctrl.selectVoice}
          onAuditionVoice={(vid) =>
            void ctrl.previewVoice("你好，这是当前音色的离线试听效果。", vid)
          }
          onSetSleepTimer={ctrl.setSleepTimer}
          onToggleSubtitle={ctrl.togglePureListenSubtitle}
          onToggleTheme={() =>
            ctrl.setReadingTheme(
              ctrl.settings.readingTheme === "dark" ? lastLightThemeRef.current : "dark"
            )
          }
          onAuditionWord={ctrl.auditionWordAudio}
          onFixWord={ctrl.fixWordPronunciation}
          onCopyText={ctrl.copyToClipboard}
        />
      ) : (
        <View style={styles.mainShell}>
          <View style={styles.tabBody}>
            {tab === "library" && (
              <LibraryScreen
                items={ctrl.items}
                folders={ctrl.folders}
                subTab={ctrl.librarySubTab}
                currentPath={browserPath}
                rootFolderPath={ctrl.rootFolderPath}
                activePlaybackItemId={ctrl.playback.activeItemId}
                activePlaybackPlaying={ctrl.playback.isPlaying}
                palette={palette}
                safBound={Boolean(ctrl.safTreeUri)}
                safRootName={ctrl.safRootName}
                safScanning={ctrl.safScanning}
                safPermissionLost={ctrl.safPermissionLost}
                selectionMode={librarySelectionMode}
                onSubTabChange={ctrl.setLibrarySubTab}
                onChangePath={setBrowserPath}
                onSelectionModeChange={setLibrarySelectionMode}
                onBindSaf={() => void ctrl.pickDefaultDirectory()}
                onRefreshDirectory={() => void ctrl.refreshSafDirectory()}
                onCreateFolder={(parent, name) => ctrl.createFolder(parent, name)}
                onTogglePinFolder={ctrl.togglePinFolder}
                onRenameFolder={(folderPath, newName) => ctrl.renameFolder(folderPath, newName)}
                onDeleteFolder={(folderPath) => ctrl.deleteFolder(folderPath)}
                onMoveItems={(ids, target) => ctrl.moveItemsToFolder(ids, target)}
                onOpenDocument={(id, m) => void openDocument(id, m, "tab")}
                onOpenAudio={(id) => void openExternalAudio(id)}
                onOpenQuickPaste={(folder) => setQuickPasteFolder(folder ?? ctrl.rootFolderPath)}
                onCreateBlankDoc={(folder) =>
                  void handleCreateBlankDoc(folder ?? ctrl.rootFolderPath)
                }
                onImportAudio={() => void handleImportAudio()}
                onTogglePinItems={ctrl.togglePinItems}
                onRenameItem={(id, newTitle) => ctrl.renameItem(id, newTitle)}
                onDeleteItem={(id) => void ctrl.deleteItem(id)}
                onBatchDeleteItems={ctrl.deleteItems}
              />
            )}

            {tab === "settings" && (
              <SettingsScreen
                settings={ctrl.settings}
                telemetry={ctrl.telemetry}
                customPronunciations={ctrl.customPronunciations}
                wordAudioEntries={ctrl.wordAudioEntries}
                safBound={Boolean(ctrl.safTreeUri)}
                safRootName={ctrl.safRootName}
                selfCheckText={ctrl.selfCheckText}
                auditioningVoiceId={ctrl.auditioningVoiceId}
                palette={palette}
                onSelectVoice={ctrl.selectVoice}
                onPreviewVoice={(txt, vid) => void ctrl.previewVoice(txt, vid)}
                onSaveCustomPronunciation={ctrl.saveCustomPronunciation}
                onToggleCustomPronunciation={(id, en) =>
                  void ctrl.toggleCustomPronunciation(id, en)
                }
                onDeleteCustomPronunciation={(id) => void ctrl.removeCustomPronunciation(id)}
                onInspectSanitized={ctrl.previewSanitizedText}
                onUpdateWordAudioConfig={ctrl.updateWordAudioConfig}
                onRefreshWordAudioCache={ctrl.refreshWordAudioCache}
                onAuditionWordAudio={ctrl.auditionWordAudio}
                onRegenerateWordAudio={ctrl.regenerateWordAudio}
                onDeleteWordAudio={ctrl.deleteWordAudio}
                onClearWordAudioCache={ctrl.clearWordAudioCache}
                onUpdatePolicy={ctrl.updatePolicy}
                onChangeTheme={ctrl.setReadingTheme}
                onClearCache={ctrl.clearEphemeralCache}
                onPickDirectory={() => void ctrl.pickDefaultDirectory()}
                onRunSelfCheck={() => void ctrl.runSelfCheck()}
              />
            )}
          </View>

          {/* Compact MiniPlayer (ONLY on 资料 tab, NEVER on 设置 tab) + 4-Slot Bottom Nav */}
          {!hideShellChrome && (
            <>
              {showLibraryMiniPlayer && (
                <MiniPlayer
                  playback={ctrl.playback}
                  sleepTimerMode={ctrl.telemetry?.sleepTimerMode ?? "off"}
                  sleepTimerRemainingMs={ctrl.telemetry?.sleepTimerRemainingMs ?? 0}
                  palette={palette}
                  onExpand={openPureListen}
                  onTogglePlay={ctrl.togglePlayPause}
                  onClose={ctrl.stopPlayback}
                />
              )}

              <View
                style={[
                  styles.bottomNav,
                  {
                    backgroundColor: palette.surface,
                    borderTopColor: palette.border
                  }
                ]}
              >
                {navEntries.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={item.onPress}
                    accessibilityLabel={item.label}
                    style={styles.navItem}
                  >
                    <View style={styles.navIconWrap}>
                      <AppIcon
                        name={item.icon}
                        size={20}
                        color={item.active ? palette.accent : palette.textMuted}
                        strokeWidth={item.active ? 2.1 : 1.75}
                      />
                      {item.pulseDot && (
                        <View
                          style={[
                            styles.pulseDot,
                            { backgroundColor: palette.accent, borderColor: palette.surface }
                          ]}
                        />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.navLabel,
                        {
                          color: item.active ? palette.accent : palette.textMuted,
                          fontWeight: item.active ? "700" : "500"
                        }
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </>
          )}
        </View>
      )}

      {/* Quick Paste Modal */}
      <QuickPasteModal
        visible={quickPasteFolder !== null}
        targetFolderName={quickPasteFolder ?? ctrl.rootFolderPath}
        palette={palette}
        onReadClipboard={ctrl.readClipboardText}
        onClose={() => setQuickPasteFolder(null)}
        onCreate={(text, openMode) => void handleQuickPasteCreate(text, openMode)}
      />

      {/* Global In-App Bottom Toast Pill (zero system ToastAndroid lingering on launcher) */}
      {ctrl.toastMessage ? (
        <View
          pointerEvents="none"
          style={[
            styles.toastWrap,
            {
              bottom:
                overlay.type === "none" &&
                showLibraryMiniPlayer &&
                Boolean(ctrl.playback.activeItemId)
                  ? 132
                  : 78
            }
          ]}
        >
          <View style={[styles.toastPill, { backgroundColor: palette.accentDark }]}>
            <Text style={styles.toastText}>{ctrl.toastMessage}</Text>
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ReaderShell />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1
  },
  bootContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 12
  },
  bootText: {
    fontSize: 14,
    fontWeight: "600"
  },
  mainShell: {
    flex: 1
  },
  tabBody: {
    flex: 1
  },
  bottomNav: {
    height: 60,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center"
  },
  navItem: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 3
  },
  navIconWrap: {
    position: "relative"
  },
  pulseDot: {
    position: "absolute",
    top: -2,
    right: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5
  },
  navLabel: {
    fontSize: 11.5
  },
  toastWrap: {
    position: "absolute",
    left: 20,
    right: 20,
    alignItems: "center"
  },
  toastPill: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 99,
    elevation: 5
  },
  toastText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "600"
  }
});
