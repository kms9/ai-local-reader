import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  PanResponder,
  Platform,
  Pressable,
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
import type { SleepTimerMode, WordAudioCacheEntry } from "local-media-tts";
import { AppIcon } from "../components/AppIcons";
import { MiniPlayer } from "../components/MiniPlayer";
import { ConflictModal, TocSheet, TypographySheet } from "../components/Modals";
import { extractEnglishTokens, WordFixSheet } from "../components/WordFixSheet";
import type { MobileReaderItem, SaveDocumentResult } from "../types";

interface DocumentWorkspaceScreenProps {
  item: MobileReaderItem;
  initialMode: WorkspaceMode;
  loadingContent: boolean;
  speechDoc: SpeechDocument | null;
  playback: PlaybackSnapshot;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingMs: number;
  wordAudioEntries: WordAudioCacheEntry[];
  palette: ThemePalette;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  tapToPlay: "single" | "longpress";
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  onBack: () => void;
  onModeChanged: (mode: WorkspaceMode) => void;
  onReadProgressChange: (segIdx: number, totalSegments: number) => void;
  onSave: (content: string, forceOverwrite: boolean) => Promise<SaveDocumentResult>;
  onSaveAsCopy: (content: string) => void;
  onReadClipboard: () => string;
  onPlayFromSegment: (segIdx: number, explicitContent?: string) => void;
  onTogglePlay: () => void;
  onStopPlayback: () => void;
  onOpenImmersiveAudio: () => void;
  onStartImmersiveFromSegment: (segIdx: number, explicitContent?: string) => void;
  onChangeTheme: (theme: ReadingTheme) => void;
  onChangeTypography: (fontSize: number, lineHeight: number) => void;
  onAuditionWord: (wordOrFileName: string) => void;
  onFixWord: (word: string, spokenPrompt: string, replayCurrent: boolean) => Promise<boolean>;
  onDirtyChange?: (dirty: boolean, currentMode: WorkspaceMode) => void;
}

/**
 * Immersive Document Workspace:
 * - Pure Reading by default (WeChat-Read style chrome-less canvas; silent scroll breakpoint;
 *   swipe up from bottom footer or edge-swipe back to reveal menu).
 * - Tap any paragraph (or menu "听读") to start live voice-text sync highlighting + inline
 *   pronunciation fix, paired with the exact same compact MiniPlayer (with close "×") used on 资料.
 * - Dedicated full-height IME-safe plain-text editor when entering Edit mode.
 */
export function DocumentWorkspaceScreen({
  item,
  initialMode,
  loadingContent,
  speechDoc,
  playback,
  sleepTimerMode,
  sleepTimerRemainingMs,
  wordAudioEntries,
  palette,
  readingTheme,
  fontSize,
  lineHeight,
  tapToPlay,
  menuOpen,
  onMenuOpenChange,
  onBack,
  onModeChanged,
  onReadProgressChange,
  onSave,
  onSaveAsCopy,
  onReadClipboard,
  onPlayFromSegment,
  onTogglePlay,
  onStopPlayback,
  onOpenImmersiveAudio,
  onStartImmersiveFromSegment,
  onChangeTheme,
  onChangeTypography,
  onAuditionWord,
  onFixWord,
  onDirtyChange
}: DocumentWorkspaceScreenProps) {
  const [editing, setEditing] = useState(initialMode === "edit");
  const [draft, setDraft] = useState<string>(item.markdownContent ?? "");
  const [savedSnapshot, setSavedSnapshot] = useState<string>(item.markdownContent ?? "");
  const [saving, setSaving] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [typoOpen, setTypoOpen] = useState(false);
  const [wordFixSentence, setWordFixSentence] = useState<string | null>(null);

  const [autoFollow, setAutoFollow] = useState(true);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [editorSelection, setEditorSelection] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0
  });
  const [editorInitKey, setEditorInitKey] = useState(0);
  const [viewportSegIdx, setViewportSegIdx] = useState<number>(0);

  const listRef = useRef<FlatList<SpeechSegment>>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didInitialScrollRef = useRef(false);
  const userScrolledRef = useRef(false);
  const lastReadPersistRef = useRef(0);
  const isDirty = draft !== savedSnapshot;

  // Sync draft when SAF content finishes async load
  useEffect(() => {
    if (item.markdownContent !== undefined && draft === savedSnapshot) {
      setDraft(item.markdownContent);
      setSavedSnapshot(item.markdownContent);
    }
  }, [item.id, item.markdownContent]);

  useEffect(() => {
    onDirtyChange?.(isDirty, editing ? "edit" : "read");
  }, [isDirty, editing, onDirtyChange]);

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

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const isThisDocPlaying =
    playback.activeItemId === item.id && playback.activeItemKind === "markdown";
  const hasAnyActivePlayback = Boolean(
    playback.activeItemId || playback.isPlaying || playback.isBuffering || playback.activeTitle
  );

  // Silent breakpoint calculation (NEVER rendered as a flashing badge during quiet reading)
  const readIdx = item.lastReadSegmentIndex ?? 0;
  const listenIdx = item.lastSegmentIndex ?? 0;
  const savedBreakpointIdx =
    readIdx > 0 && listenIdx > 0
      ? (item.lastListenedAt ?? 0) >= (item.lastOpenedAt ?? 0)
        ? listenIdx
        : readIdx
      : Math.max(readIdx, listenIdx);

  const activeSegIdx = isThisDocPlaying
    ? playback.currentSegmentIndex
    : userScrolledRef.current
      ? viewportSegIdx
      : savedBreakpointIdx;

  // Reliable jump-scroll that survives unmeasured variable-height FlatList items
  const scrollToSegmentSafely = useCallback(
    (targetIdx: number, animated = true) => {
      const total = speechDoc?.segments.length ?? 0;
      if (total === 0 || targetIdx < 0 || targetIdx >= total) return;
      try {
        listRef.current?.scrollToIndex({
          index: targetIdx,
          animated,
          viewPosition: 0.28
        });
      } catch {
        // fallback handled by onScrollToIndexFailed
      }
    },
    [speechDoc]
  );

  // Silently restore saved breakpoint once on open (no visual highlight unless actually playing)
  useEffect(() => {
    if (editing || !speechDoc || didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    const target = isThisDocPlaying ? playback.currentSegmentIndex : savedBreakpointIdx;
    setViewportSegIdx(target);
    if (target > 0) {
      const timer = setTimeout(() => {
        scrollToSegmentSafely(target, false);
      }, 120);
      return () => clearTimeout(timer);
    }
  }, [
    editing,
    speechDoc,
    isThisDocPlaying,
    playback.currentSegmentIndex,
    savedBreakpointIdx,
    scrollToSegmentSafely
  ]);

  // Auto-follow active segment ONLY while actively listening to this doc
  useEffect(() => {
    if (editing || !autoFollow || !speechDoc || !isThisDocPlaying) return;
    const timer = setTimeout(() => {
      scrollToSegmentSafely(playback.currentSegmentIndex, true);
    }, 100);
    return () => clearTimeout(timer);
  }, [editing, autoFollow, playback.currentSegmentIndex, speechDoc, isThisDocPlaying, scrollToSegmentSafely]);

  // Silent background viewport tracker (persists reading position without flashing any UI tag)
  const isThisDocPlayingRef = useRef(isThisDocPlaying);
  isThisDocPlayingRef.current = isThisDocPlaying;
  const totalSegsRef = useRef(0);
  totalSegsRef.current = speechDoc?.segments.length ?? 0;
  const onReadProgressRef = useRef(onReadProgressChange);
  onReadProgressRef.current = onReadProgressChange;

  const viewabilityConfigRef = useRef({
    itemVisiblePercentThreshold: 40,
    minimumViewTime: 350
  });
  const onViewableItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: Array<{ index?: number | null }> }) => {
      if (isThisDocPlayingRef.current || !userScrolledRef.current) return;
      const total = totalSegsRef.current;
      if (total === 0 || viewableItems.length === 0) return;
      const first = viewableItems[0];
      const idx = typeof first?.index === "number" ? first.index : -1;
      if (idx < 0) return;
      setViewportSegIdx(idx);
      const now = Date.now();
      if (now - lastReadPersistRef.current < 1500) return;
      lastReadPersistRef.current = now;
      onReadProgressRef.current(idx, total);
    }
  );

  // WeChat-Read style Swipe-Up gesture on bottom handle/footer to reveal toolbar menu
  const onMenuOpenChangeRef = useRef(onMenuOpenChange);
  onMenuOpenChangeRef.current = onMenuOpenChange;
  const swipeUpMenuPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) =>
        g.dy < -12 && Math.abs(g.dy) > Math.abs(g.dx) * 1.2,
      onPanResponderRelease: (_, g) => {
        if (g.dy < -24 || g.vy < -0.35) {
          onMenuOpenChangeRef.current(true);
        }
      }
    })
  ).current;

  const markdownStyle: MarkdownStyle = useMemo(() => {
    const lhPx = Math.round(fontSize * lineHeight);
    return {
      paragraph: {
        fontSize,
        lineHeight: lhPx,
        color: palette.textPrimary,
        marginBottom: 0
      },
      h1: {
        fontSize: Math.round(fontSize * 1.4),
        lineHeight: Math.round(fontSize * 1.4 * 1.32),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 6,
        marginBottom: 2
      },
      h2: {
        fontSize: Math.round(fontSize * 1.24),
        lineHeight: Math.round(fontSize * 1.24 * 1.32),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 6,
        marginBottom: 2
      },
      h3: {
        fontSize: Math.round(fontSize * 1.12),
        lineHeight: Math.round(fontSize * 1.12 * 1.32),
        fontWeight: "700",
        color: palette.textPrimary,
        marginTop: 4,
        marginBottom: 2
      },
      list: {
        fontSize,
        lineHeight: lhPx,
        color: palette.textPrimary,
        bulletColor: palette.accent,
        markerColor: palette.accent,
        marginBottom: 0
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
        marginBottom: 0
      },
      codeBlock: {
        fontSize: Math.max(12, fontSize - 2),
        lineHeight: Math.round(Math.max(12, fontSize - 2) * 1.48),
        color: palette.textPrimary,
        backgroundColor: palette.surfaceMuted,
        borderRadius: 10,
        padding: 10,
        marginBottom: 0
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
        return false;
      }
      if (res.ok) {
        setSavedSnapshot(draft);
        setConflictOpen(false);
        return true;
      }
      return false;
    } finally {
      setSaving(false);
    }
  };

  const enterEditMode = () => {
    onMenuOpenChange(false);
    setEditorSelection({ start: 0, end: 0 });
    setEditorInitKey((k) => k + 1);
    setEditing(true);
    onModeChanged("edit");
  };

  const exitEditMode = async () => {
    Keyboard.dismiss();
    if (isDirty) {
      const ok = await handleSavePress(false);
      if (!ok) return;
    }
    setEditing(false);
    onModeChanged(isThisDocPlaying ? "voice" : "read");
  };

  const handleBackPress = () => {
    if (editing && isDirty) {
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
            const ok = await handleSavePress(false);
            if (ok) onBack();
          }
        }
      ]);
      return;
    }
    onBack();
  };

  const handleHeadingSelect = (segIdx: number) => {
    setViewportSegIdx(segIdx);
    onReadProgressChange(segIdx, speechDoc?.segments.length ?? 0);
    if (isThisDocPlaying && playback.isPlaying) {
      setAutoFollow(true);
      onPlayFromSegment(segIdx, draft);
    } else {
      setAutoFollow(false);
    }
    scrollToSegmentSafely(segIdx, true);
  };

  const insertAtCursor = (snippet: string) => {
    const start = Math.max(0, Math.min(draft.length, editorSelection.start));
    const end = Math.max(start, Math.min(draft.length, editorSelection.end));
    const next = `${draft.slice(0, start)}${snippet}${draft.slice(end)}`;
    const nextPos = start + snippet.length;
    setDraft(next);
    setEditorSelection({ start: nextPos, end: nextPos });
  };

  // --- Mode 2: Dedicated Full-Height IME-Safe Edit Mode ---
  if (editing) {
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
            onPress={() => void exitEditMode()}
            style={[styles.topPillBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <AppIcon name="chevron-left" size={16} color={palette.textPrimary} />
            <Text style={[styles.topPillText, { color: palette.textPrimary }]}>完成</Text>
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
          key={`editor-${editorInitKey}`}
          value={draft}
          onChangeText={setDraft}
          selection={editorSelection}
          onSelectionChange={(e) => setEditorSelection(e.nativeEvent.selection)}
          multiline
          textAlignVertical="top"
          autoCorrect={false}
          spellCheck={false}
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

        <View
          style={[
            styles.editToolbar,
            { backgroundColor: palette.surface, borderTopColor: palette.border }
          ]}
        >
          <Pressable
            onPress={() => {
              const clip = onReadClipboard();
              if (clip) insertAtCursor(clip);
            }}
            style={[styles.editToolChip, { backgroundColor: palette.accentSoft }]}
          >
            <AppIcon name="clipboard" size={14} color={palette.accent} />
            <Text style={[styles.editToolText, { color: palette.accent }]}>粘贴</Text>
          </Pressable>

          <Pressable
            onPress={() => insertAtCursor("\n## ")}
            style={[styles.editToolChip, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.editToolText, { color: palette.textPrimary }]}>H 标题</Text>
          </Pressable>

          <Pressable
            onPress={() => insertAtCursor("****")}
            style={[styles.editToolChip, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.editToolText, { color: palette.textPrimary }]}>B 粗体</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setEditorSelection({ start: 0, end: 0 });
              setEditorInitKey((k) => k + 1);
            }}
            style={[styles.editToolChip, { backgroundColor: palette.surfaceMuted }]}
          >
            <AppIcon name="arrow-up" size={13} color={palette.textPrimary} />
            <Text style={[styles.editToolText, { color: palette.textPrimary }]}>回顶</Text>
          </Pressable>

          <Pressable
            onPress={() => Keyboard.dismiss()}
            style={[
              styles.editToolIconBtn,
              { backgroundColor: palette.surfaceMuted, marginLeft: "auto" }
            ]}
          >
            <AppIcon name="keyboard-down" size={16} color={palette.textSecondary} />
          </Pressable>
        </View>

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

  // --- Mode 1: Pure Immersive Reading + Live Voice Sync + Unified MiniPlayer ---
  const totalSegs = speechDoc?.segments.length ?? 0;

  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {loadingContent ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={palette.accent} />
          <Text style={[styles.loadingText, { color: palette.textMuted }]}>正在读取本地文档...</Text>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            ref={listRef}
            data={speechDoc?.segments ?? []}
            keyExtractor={(seg) => seg.id}
            contentContainerStyle={styles.segmentListContent}
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={false}
            windowSize={9}
            initialNumToRender={16}
            onScrollBeginDrag={() => {
              userScrolledRef.current = true;
              setAutoFollow(false);
              if (menuOpen) onMenuOpenChange(false);
            }}
            viewabilityConfig={viewabilityConfigRef.current}
            onViewableItemsChanged={onViewableItemsChangedRef.current}
            onScrollToIndexFailed={(info) => {
              const approx = info.averageItemLength * info.index;
              listRef.current?.scrollToOffset({ offset: approx, animated: false });
              if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
              retryTimerRef.current = setTimeout(() => {
                try {
                  listRef.current?.scrollToIndex({
                    index: info.index,
                    animated: true,
                    viewPosition: 0.28
                  });
                } catch {
                  // stay at approximate offset
                }
              }, 160);
            }}
            ListEmptyComponent={
              <View style={styles.emptyDocWrap}>
                <Text style={[styles.emptyDocText, { color: palette.textMuted }]}>
                  空白文档，上滑底部工具栏点「编辑」开始写作或粘贴。
                </Text>
              </View>
            }
            renderItem={({ item: seg }) => {
              // ONLY highlight while actively listening to this document — zero flashing during pure reading!
              const active = seg.index === playback.currentSegmentIndex && isThisDocPlaying;
              const isHr = seg.kind === "hr";

              if (isHr) {
                return <View style={[styles.hrLine, { backgroundColor: palette.border }]} />;
              }

              const triggerPlay = () => {
                if (menuOpen) {
                  onMenuOpenChange(false);
                  return;
                }
                if (!seg.speakable) return;
                setAutoFollow(true);
                onPlayFromSegment(seg.index, draft);
              };

              const engTokens = extractEnglishTokens(seg.spokenText);
              const handleLongPress = () => {
                if (tapToPlay === "longpress") {
                  triggerPlay();
                } else if (engTokens.length > 0) {
                  setWordFixSentence(seg.spokenText);
                }
              };

              return (
                <Pressable
                  onPress={tapToPlay === "single" ? triggerPlay : menuOpen ? () => onMenuOpenChange(false) : undefined}
                  onLongPress={handleLongPress}
                  style={[
                    styles.segCard,
                    active
                      ? {
                          backgroundColor: palette.accentHighlightBg,
                          borderColor: palette.accentHighlightBorder,
                          borderLeftWidth: 3.5
                        }
                      : {
                          backgroundColor: "transparent",
                          borderColor: "transparent",
                          borderLeftWidth: 0
                        }
                  ]}
                >
                  {active && (
                    <View style={styles.activeBadgeRow}>
                      <Text style={[styles.activeBadge, { color: palette.accent }]}>
                        {playback.isBuffering
                          ? "正在缓冲..."
                          : playback.isPlaying
                            ? "正在朗读"
                            : "已暂停"}
                      </Text>
                      {engTokens.length > 0 && (
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation();
                            setWordFixSentence(seg.spokenText);
                          }}
                          hitSlop={8}
                          style={[styles.fixWordPill, { backgroundColor: palette.surface }]}
                        >
                          <Text style={[styles.fixWordPillText, { color: palette.accent }]}>
                            {engTokens.length === 1
                              ? `纠音 · ${engTokens[0]}`
                              : `纠音 · ${engTokens.length} 词`}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  )}

                  {/* Rich formatted Markdown preserved in BOTH reading and listening! */}
                  <View pointerEvents="none">
                    <EnrichedMarkdownText
                      markdown={seg.rawMarkdown}
                      markdownStyle={markdownStyle}
                    />
                  </View>
                </Pressable>
              );
            }}
          />

          {/* Re-center pill when user manually scrolled away while listening */}
          {!autoFollow && isThisDocPlaying && !menuOpen && (
            <Pressable
              onPress={() => {
                setAutoFollow(true);
                scrollToSegmentSafely(playback.currentSegmentIndex, true);
              }}
              style={[styles.recenterBtn, { backgroundColor: palette.accentDark }]}
            >
              <AppIcon name="arrow-up" size={14} color="#FFFFFF" />
              <Text style={styles.recenterBtnText}>
                回到当前朗读（第 {playback.currentSegmentIndex + 1} 段）
              </Text>
            </Pressable>
          )}

          {/* Bottom Area:
              - Menu revealed -> WeChat-Read style clean bottom toolbar (目录 / Aa / 编辑 / 听)
              - Active playback (menu hidden) -> Exact same unified MiniPlayer (with close "×") + swipe-up to show menu
              - Pure reading (no playback, menu hidden) -> Ultra-minimal "↑ 上滑显示工具栏" footer */}
          {menuOpen ? (
            <View
              style={[
                styles.menuBottomBar,
                { backgroundColor: palette.surface, borderTopColor: palette.border }
              ]}
            >
              <Pressable
                onPress={() => {
                  onMenuOpenChange(false);
                  setTocOpen(true);
                }}
                style={styles.menuToolItem}
              >
                <AppIcon name="list" size={20} color={palette.textPrimary} />
                <Text style={[styles.menuToolLabel, { color: palette.textSecondary }]}>目录</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  onMenuOpenChange(false);
                  setTypoOpen(true);
                }}
                style={styles.menuToolItem}
              >
                <Text style={[styles.menuToolAa, { color: palette.textPrimary }]}>Aa</Text>
                <Text style={[styles.menuToolLabel, { color: palette.textSecondary }]}>排版</Text>
              </Pressable>

              <Pressable onPress={enterEditMode} style={styles.menuToolItem}>
                <AppIcon name="edit" size={19} color={palette.textPrimary} />
                <Text style={[styles.menuToolLabel, { color: palette.textSecondary }]}>编辑</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  onMenuOpenChange(false);
                  if (isThisDocPlaying) {
                    onOpenImmersiveAudio();
                  } else {
                    onStartImmersiveFromSegment(activeSegIdx, draft);
                  }
                }}
                style={styles.menuToolItem}
              >
                <AppIcon name="headphones" size={20} color={palette.accent} />
                <Text style={[styles.menuToolLabel, { color: palette.accent, fontWeight: "700" }]}>
                  {isThisDocPlaying ? "纯听" : "听读"}
                </Text>
              </Pressable>
            </View>
          ) : hasAnyActivePlayback ? (
            <View {...swipeUpMenuPan.panHandlers}>
              <MiniPlayer
                playback={playback}
                sleepTimerMode={sleepTimerMode}
                sleepTimerRemainingMs={sleepTimerRemainingMs}
                palette={palette}
                onExpand={onOpenImmersiveAudio}
                onTogglePlay={onTogglePlay}
                onClose={onStopPlayback}
              />
            </View>
          ) : (
            <Pressable
              {...swipeUpMenuPan.panHandlers}
              onPress={() => onMenuOpenChange(true)}
              accessibilityLabel="上滑显示工具栏"
              style={[styles.pureFooter, { backgroundColor: palette.bg }]}
            >
              <View style={styles.pureFooterCenter}>
                <AppIcon name="arrow-up" size={11} color={palette.textMuted} strokeWidth={1.8} />
                <Text style={[styles.pureFooterHint, { color: palette.textMuted }]}>
                  上滑显示工具栏
                </Text>
              </View>
              {totalSegs > 0 && (
                <Text style={[styles.pureFooterCount, { color: palette.textMuted }]}>
                  {Math.min(totalSegs, activeSegIdx + 1)} / {totalSegs}
                </Text>
              )}
            </Pressable>
          )}
        </View>
      )}

      {/* Overlay Top Bar (ONLY shown when menuOpen === true, just like WeChat Read!) */}
      {menuOpen && (
        <View
          style={[
            styles.overlayTopBar,
            { backgroundColor: palette.surface, borderBottomColor: palette.border }
          ]}
        >
          <Pressable
            onPress={handleBackPress}
            hitSlop={10}
            accessibilityLabel="返回"
            style={styles.backBtn}
          >
            <AppIcon name="chevron-left" size={22} color={palette.textPrimary} />
          </Pressable>

          <View style={styles.topTitleWrap}>
            <Text numberOfLines={1} style={[styles.topTitle, { color: palette.textPrimary }]}>
              {item.title}
            </Text>
            <Text numberOfLines={1} style={[styles.topSub, { color: palette.textMuted }]}>
              {draft.length.toLocaleString()} 字 ·{" "}
              {tapToPlay === "single" ? "点击段落即可听读" : "长按段落即可听读"}
            </Text>
          </View>

          <Pressable
            onPress={() => onMenuOpenChange(false)}
            hitSlop={10}
            accessibilityLabel="收起菜单"
            style={[styles.dismissMenuBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.dismissMenuText, { color: palette.textSecondary }]}>收起</Text>
          </Pressable>
        </View>
      )}

      {/* Unified Sheets */}
      <TocSheet
        visible={tocOpen}
        title={item.title}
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

      <WordFixSheet
        visible={wordFixSentence !== null}
        sentenceText={wordFixSentence ?? ""}
        wordAudioEntries={wordAudioEntries}
        palette={palette}
        onClose={() => setWordFixSentence(null)}
        onAuditionWord={onAuditionWord}
        onFixWord={onFixWord}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  overlayTopBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 54,
    paddingHorizontal: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    elevation: 4
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center"
  },
  topTitleWrap: {
    flex: 1,
    minWidth: 0
  },
  topTitle: {
    fontSize: 14.5,
    fontWeight: "700"
  },
  topSub: {
    fontSize: 11,
    marginTop: 1
  },
  dismissMenuBtn: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center"
  },
  dismissMenuText: {
    fontSize: 12,
    fontWeight: "600"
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
    paddingHorizontal: 10,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 3
  },
  topPillText: {
    fontSize: 13,
    fontWeight: "700"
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
  editToolbar: {
    height: 46,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 8
  },
  editToolChip: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 4
  },
  editToolText: {
    fontSize: 12.5,
    fontWeight: "700"
  },
  editToolIconBtn: {
    width: 34,
    height: 32,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center"
  },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10
  },
  loadingText: {
    fontSize: 13
  },
  emptyDocWrap: {
    paddingVertical: 80,
    paddingHorizontal: 24,
    alignItems: "center"
  },
  emptyDocText: {
    fontSize: 14,
    textAlign: "center"
  },
  segmentListContent: {
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 32
  },
  hrLine: {
    height: 1,
    marginVertical: 14
  },
  segCard: {
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginBottom: 5
  },
  activeBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4
  },
  activeBadge: {
    fontSize: 11,
    fontWeight: "700"
  },
  fixWordPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 99
  },
  fixWordPillText: {
    fontSize: 11,
    fontWeight: "700"
  },
  recenterBtn: {
    position: "absolute",
    right: 16,
    bottom: 72,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    elevation: 4
  },
  recenterBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700"
  },
  pureFooter: {
    height: 34,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center"
  },
  pureFooterCenter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    opacity: 0.65
  },
  pureFooterHint: {
    fontSize: 11.5,
    fontWeight: "500"
  },
  pureFooterCount: {
    position: "absolute",
    right: 18,
    fontSize: 11,
    opacity: 0.6
  },
  menuBottomBar: {
    height: 60,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    elevation: 4
  },
  menuToolItem: {
    flex: 1,
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    gap: 3
  },
  menuToolAa: {
    fontSize: 17,
    fontWeight: "700",
    lineHeight: 20
  },
  menuToolLabel: {
    fontSize: 11.5,
    fontWeight: "500"
  }
});
