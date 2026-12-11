import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import { THEME_PALETTES } from "@local-ai-reader/app-host";
import { MiniPlayer } from "./components/MiniPlayer";
import { QuickPasteModal } from "./components/Modals";
import { AudioPlayerScreen } from "./screens/AudioPlayerScreen";
import { DocumentWorkspaceScreen } from "./screens/DocumentWorkspaceScreen";
import { FileBrowserScreen } from "./screens/FileBrowserScreen";
import { LibraryScreen } from "./screens/LibraryScreen";
import { SettingsScreen } from "./screens/SettingsScreen";
import { useReaderController } from "./state/useReaderController";
import type { ActiveOverlay, MainTab } from "./types";

const APP_ICON = require("../assets/icon.png");

function ReaderShell() {
  const ctrl = useReaderController();
  const palette = THEME_PALETTES[ctrl.settings.readingTheme];

  const [tab, setTab] = useState<MainTab>("library");
  const [overlay, setOverlay] = useState<ActiveOverlay>({ type: "none" });
  const [browserPath, setBrowserPath] = useState<string>("");
  const [quickPasteFolder, setQuickPasteFolder] = useState<string | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  const workspaceDirtyRef = useRef(false);
  const workspaceModeRef = useRef<WorkspaceMode>("read");
  const lastBackPressRef = useRef(0);

  // Initialize file browser path when root changes
  useEffect(() => {
    if (!browserPath || !ctrl.folders.some((f) => f.path === browserPath)) {
      setBrowserPath(ctrl.rootFolderPath);
    }
  }, [ctrl.rootFolderPath, ctrl.folders, browserPath]);

  const openDocument = useCallback(
    async (itemId: string, mode: WorkspaceMode = "read") => {
      ctrl.markOpened(itemId, mode);
      setOverlay({ type: "workspace", itemId, initialMode: mode });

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
            loaded.lastSegmentIndex ?? 0,
            loaded.markdownContent
          );
        }
      }
    },
    [ctrl]
  );

  const openExternalAudio = useCallback(
    async (itemId: string) => {
      await ctrl.playExternalAudio(itemId);
      setOverlay({ type: "audioPlayer" });
    },
    [ctrl]
  );

  const handleCreateBlankDoc = useCallback(
    async (folderPath?: string) => {
      const created = await ctrl.createDocumentFromText("", folderPath, "未命名笔记");
      if (created) {
        setOverlay({ type: "workspace", itemId: created.id, initialMode: "edit" });
      }
    },
    [ctrl]
  );

  const handleQuickPasteCreate = useCallback(
    async (text: string, openMode: WorkspaceMode) => {
      const created = await ctrl.createDocumentFromText(text, quickPasteFolder ?? undefined);
      if (created) {
        setOverlay({ type: "workspace", itemId: created.id, initialMode: openMode });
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

  // Full-screen edge-swipe BackHandler stack with 2-second double-back exit confirmation
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (quickPasteFolder !== null) {
        setQuickPasteFolder(null);
        return true;
      }
      if (overlay.type === "workspace") {
        if (workspaceModeRef.current === "edit" && workspaceDirtyRef.current) {
          Alert.alert("未保存的修改", "当前笔记有未保存内容，确定直接退出吗？", [
            { text: "继续编辑", style: "cancel" },
            {
              text: "放弃并返回",
              style: "destructive",
              onPress: () => {
                workspaceDirtyRef.current = false;
                setOverlay({ type: "none" });
              }
            }
          ]);
          return true;
        }
        setOverlay({ type: "none" });
        return true;
      }
      if (overlay.type === "audioPlayer") {
        setOverlay({ type: "none" });
        return true;
      }
      if (tab === "files" && browserPath && browserPath !== ctrl.rootFolderPath) {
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
        return false; // allow system exit on second back press
      }
      lastBackPressRef.current = now;
      const tip = "再滑一次返回退出 Local AI MD Reader";
      ctrl.showToast(tip, 1900);
      if (Platform.OS === "android") {
        ToastAndroid.show(tip, ToastAndroid.SHORT);
      }
      return true;
    });
    return () => sub.remove();
  }, [quickPasteFolder, overlay, tab, browserPath, ctrl]);

  const workspaceItem =
    overlay.type === "workspace"
      ? ctrl.items.find((i) => i.id === overlay.itemId) ?? null
      : null;

  const workspaceSpeechDoc = useMemo(() => {
    return ctrl.getSpeechDocument(workspaceItem);
  }, [ctrl, workspaceItem]);

  const activePlaybackItem = useMemo(() => {
    if (!ctrl.playback.activeItemId) return null;
    return ctrl.items.find((i) => i.id === ctrl.playback.activeItemId) ?? null;
  }, [ctrl.items, ctrl.playback.activeItemId]);

  const activePlaybackSpeechDoc = useMemo(() => {
    return ctrl.getSpeechDocument(activePlaybackItem);
  }, [ctrl, activePlaybackItem]);

  if (!ctrl.booted) {
    return (
      <SafeAreaView style={[styles.bootContainer, { backgroundColor: palette.bg }]}>
        <StatusBar style={ctrl.settings.readingTheme === "dark" ? "light" : "dark"} />
        <Image source={APP_ICON} style={styles.bootIcon} />
        <ActivityIndicator size="small" color={palette.accent} />
        <Text style={[styles.bootText, { color: palette.textSecondary }]}>
          正在启动 Local AI MD Reader...
        </Text>
      </SafeAreaView>
    );
  }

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
          palette={palette}
          readingTheme={ctrl.settings.readingTheme}
          fontSize={ctrl.settings.fontSize}
          lineHeight={ctrl.settings.lineHeight}
          tapToPlay={ctrl.settings.policy.tapParagraphToPlay}
          onBack={() => setOverlay({ type: "none" })}
          onModeChanged={(m) => ctrl.markOpened(workspaceItem.id, m)}
          onReadProgressChange={(idx, total) =>
            ctrl.updateReadProgress(workspaceItem.id, idx, total)
          }
          onSave={(content, force) => ctrl.saveDocument(workspaceItem.id, content, force)}
          onSaveAsCopy={async (content) => {
            const copy = await ctrl.createDocumentFromText(
              content,
              workspaceItem.folderPath,
              `${workspaceItem.title}（副本）`
            );
            if (copy) {
              setOverlay({ type: "workspace", itemId: copy.id, initialMode: "edit" });
              ctrl.showToast("已另存为新副本，双方改动均已保留");
            }
          }}
          onPlayFromSegment={(segIdx, content) =>
            ctrl.jumpToSegment(workspaceItem.id, segIdx, content)
          }
          onTogglePlay={ctrl.togglePlayPause}
          onStepSegment={ctrl.stepSegment}
          onCycleSpeed={ctrl.setPlaybackSpeed}
          onOpenImmersiveAudio={() => setOverlay({ type: "audioPlayer" })}
          onChangeTheme={ctrl.setReadingTheme}
          onChangeTypography={ctrl.setTypography}
          onDirtyChange={(dirty, m) => {
            workspaceDirtyRef.current = dirty;
            workspaceModeRef.current = m;
          }}
        />
      ) : overlay.type === "audioPlayer" ? (
        <AudioPlayerScreen
          playback={ctrl.playback}
          currentSegmentText={ctrl.telemetry?.currentSegmentText ?? ""}
          totalChars={ctrl.telemetry?.totalChars ?? activePlaybackItem?.charCount ?? 0}
          toc={activePlaybackSpeechDoc?.headings ?? []}
          activeVoiceId={ctrl.settings.activeVoiceId}
          sleepTimerMode={ctrl.telemetry?.sleepTimerMode ?? "off"}
          sleepTimerRemainingMs={ctrl.telemetry?.sleepTimerRemainingMs ?? 0}
          lastSleepTimerMinutes={ctrl.settings.lastSleepTimerMinutes}
          showSubtitle={ctrl.settings.pureListenShowSubtitle}
          readingTheme={ctrl.settings.readingTheme}
          palette={palette}
          onCollapse={() => setOverlay({ type: "none" })}
          onOpenSourceText={() => {
            if (ctrl.playback.activeItemId && ctrl.playback.activeItemKind === "markdown") {
              setOverlay({
                type: "workspace",
                itemId: ctrl.playback.activeItemId,
                initialMode: "voice"
              });
            }
          }}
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
          onSetSleepTimer={ctrl.setSleepTimer}
          onToggleSubtitle={ctrl.togglePureListenSubtitle}
          onToggleTheme={() =>
            ctrl.setReadingTheme(ctrl.settings.readingTheme === "dark" ? "light" : "dark")
          }
        />
      ) : (
        <View style={styles.mainShell}>
          <View style={styles.tabBody}>
            {tab === "library" && (
              <LibraryScreen
                items={ctrl.items}
                palette={palette}
                safBound={Boolean(ctrl.safTreeUri)}
                safRootName={ctrl.safRootName}
                onBindSaf={() => void ctrl.pickDefaultDirectory()}
                onOpenDocument={(id, m) => void openDocument(id, m)}
                onOpenAudio={(id) => void openExternalAudio(id)}
                onOpenQuickPaste={() => setQuickPasteFolder(ctrl.rootFolderPath)}
                onCreateBlankDoc={() => void handleCreateBlankDoc(ctrl.rootFolderPath)}
                onImportAudio={() => void handleImportAudio()}
                onDeleteItem={(id) => void ctrl.deleteItem(id)}
              />
            )}

            {tab === "files" && (
              <FileBrowserScreen
                folders={ctrl.folders}
                items={ctrl.items}
                currentPath={browserPath}
                rootFolderPath={ctrl.rootFolderPath}
                safBound={Boolean(ctrl.safTreeUri)}
                safRootName={ctrl.safRootName}
                safScanning={ctrl.safScanning}
                safPermissionLost={ctrl.safPermissionLost}
                lastScanMs={ctrl.safScan?.scanDurationMs}
                palette={palette}
                onChangePath={setBrowserPath}
                onPickDirectory={() => void ctrl.pickDefaultDirectory()}
                onRefreshDirectory={() => void ctrl.refreshSafDirectory()}
                onCreateFolder={(parent, name) => void ctrl.createFolder(parent, name)}
                onCreateBlankDoc={(folder) => void handleCreateBlankDoc(folder)}
                onOpenQuickPaste={(folder) => setQuickPasteFolder(folder)}
                onImportAudio={() => void handleImportAudio()}
                onOpenDocument={(id, m) => void openDocument(id, m)}
                onOpenAudio={(id) => void openExternalAudio(id)}
                onDeleteItem={(id) => void ctrl.deleteItem(id)}
              />
            )}

            {tab === "settings" && (
              <SettingsScreen
                settings={ctrl.settings}
                voiceModels={ctrl.voiceModels}
                telemetry={ctrl.telemetry}
                customPronunciations={ctrl.customPronunciations}
                wordAudioEntries={ctrl.wordAudioEntries}
                safBound={Boolean(ctrl.safTreeUri)}
                safRootName={ctrl.safRootName}
                selfCheckText={ctrl.selfCheckText}
                palette={palette}
                onSelectModel={(id) => void ctrl.selectModel(id)}
                onSelectVoice={ctrl.selectVoice}
                onPreviewVoice={(txt) => void ctrl.previewVoice(txt)}
                onSaveCustomPronunciation={ctrl.saveCustomPronunciation}
                onToggleCustomPronunciation={(id, en) => void ctrl.toggleCustomPronunciation(id, en)}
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

          {/* Persistent MiniPlayer above bottom 3-tab bar -> always opens Pure-Listen screen */}
          <MiniPlayer
            playback={ctrl.playback}
            sleepTimerMode={ctrl.telemetry?.sleepTimerMode ?? "off"}
            sleepTimerRemainingMs={ctrl.telemetry?.sleepTimerRemainingMs ?? 0}
            palette={palette}
            onExpand={() => setOverlay({ type: "audioPlayer" })}
            onTogglePlay={ctrl.togglePlayPause}
            onClose={ctrl.stopPlayback}
          />

          {/* Bottom 3-Tab Navigation */}
          <View
            style={[
              styles.bottomNav,
              {
                backgroundColor: palette.surface,
                borderTopColor: palette.border
              }
            ]}
          >
            {(
              [
                { id: "library", icon: "▤", label: "资料库" },
                { id: "files", icon: "◫", label: "文件" },
                { id: "settings", icon: "⚙", label: "设置" }
              ] as { id: MainTab; icon: string; label: string }[]
            ).map((item) => {
              const active = tab === item.id;
              return (
                <Pressable
                  key={item.id}
                  onPress={() => setTab(item.id)}
                  style={styles.navItem}
                >
                  <Text
                    style={[
                      styles.navIcon,
                      { color: active ? palette.accent : palette.textMuted }
                    ]}
                  >
                    {item.icon}
                  </Text>
                  <Text
                    style={[
                      styles.navLabel,
                      {
                        color: active ? palette.accent : palette.textMuted,
                        fontWeight: active ? "700" : "500"
                      }
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Quick Paste Modal */}
      <QuickPasteModal
        visible={quickPasteFolder !== null}
        targetFolderName={quickPasteFolder ?? ctrl.rootFolderPath}
        palette={palette}
        onClose={() => setQuickPasteFolder(null)}
        onCreate={(text, openMode) => void handleQuickPasteCreate(text, openMode)}
      />

      {/* Global Toast Banner */}
      {ctrl.toastMessage ? (
        <View pointerEvents="none" style={styles.toastWrap}>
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
    gap: 14
  },
  bootIcon: {
    width: 76,
    height: 76,
    borderRadius: 19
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
    gap: 2
  },
  navIcon: {
    fontSize: 18
  },
  navLabel: {
    fontSize: 11.5
  },
  toastWrap: {
    position: "absolute",
    top: 66,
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
