import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View
} from "react-native";
import { EnrichedMarkdownText, type MarkdownStyle } from "react-native-enriched-markdown";
import type {
  PlaybackSnapshot,
  ReadingTheme,
  SpeechDocument,
  SpeechSegment,
  WorkspaceMode
} from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { ConflictModal, TocSheet, TypographySheet } from "../components/Modals";
import {
  SPEED_PRESETS,
  type MobileReaderItem,
  type SaveDocumentResult
} from "../types";

interface DocumentWorkspaceScreenProps {
  item: MobileReaderItem;
  initialMode: WorkspaceMode;
  loadingContent: boolean;
  speechDoc: SpeechDocument | null;
  playback: PlaybackSnapshot;
  palette: ThemePalette;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  tapToPlay: "single" | "longpress";
  onBack: () => void;
  onModeChanged: (mode: WorkspaceMode) => void;
  onReadProgressChange: (segIdx: number, totalSegments: number) => void;
  onSave: (content: string, forceOverwrite: boolean) => Promise<SaveDocumentResult>;
  onSaveAsCopy: (content: string) => void;
  onPlayFromSegment: (segIdx: number, explicitContent?: string) => void;
  onTogglePlay: () => void;
  onStepSegment: (delta: number) => void;
  onCycleSpeed: (nextSpeed: number) => void;
  onOpenImmersiveAudio: () => void;
  onChangeTheme: (theme: ReadingTheme) => void;
  onChangeTypography: (fontSize: number, lineHeight: number) => void;
  onDirtyChange?: (dirty: boolean, currentMode: WorkspaceMode) => void;
}

export function DocumentWorkspaceScreen({
  item,
  initialMode,
  loadingContent,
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
  onDirtyChange
}: DocumentWorkspaceScreenProps) {
  const [mode, setMode] = useState<WorkspaceMode>(initialMode);
  const [draft, setDraft] = useState<string>(item.markdownContent ?? "");
  const [savedSnapshot, setSavedSnapshot] = useState<string>(item.markdownContent ?? "");
  const [saving, setSaving] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [typoOpen, setTypoOpen] = useState(false);

  const [autoFollow, setAutoFollow] = useState(true);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  const voiceListRef = useRef<FlatList<SpeechSegment>>(null);
  const isDirty = draft !== savedSnapshot;

  // Sync draft when SAF content finishes async load (only if user hasn't modified draft yet)
  useEffect(() => {
    if (item.markdownContent !== undefined && draft === savedSnapshot) {
      setDraft(item.markdownContent);
      setSavedSnapshot(item.markdownContent);
    }
  }, [item.id, item.markdownContent]);

  useEffect(() => {
    onDirtyChange?.(isDirty, mode);
  }, [isDirty, mode, onDirtyChange]);

  // Track IME keyboard height for Android 15-17 Edge-to-Edge focused editor
  useEffect(() => {
    const showEv = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEv = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s1 = Keyboard.addListener(showEv, (e) => setKeyboardHeight(e.endCoordinates?.height ?? 0));
    const s2 = Keyboard.addListener(hideEv, () => setKeyboardHeight(0));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, []);

  const isThisDocPlaying =
    playback.activeItemId === item.id && playback.activeItemKind === "markdown";
  const activeSegIdx = isThisDocPlaying
    ? playback.currentSegmentIndex
    : item.lastSegmentIndex ?? 0;

  // Auto-follow active segment in Voice Mode
  useEffect(() => {
    if (mode !== "voice" || !autoFollow || !speechDoc) return;
    if (activeSegIdx < 0 || activeSegIdx >= speechDoc.segments.length) return;
    const timer = setTimeout(() => {
      try {
        voiceListRef.current?.scrollToIndex({
          index: activeSegIdx,
          animated: true,
          viewPosition: 0.28
        });
      } catch {
        // handled by onScrollToIndexFailed
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [mode, autoFollow, activeSegIdx, speechDoc]);

  const markdownStyle: MarkdownStyle = useMemo(() => {
    const lhPx = Math.round(fontSize * lineHeight);
    return {
      paragraph: {
        fontSize,
        lineHeight: lhPx,
        color: palette.textPrimary,
        marginBottom: 12
      },
      h1: {
        fontSize: Math.round(fontSize * 1.45),
        lineHeight: Math.round(fontSize * 1.45 * 1.35),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 14,
        marginBottom: 10
      },
      h2: {
        fontSize: Math.round(fontSize * 1.25),
        lineHeight: Math.round(fontSize * 1.25 * 1.35),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 14,
        marginBottom: 8
      },
      h3: {
        fontSize: Math.round(fontSize * 1.12),
        lineHeight: Math.round(fontSize * 1.12 * 1.35),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 12,
        marginBottom: 6
      },
      list: {
        fontSize,
        lineHeight: lhPx,
        color: palette.textPrimary,
        bulletColor: palette.accent,
        markerColor: palette.accent,
        marginBottom: 10
      },
      blockquote: {
        fontSize,
        lineHeight: lhPx,
        color: palette.textSecondary,
        borderColor: palette.accent,
        borderWidth: 3,
        backgroundColor: palette.surfaceMuted,
        padding: 10,
        borderRadius: 8,
        marginBottom: 12
      },
      codeBlock: {
        fontSize: Math.max(12, fontSize - 2),
        lineHeight: Math.round(Math.max(12, fontSize - 2) * 1.5),
        color: palette.textPrimary,
        backgroundColor: palette.surfaceMuted,
        borderRadius: 10,
        padding: 12,
        marginBottom: 12
      },
      code: {
        color: palette.accent,
        backgroundColor: palette.accentSoft
      },
      link: {
        color: palette.accent
      },
      thematicBreak: {
        color: palette.border
      }
    };
  }, [fontSize, lineHeight, palette]);

  const handleSavePress = async (forceOverwrite = false) => {
    setSaving(true);
    try {
      const res = await onSave(draft, forceOverwrite);
      if (res.conflict) {
        setConflictOpen(true);
        return;
      }
      if (res.ok) {
        setSavedSnapshot(draft);
        setConflictOpen(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const switchMode = (nextMode: WorkspaceMode) => {
    if (mode === "edit" && nextMode !== "edit") {
      Keyboard.dismiss();
    }
    setMode(nextMode);
    onModeChanged(nextMode);
    if (nextMode === "voice") {
      setAutoFollow(true);
      if (!isThisDocPlaying) {
        onPlayFromSegment(item.lastSegmentIndex ?? 0, draft);
      }
    }
  };

  const handleBackPress = () => {
    if (mode === "edit" && isDirty) {
      Alert.alert("未保存的修改", "当前编辑内容尚未保存，是否先保存？", [
        { text: "继续编辑", style: "cancel" },
        {
          text: "放弃修改",
          style: "destructive",
          onPress: () => {
            setDraft(savedSnapshot);
            onBack();
          }
        },
        {
          text: "保存并退出",
          onPress: async () => {
            const res = await onSave(draft, false);
            if (res.conflict) {
              setConflictOpen(true);
            } else if (res.ok) {
              setSavedSnapshot(draft);
              onBack();
            }
          }
        }
      ]);
      return;
    }
    onBack();
  };

  const cycleNextSpeed = () => {
    const cur = playback.playbackSpeed || 1.25;
    const idx = SPEED_PRESETS.findIndex((s) => Math.abs(s - cur) < 0.05);
    const next = SPEED_PRESETS[(idx + 1) % SPEED_PRESETS.length] ?? 1.25;
    onCycleSpeed(next);
  };

  const handleHeadingSelect = (segIdx: number) => {
    if (mode === "voice") {
      setAutoFollow(true);
      onPlayFromSegment(segIdx, draft);
      try {
        voiceListRef.current?.scrollToIndex({ index: segIdx, animated: true, viewPosition: 0.2 });
      } catch {
        // ignore
      }
    } else {
      onReadProgressChange(segIdx, speechDoc?.segments.length ?? 0);
      // Switch to voice mode at that heading if user wants precise jump, or stay in read
      setMode("voice");
      onModeChanged("voice");
      setAutoFollow(true);
      onPlayFromSegment(segIdx, draft);
    }
  };

  // --- Dedicated Full-Height IME-Safe Edit Mode ---
  if (mode === "edit") {
    return (
      <View
        style={[
          styles.container,
          { backgroundColor: palette.bg, paddingBottom: keyboardHeight }
        ]}
      >
        <View
          style={[
            styles.editTopBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
          <Pressable
            onPress={() => switchMode("read")}
            style={[styles.topPillBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.topPillText, { color: palette.textPrimary }]}>← 预览</Text>
          </Pressable>

          <View style={styles.editTitleWrap}>
            <Text numberOfLines={1} style={[styles.editTitle, { color: palette.textPrimary }]}>
              {item.title}
              {isDirty ? " ●" : ""}
            </Text>
            <Text style={[styles.editMeta, { color: palette.textMuted }]}>
              {draft.length.toLocaleString()} 字 · {isDirty ? "未保存" : "已同步"}
            </Text>
          </View>

          <Pressable
            disabled={saving}
            onPress={() => void handleSavePress(false)}
            style={[
              styles.saveBtn,
              {
                backgroundColor: isDirty ? palette.accent : palette.surfaceMuted,
                opacity: saving ? 0.6 : 1
              }
            ]}
          >
            <Text
              style={[
                styles.saveBtnText,
                { color: isDirty ? "#FFFFFF" : palette.textSecondary }
              ]}
            >
              {saving ? "保存中" : "保存"}
            </Text>
          </Pressable>
        </View>

        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline
          textAlignVertical="top"
          placeholder="开始输入 Markdown 内容..."
          placeholderTextColor={palette.textMuted}
          scrollEnabled
          style={[
            styles.editorInput,
            {
              backgroundColor: palette.bg,
              color: palette.textPrimary,
              fontSize: Math.max(14, fontSize - 1),
              lineHeight: Math.round(Math.max(14, fontSize - 1) * 1.65)
            }
          ]}
        />

        <ConflictModal
          visible={conflictOpen}
          fileName={item.fileName}
          palette={palette}
          onCancel={() => setConflictOpen(false)}
          onSaveAsCopy={() => {
            setConflictOpen(false);
            onSaveAsCopy(draft);
          }}
          onForceOverwrite={() => void handleSavePress(true)}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Unified Top Bar (Back + 3-Mode Segmented Control + TOC / Typography) */}
      <View
        style={[
          styles.topBar,
          { backgroundColor: palette.surface, borderBottomColor: palette.border }
        ]}
      >
        <Pressable onPress={handleBackPress} hitSlop={10} style={styles.backBtn}>
          <Text style={[styles.backBtnText, { color: palette.textPrimary }]}>‹</Text>
        </Pressable>

        <View style={[styles.modeSwitch, { backgroundColor: palette.surfaceMuted }]}>
          {(
            [
              { id: "edit", label: "编辑" },
              { id: "read", label: "阅读" },
              { id: "voice", label: "语音" }
            ] as { id: WorkspaceMode; label: string }[]
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <Pressable
                key={tab.id}
                onPress={() => switchMode(tab.id)}
                style={[
                  styles.modeTab,
                  active && { backgroundColor: palette.surface, elevation: 1 }
                ]}
              >
                <Text
                  style={[
                    styles.modeTabText,
                    {
                      color: active ? palette.accent : palette.textSecondary,
                      fontWeight: active ? "700" : "600"
                    }
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.topTools}>
          <Pressable
            onPress={() => setTocOpen(true)}
            hitSlop={6}
            style={[styles.toolBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.toolBtnText, { color: palette.textPrimary }]}>目录</Text>
          </Pressable>
          <Pressable
            onPress={() => setTypoOpen(true)}
            hitSlop={6}
            style={[styles.toolBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.toolBtnText, { color: palette.textPrimary }]}>Aa</Text>
          </Pressable>
        </View>
      </View>

      {loadingContent ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={palette.accent} />
          <Text style={[styles.loadingText, { color: palette.textMuted }]}>正在读取本地文档...</Text>
        </View>
      ) : mode === "read" ? (
        /* --- READ MODE: Native EnrichedMarkdownText + RaTeX --- */
        <View style={{ flex: 1 }}>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.readScrollContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={[styles.docHeaderMeta, { color: palette.textMuted }]}>
              {item.fileName} · {draft.length.toLocaleString()} 字
              {isDirty ? " · 有未保存改动" : ""}
            </Text>

            <EnrichedMarkdownText markdown={draft || "（空白文档，点击顶部「编辑」开始输入）"} markdownStyle={markdownStyle} />
          </ScrollView>

          <Pressable
            onPress={() => switchMode("voice")}
            style={[styles.floatingVoiceBtn, { backgroundColor: palette.accent }]}
          >
            <Text style={styles.floatingVoiceBtnText}>
              {isThisDocPlaying && playback.isPlaying ? "◉ 回到语音听读" : "▶ 开始语音听读"}
            </Text>
          </Pressable>
        </View>
      ) : (
        /* --- VOICE MODE: Synchronized Paragraph FlatList + Live Highlight --- */
        <View style={{ flex: 1 }}>
          {/* Subtle status banner */}
          <View
            style={[
              styles.voiceInfoStrip,
              { backgroundColor: palette.surface, borderBottomColor: palette.border }
            ]}
          >
            <Text numberOfLines={1} style={[styles.voiceInfoText, { color: palette.textSecondary }]}>
              {isThisDocPlaying
                ? `第 ${activeSegIdx + 1} / ${Math.max(1, speechDoc?.segments.length ?? 0)} 段 · 滑动窗口已预取 ${playback.windowBufferedCount} 段 · 点击任意段落跳播`
                : `共 ${speechDoc?.segments.length ?? 0} 个语义段 · 点击任意段落立即开始离线朗读`}
            </Text>
          </View>

          <FlatList
            ref={voiceListRef}
            data={speechDoc?.segments ?? []}
            keyExtractor={(seg) => seg.id}
            contentContainerStyle={styles.voiceListContent}
            showsVerticalScrollIndicator={false}
            onScrollBeginDrag={() => setAutoFollow(false)}
            onScrollToIndexFailed={(info) => {
              voiceListRef.current?.scrollToOffset({
                offset: info.averageItemLength * info.index,
                animated: true
              });
            }}
            renderItem={({ item: seg }) => {
              const active = seg.index === activeSegIdx && isThisDocPlaying;
              const isHeading = seg.kind === "heading";
              const isCode = seg.kind === "code";
              const isQuote = seg.kind === "blockquote";
              const isHr = seg.kind === "hr";

              if (isHr) {
                return (
                  <View style={[styles.hrLine, { backgroundColor: palette.border }]} />
                );
              }

              const triggerPlay = () => {
                if (!seg.speakable) return;
                setAutoFollow(true);
                onPlayFromSegment(seg.index, draft);
              };

              return (
                <Pressable
                  onPress={tapToPlay === "single" ? triggerPlay : undefined}
                  onLongPress={tapToPlay === "longpress" ? triggerPlay : undefined}
                  style={[
                    styles.segCard,
                    active
                      ? {
                          backgroundColor: palette.accentHighlightBg,
                          borderColor: palette.accentHighlightBorder,
                          borderLeftWidth: 3.5
                        }
                      : {
                          backgroundColor: isCode
                            ? palette.surfaceMuted
                            : isQuote
                              ? palette.surface
                              : "transparent",
                          borderColor: isQuote ? palette.border : "transparent",
                          borderLeftWidth: isQuote ? 3 : 0
                        }
                  ]}
                >
                  {active && (
                    <Text style={[styles.activeBadge, { color: palette.accent }]}>
                      {playback.isBuffering
                        ? "● 正在离线合成..."
                        : playback.isPlaying
                          ? "◉ 正在朗读"
                          : "❚❚ 已暂停"}
                    </Text>
                  )}
                  <Text
                    style={[
                      styles.segText,
                      {
                        color: active
                          ? palette.textPrimary
                          : isCode
                            ? palette.textSecondary
                            : palette.textPrimary,
                        fontSize: isHeading
                          ? Math.round(fontSize * (seg.headingLevel === 1 ? 1.32 : 1.16))
                          : isCode
                            ? Math.max(12.5, fontSize - 2)
                            : fontSize,
                        lineHeight: Math.round(
                          (isHeading ? fontSize * 1.2 : fontSize) * lineHeight
                        ),
                        fontWeight: isHeading ? "800" : "400"
                      }
                    ]}
                  >
                    {seg.rawMarkdown.replace(/^#{1,6}\s+/, "")}
                  </Text>
                </Pressable>
              );
            }}
          />

          {/* Re-center pill when user scrolled away manually */}
          {!autoFollow && isThisDocPlaying && (
            <Pressable
              onPress={() => {
                setAutoFollow(true);
                try {
                  voiceListRef.current?.scrollToIndex({
                    index: activeSegIdx,
                    animated: true,
                    viewPosition: 0.28
                  });
                } catch {
                  // ignore
                }
              }}
              style={[styles.recenterBtn, { backgroundColor: palette.accentDark }]}
            >
              <Text style={styles.recenterBtnText}>↑ 回到当前朗读（第 {activeSegIdx + 1} 段）</Text>
            </Pressable>
          )}

          {/* Bottom Voice Control Dock */}
          <View
            style={[
              styles.voiceDock,
              { backgroundColor: palette.surface, borderTopColor: palette.border }
            ]}
          >
            <Pressable
              onPress={cycleNextSpeed}
              style={[styles.dockChip, { backgroundColor: palette.surfaceMuted }]}
            >
              <Text style={[styles.dockChipText, { color: palette.textPrimary }]}>
                {(playback.playbackSpeed || 1.25).toFixed(2).replace(/\.00$/, ".0")}x
              </Text>
            </Pressable>

            <View style={styles.dockCenterControls}>
              <Pressable
                onPress={() => onStepSegment(-1)}
                style={[styles.dockIconBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.dockIconText, { color: palette.textPrimary }]}>⏮</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  if (isThisDocPlaying) onTogglePlay();
                  else onPlayFromSegment(activeSegIdx, draft);
                }}
                style={[styles.dockPlayBtn, { backgroundColor: palette.accent }]}
              >
                {isThisDocPlaying && playback.isBuffering ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.dockPlayText}>
                    {isThisDocPlaying && playback.isPlaying ? "❚❚" : "▶"}
                  </Text>
                )}
              </Pressable>

              <Pressable
                onPress={() => onStepSegment(1)}
                style={[styles.dockIconBtn, { backgroundColor: palette.surfaceMuted }]}
              >
                <Text style={[styles.dockIconText, { color: palette.textPrimary }]}>⏭</Text>
              </Pressable>
            </View>

            <Pressable
              onPress={onOpenImmersiveAudio}
              style={[styles.dockChip, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={[styles.dockChipText, { color: palette.accent }]}>全屏</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Sheets */}
      <TocSheet
        visible={tocOpen}
        headings={speechDoc?.headings ?? []}
        activeSegmentIndex={activeSegIdx}
        palette={palette}
        onClose={() => setTocOpen(false)}
        onSelectHeading={handleHeadingSelect}
      />

      <TypographySheet
        visible={typoOpen}
        readingTheme={readingTheme}
        fontSize={fontSize}
        lineHeight={lineHeight}
        palette={palette}
        onClose={() => setTypoOpen(false)}
        onChangeTheme={onChangeTheme}
        onChangeTypography={onChangeTypography}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  topBar: {
    height: 54,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center"
  },
  backBtnText: {
    fontSize: 28,
    lineHeight: 30,
    fontWeight: "500"
  },
  modeSwitch: {
    flexDirection: "row",
    borderRadius: 11,
    padding: 3,
    gap: 2
  },
  modeTab: {
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: 9
  },
  modeTabText: {
    fontSize: 13
  },
  topTools: {
    flexDirection: "row",
    gap: 6
  },
  toolBtn: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center"
  },
  toolBtnText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  editTopBar: {
    height: 54,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10
  },
  topPillBtn: {
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  topPillText: {
    fontSize: 13,
    fontWeight: "600"
  },
  editTitleWrap: {
    flex: 1,
    alignItems: "center"
  },
  editTitle: {
    fontSize: 14,
    fontWeight: "700"
  },
  editMeta: {
    fontSize: 11,
    marginTop: 1
  },
  saveBtn: {
    height: 34,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: "700"
  },
  editorInput: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 24
  },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10
  },
  loadingText: {
    fontSize: 13.5
  },
  readScrollContent: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 92
  },
  docHeaderMeta: {
    fontSize: 12,
    marginBottom: 14
  },
  floatingVoiceBtn: {
    position: "absolute",
    right: 18,
    bottom: 22,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4
  },
  floatingVoiceBtnText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    fontWeight: "700"
  },
  voiceInfoStrip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  voiceInfoText: {
    fontSize: 12
  },
  voiceListContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 96
  },
  segCard: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6
  },
  activeBadge: {
    fontSize: 11.5,
    fontWeight: "700",
    marginBottom: 4
  },
  segText: {},
  hrLine: {
    height: 1,
    marginVertical: 14
  },
  recenterBtn: {
    position: "absolute",
    alignSelf: "center",
    bottom: 84,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 99,
    elevation: 4
  },
  recenterBtnText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "700"
  },
  voiceDock: {
    height: 68,
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  dockChip: {
    height: 36,
    minWidth: 56,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center"
  },
  dockChipText: {
    fontSize: 13,
    fontWeight: "700"
  },
  dockCenterControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14
  },
  dockIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center"
  },
  dockIconText: {
    fontSize: 16
  },
  dockPlayBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center"
  },
  dockPlayText: {
    color: "#FFFFFF",
    fontSize: 17,
    fontWeight: "700"
  }
});
