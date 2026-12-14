import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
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
import {
  EnrichedMarkdownText,
  type MarkdownStyle,
  type Md4cFlags,
  type TextContextMenuItem,
  type TextSelectionMenuConfig
} from "react-native-enriched-markdown";
import {
  normalizePastedMarkdown,
  type PlaybackSnapshot,
  type ReadingTheme,
  type SpeechDocument,
  type SpeechSegment,
  type WorkspaceMode
} from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { SleepTimerMode, WordAudioCacheEntry } from "local-media-tts";
import { AppIcon } from "../components/AppIcons";
import { MiniPlayer } from "../components/MiniPlayer";
import { ConflictModal, TocSheet, TypographySheet } from "../components/Modals";
import { extractEnglishTokens, WordFixSheet } from "../components/WordFixSheet";
import type { MobileReaderItem, SaveDocumentResult } from "../types";

const WINDOW_BEFORE = 12;
const WINDOW_AFTER = 36;
const EXPAND_STEP_UP = 24;
const EXPAND_STEP_DOWN = 36;
const TOP_TRIGGER_LOCAL_IDX = 5;
const BOTTOM_TRIGGER_REMAINING = 8;

const MD4C_FLAGS: Md4cFlags = {
  hardSoftBreaks: true,
  strikethrough: true
};

const SELECTION_MENU_CONFIG: TextSelectionMenuConfig = {
  copy: { label: "复制" },
  copyAsMarkdown: { enabled: true, label: "复制 Markdown" },
  copyImageUrl: { enabled: false }
};

interface SegmentCardRowProps {
  seg: SpeechSegment;
  active: boolean;
  isPlaying: boolean;
  isBuffering: boolean;
  menuOpen: boolean;
  tapToPlay: "single" | "longpress";
  markdownStyle: MarkdownStyle;
  palette: ThemePalette;
  onTriggerPlay: (seg: SpeechSegment) => void;
  onDismissMenu: () => void;
  onFixWord: (sentence: string) => void;
  onCopyText: (text: string, toastLabel?: string) => boolean;
}

const SegmentCardRow = React.memo(function SegmentCardRow({
  seg,
  active,
  isPlaying,
  isBuffering,
  menuOpen,
  tapToPlay,
  markdownStyle,
  palette,
  onTriggerPlay,
  onDismissMenu,
  onFixWord,
  onCopyText
}: SegmentCardRowProps) {
  const engTokens = useMemo(() => extractEnglishTokens(seg.spokenText), [seg.spokenText]);
  const isTable = seg.kind === "table";
  const isCode = seg.kind === "code";

  const handleTextTap = useCallback(() => {
    if (menuOpen) {
      onDismissMenu();
      return;
    }
    if (tapToPlay === "single") {
      onTriggerPlay(seg);
    }
  }, [menuOpen, onDismissMenu, tapToPlay, onTriggerPlay, seg]);

  const contextMenuItems = useMemo<TextContextMenuItem[]>(() => {
    const items: TextContextMenuItem[] = [
      {
        text: "复制",
        onPress: (ev) => {
          const selected = ev.text?.trim() ?? "";
          onCopyText(selected || seg.rawMarkdown, selected ? `已复制 ${selected.length} 字` : "已复制本段内容");
        }
      },
      {
        text: "复制本段",
        onPress: () => {
          onCopyText(seg.rawMarkdown, "已复制本段内容");
        }
      }
    ];
    if (seg.speakable) {
      items.push({
        text: "从此处朗读",
        onPress: () => {
          onTriggerPlay(seg);
        }
      });
    }
    if (engTokens.length > 0) {
      items.push({
        text: "英文纠音",
        onPress: (ev) => {
          const picked = ev.text?.trim() ?? "";
          onFixWord(picked && extractEnglishTokens(picked).length > 0 ? picked : seg.spokenText);
        }
      });
    }
    return items;
  }, [engTokens.length, onCopyText, onFixWord, onTriggerPlay, seg]);

  if (seg.kind === "hr") {
    return <View style={[styles.hrLine, { backgroundColor: palette.border }]} />;
  }

  return (
    <View
      style={[
        styles.segCard,
        active
          ? {
              backgroundColor: palette.accentHighlightBg,
              borderColor: palette.accentHighlightBorder,
              borderWidth: 1,
              paddingLeft: 14
            }
          : {
              backgroundColor: "transparent",
              borderColor: "transparent",
              borderWidth: 0
            }
      ]}
    >
      {active && (
        <View
          pointerEvents="none"
          style={[styles.activeLeftBar, { backgroundColor: palette.accent }]}
        />
      )}
      {active && (
        <View style={styles.activeBadgeRow}>
          <Text style={[styles.activeBadge, { color: palette.accent }]}>
            {isBuffering ? "正在缓冲..." : isPlaying ? "正在朗读" : "已暂停"}
          </Text>
          <View style={styles.activeBadgeActions}>
            <Pressable
              onPress={() => onCopyText(seg.rawMarkdown, "已复制当前段落")}
              hitSlop={8}
              style={[styles.fixWordPill, { backgroundColor: palette.surface }]}
            >
              <Text style={[styles.fixWordPillText, { color: palette.textSecondary }]}>复制本段</Text>
            </Pressable>
            {engTokens.length > 0 && (
              <Pressable
                onPress={() => onFixWord(seg.spokenText)}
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
        </View>
      )}

      {isTable && !active && (
        <View style={styles.tableActionBar}>
          <Text style={[styles.tableTagText, { color: palette.textMuted }]}>表格</Text>
          <View style={styles.activeBadgeActions}>
            <Pressable
              onPress={() => onCopyText(seg.rawMarkdown, "已复制表格 Markdown")}
              hitSlop={6}
              style={[styles.fixWordPill, { backgroundColor: palette.surfaceMuted }]}
            >
              <Text style={[styles.fixWordPillText, { color: palette.textSecondary }]}>复制</Text>
            </Pressable>
            {seg.speakable && (
              <Pressable
                onPress={() => onTriggerPlay(seg)}
                hitSlop={6}
                style={[styles.fixWordPill, { backgroundColor: palette.accentSoft }]}
              >
                <Text style={[styles.fixWordPillText, { color: palette.accent }]}>朗读表格</Text>
              </Pressable>
            )}
          </View>
        </View>
      )}

      <EnrichedMarkdownText
        markdown={seg.rawMarkdown}
        markdownStyle={markdownStyle}
        flavor={isTable || isCode ? "github" : "commonmark"}
        md4cFlags={MD4C_FLAGS}
        selectable
        selectionColor={palette.accentSoft}
        selectionHandleColor={palette.accent}
        selectionMenuConfig={SELECTION_MENU_CONFIG}
        contextMenuItems={contextMenuItems}
        onTextPress={handleTextTap}
      />
    </View>
  );
});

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
  onSave: (
    content: string,
    forceOverwrite: boolean,
    afterMode?: WorkspaceMode
  ) => Promise<SaveDocumentResult>;
  onSaveAsCopy: (content: string) => void;
  onReadClipboard: () => string;
  onCopyText: (text: string, toastLabel?: string) => boolean;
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
 * Immersive Document Workspace (Scheme B: Windowed Slice + Zero-Flash Silent Fade-in):
 * - Holds full SpeechDocument in memory while mounting only a tight window around the reading/listening
 *   progress ([anchor - 12, anchor + 36]) so opening or TOC-jumping never causes dizzying rapid scrolling.
 * - Positions silently while opacity=0, then gently fades in (110ms) directly at the target paragraph.
 * - Dynamically expands window upward (with RN 0.88 maintainVisibleContentPosition) and downward on scroll.
 * - Pure Reading by default; swipe up from bottom footer or edge-swipe Back to reveal menu;
 *   tapping any paragraph starts live voice-text sync + unified MiniPlayer (with close "×").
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
  onCopyText,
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
  const [showDelayedSpinner, setShowDelayedSpinner] = useState(false);

  const [autoFollow, setAutoFollow] = useState(true);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const editorSelectionRef = useRef<{ start: number; end: number }>({ start: 0, end: 0 });
  const selectionClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [forcedSelection, setForcedSelection] = useState<{ start: number; end: number } | undefined>(
    undefined
  );
  const [editorInitKey, setEditorInitKey] = useState(0);
  const [viewportSegIdx, setViewportSegIdx] = useState<number>(0);

  const isThisDocPlaying =
    playback.activeItemId === item.id && playback.activeItemKind === "markdown";
  const hasAnyActivePlayback = Boolean(
    playback.activeItemId || playback.isPlaying || playback.isBuffering || playback.activeTitle
  );

  // Silent breakpoint calculation (NEVER rendered as a flashing badge during quiet reading)
  const readIdx = item.lastReadSegmentIndex ?? 0;
  const listenIdx = item.lastSegmentIndex ?? 0;
  // lastReadSegmentIndex is kept in sync by both reading scrolls and live listening;
  // fall back to listenIdx only for legacy rows that never recorded a read position yet.
  const savedBreakpointIdx =
    readIdx > 0 || item.lastMode === "read"
      ? readIdx
      : listenIdx;

  const totalSegs = speechDoc?.segments.length ?? 0;
  const initialTargetRef = useRef<number>(
    isThisDocPlaying ? playback.currentSegmentIndex : savedBreakpointIdx
  );

  // Windowed slice state: [start, end) into speechDoc.segments
  const [windowRange, setWindowRange] = useState<{ start: number; end: number }>(() => {
    const anchor = initialTargetRef.current;
    const start = Math.max(0, anchor - WINDOW_BEFORE);
    const end = totalSegs > 0 ? Math.min(totalSegs, anchor + WINDOW_AFTER) : anchor + WINDOW_AFTER;
    return { start, end };
  });
  const [windowEpoch, setWindowEpoch] = useState(0);

  const listRef = useRef<FlatList<SpeechSegment>>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealFailsafeRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Tag pendingAnchor with its target windowEpoch so an old FlatList can NEVER consume a new window's scroll!
  const pendingAnchorRef = useRef<{ epoch: number; globalIdx: number } | null>(
    speechDoc && speechDoc.segments.length > 0
      ? { epoch: 0, globalIdx: initialTargetRef.current }
      : null
  );
  const didInitDocRef = useRef(Boolean(speechDoc && speechDoc.segments.length > 0));
  const userScrolledRef = useRef(false);
  const latestViewportSegRef = useRef<number>(initialTargetRef.current);
  const lastReadPersistRef = useRef(0);
  const lastExpandUpRef = useRef(0);
  const lastExpandDownRef = useRef(0);
  const listOpacity = useRef(new Animated.Value(initialTargetRef.current > 0 ? 0 : 1)).current;
  const isDirty = draft !== savedSnapshot;

  const revealListSmoothly = useCallback(() => {
    if (revealFailsafeRef.current) {
      clearTimeout(revealFailsafeRef.current);
      revealFailsafeRef.current = null;
    }
    Animated.timing(listOpacity, {
      toValue: 1,
      duration: 110,
      useNativeDriver: true
    }).start();
  }, [listOpacity]);

  // Delay loading spinner by 180ms so fast SAF reads (~25ms) never flash a spinner
  useEffect(() => {
    if (!loadingContent) {
      setShowDelayedSpinner(false);
      return;
    }
    const t = setTimeout(() => setShowDelayedSpinner(true), 180);
    return () => clearTimeout(t);
  }, [loadingContent]);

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
      if (revealFailsafeRef.current) clearTimeout(revealFailsafeRef.current);
      if (selectionClearTimerRef.current) clearTimeout(selectionClearTimerRef.current);
    };
  }, []);

  // Clamp window when speechDoc finishes async loading or changes after edit
  useEffect(() => {
    if (!speechDoc) return;
    const total = speechDoc.segments.length;
    if (total === 0) {
      revealListSmoothly();
      return;
    }
    if (!didInitDocRef.current) {
      didInitDocRef.current = true;
      const anchor = Math.max(
        0,
        Math.min(total - 1, isThisDocPlaying ? playback.currentSegmentIndex : savedBreakpointIdx)
      );
      latestViewportSegRef.current = anchor;
      setViewportSegIdx(anchor);
      const start = Math.max(0, anchor - WINDOW_BEFORE);
      const end = Math.min(total, anchor + WINDOW_AFTER);
      setWindowRange({ start, end });
      if (anchor === 0) {
        pendingAnchorRef.current = null;
        revealListSmoothly();
      } else {
        listOpacity.setValue(0);
        setWindowEpoch((prevEpoch) => {
          const nextEpoch = prevEpoch + 1;
          pendingAnchorRef.current = { epoch: nextEpoch, globalIdx: anchor };
          return nextEpoch;
        });
      }
      return;
    }
    // Keep window valid after edits that shorten the document
    setWindowRange((prev) => {
      const nextEnd = Math.min(total, Math.max(prev.end, prev.start + WINDOW_AFTER));
      const nextStart = Math.min(prev.start, Math.max(0, total - 1));
      if (nextStart === prev.start && nextEnd === prev.end) return prev;
      return { start: nextStart, end: nextEnd };
    });
  }, [
    speechDoc,
    isThisDocPlaying,
    playback.currentSegmentIndex,
    savedBreakpointIdx,
    listOpacity,
    revealListSmoothly
  ]);

  const windowSegments = useMemo(() => {
    if (!speechDoc) return [];
    const safeStart = Math.max(0, Math.min(speechDoc.segments.length, windowRange.start));
    const safeEnd = Math.max(safeStart, Math.min(speechDoc.segments.length, windowRange.end));
    return speechDoc.segments.slice(safeStart, safeEnd);
  }, [speechDoc, windowRange]);

  const windowRangeRef = useRef(windowRange);
  windowRangeRef.current = windowRange;
  const totalSegsRef = useRef(totalSegs);
  totalSegsRef.current = totalSegs;

  // Silent positioning inside the newly mounted window (ONLY runs for matching windowEpoch!)
  useEffect(() => {
    if (editing || !speechDoc || windowSegments.length === 0) return;
    const pending = pendingAnchorRef.current;
    if (!pending || pending.epoch !== windowEpoch) return;
    pendingAnchorRef.current = null;

    const localIdx = Math.max(
      0,
      Math.min(windowSegments.length - 1, pending.globalIdx - windowRange.start)
    );

    if (localIdx === 0) {
      revealListSmoothly();
      return;
    }

    // Guaranteed failsafe so opacity can never remain hidden
    if (revealFailsafeRef.current) clearTimeout(revealFailsafeRef.current);
    revealFailsafeRef.current = setTimeout(() => {
      revealListSmoothly();
    }, 260);

    let settledTimer: ReturnType<typeof setTimeout> | null = null;
    const frame = requestAnimationFrame(() => {
      try {
        listRef.current?.scrollToIndex({
          index: localIdx,
          animated: false,
          viewPosition: 0.02
        });
        // Second silent settle pass after variable-height Markdown items finish layout
        settledTimer = setTimeout(() => {
          try {
            listRef.current?.scrollToIndex({
              index: localIdx,
              animated: false,
              viewPosition: 0.02
            });
          } catch {
            // handled by onScrollToIndexFailed
          }
          revealListSmoothly();
        }, 55);
      } catch {
        revealListSmoothly();
      }
    });

    return () => {
      cancelAnimationFrame(frame);
      if (settledTimer) clearTimeout(settledTimer);
    };
  }, [editing, speechDoc, windowEpoch, windowSegments.length, windowRange.start, revealListSmoothly]);

  // Teleport or scroll smoothly to any global segment index (used by TOC, Re-center, and Voice auto-follow)
  const jumpToGlobalSegment = useCallback(
    (targetGlobalIdx: number, smoothIfInWindow: boolean) => {
      const total = totalSegsRef.current;
      if (total === 0) return;
      const clamped = Math.max(0, Math.min(total - 1, targetGlobalIdx));
      const { start, end } = windowRangeRef.current;

      // If target is already comfortably inside the mounted window, scroll directly without remounting
      if (clamped >= start && clamped < end) {
        const localIdx = clamped - start;
        try {
          listRef.current?.scrollToIndex({
            index: localIdx,
            animated: smoothIfInWindow,
            viewPosition: smoothIfInWindow ? 0.26 : 0.02
          });
        } catch {
          // handled by onScrollToIndexFailed
        }
        return;
      }

      // Far jump (e.g. TOC chapter across 200 segments): instant silent window teleport + 110ms fade-in
      listOpacity.setValue(0);
      const nextStart = Math.max(0, clamped - WINDOW_BEFORE);
      const nextEnd = Math.min(total, clamped + WINDOW_AFTER);
      setWindowRange({ start: nextStart, end: nextEnd });
      setWindowEpoch((prevEpoch) => {
        const nextEpoch = prevEpoch + 1;
        pendingAnchorRef.current = { epoch: nextEpoch, globalIdx: clamped };
        return nextEpoch;
      });
    },
    [listOpacity]
  );

  // Auto-follow active segment ONLY while actively listening to this doc
  useEffect(() => {
    if (editing || !autoFollow || !speechDoc || !isThisDocPlaying) return;
    const timer = setTimeout(() => {
      jumpToGlobalSegment(playback.currentSegmentIndex, true);
    }, 80);
    return () => clearTimeout(timer);
  }, [editing, autoFollow, playback.currentSegmentIndex, speechDoc, isThisDocPlaying, jumpToGlobalSegment]);

  // Silent background viewport tracker + bidirectional on-demand window expansion
  const isThisDocPlayingRef = useRef(isThisDocPlaying);
  isThisDocPlayingRef.current = isThisDocPlaying;
  const onReadProgressRef = useRef(onReadProgressChange);
  onReadProgressRef.current = onReadProgressChange;

  const flushReadingProgressNow = useCallback(() => {
    const total = totalSegsRef.current;
    if (total === 0 || !userScrolledRef.current || isThisDocPlayingRef.current) return;
    lastReadPersistRef.current = Date.now();
    onReadProgressRef.current(latestViewportSegRef.current, total);
  }, []);

  // Guarantee exact final reading position is persisted whenever exiting back to 资料
  useEffect(() => {
    return () => {
      flushReadingProgressNow();
    };
  }, [flushReadingProgressNow]);

  const viewabilityConfigRef = useRef({
    itemVisiblePercentThreshold: 25,
    minimumViewTime: 80
  });
  const onViewableItemsChangedRef = useRef(
    ({
      viewableItems
    }: {
      viewableItems: Array<{ index?: number | null; item?: unknown }>;
    }) => {
      const total = totalSegsRef.current;
      if (total === 0 || viewableItems.length === 0) return;

      const firstToken = viewableItems[0];
      const lastToken = viewableItems[viewableItems.length - 1];
      const firstLocal = typeof firstToken?.index === "number" ? firstToken.index : -1;
      const lastLocal = typeof lastToken?.index === "number" ? lastToken.index : -1;
      const firstSeg = firstToken?.item as SpeechSegment | undefined;
      const now = Date.now();

      // 1. Bidirectional on-demand window expansion as user scrolls near either edge
      if (userScrolledRef.current) {
        const { start, end } = windowRangeRef.current;
        const winLen = end - start;

        if (
          firstLocal >= 0 &&
          firstLocal <= TOP_TRIGGER_LOCAL_IDX &&
          start > 0 &&
          now - lastExpandUpRef.current > 260
        ) {
          lastExpandUpRef.current = now;
          setWindowRange((prev) => ({
            start: Math.max(0, prev.start - EXPAND_STEP_UP),
            end: prev.end
          }));
        } else if (
          lastLocal >= 0 &&
          winLen - 1 - lastLocal <= BOTTOM_TRIGGER_REMAINING &&
          end < total &&
          now - lastExpandDownRef.current > 200
        ) {
          lastExpandDownRef.current = now;
          setWindowRange((prev) => ({
            start: prev.start,
            end: Math.min(total, prev.end + EXPAND_STEP_DOWN)
          }));
        }
      }

      // 2. Silently persist pure-reading global segment index (no visual flash)
      if (!isThisDocPlayingRef.current && userScrolledRef.current && firstSeg) {
        latestViewportSegRef.current = firstSeg.index;
        setViewportSegIdx(firstSeg.index);
        if (now - lastReadPersistRef.current >= 900) {
          lastReadPersistRef.current = now;
          onReadProgressRef.current(firstSeg.index, total);
        }
      }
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

  const activeSegIdx = isThisDocPlaying
    ? playback.currentSegmentIndex
    : userScrolledRef.current
      ? viewportSegIdx
      : savedBreakpointIdx;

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
        itemSpacing: 4,
        marginBottom: 0
      },
      table: {
        fontSize: Math.max(12, fontSize - 2),
        lineHeight: Math.round(Math.max(12, fontSize - 2) * 1.48),
        color: palette.textPrimary,
        headerBackgroundColor: palette.surfaceMuted,
        headerTextColor: palette.textPrimary,
        rowEvenBackgroundColor: palette.surface,
        rowOddBackgroundColor: palette.bg,
        borderColor: palette.border,
        borderWidth: 1,
        borderRadius: 8,
        cellPaddingHorizontal: 10,
        cellPaddingVertical: 7,
        marginTop: 2,
        marginBottom: 2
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

  const handleSavePress = async (forceOverwrite = false, afterMode: WorkspaceMode = "edit") => {
    setSaving(true);
    try {
      const res = await onSave(draft, forceOverwrite, afterMode);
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
    if (selectionClearTimerRef.current) {
      clearTimeout(selectionClearTimerRef.current);
      selectionClearTimerRef.current = null;
    }
    editorSelectionRef.current = { start: 0, end: 0 };
    // Never leave selection controlled on mount, otherwise Android EditText snaps cursor back to 0 on every keystroke
    setForcedSelection(undefined);
    setEditorInitKey((k) => k + 1);
    setEditing(true);
    onModeChanged("edit");
  };

  const leaveEditToReading = useCallback(() => {
    Keyboard.dismiss();
    setForcedSelection(undefined);
    setEditing(false);
    revealListSmoothly();
    onModeChanged(isThisDocPlaying ? "voice" : "read");
  }, [isThisDocPlaying, onModeChanged, revealListSmoothly]);

  const exitEditMode = async () => {
    Keyboard.dismiss();
    const targetMode: WorkspaceMode = isThisDocPlaying ? "voice" : "read";
    if (isDirty) {
      const ok = await handleSavePress(false, targetMode);
      if (!ok) return;
    }
    leaveEditToReading();
  };

  const handleEditCancelOrBack = useCallback(() => {
    if (!isDirty) {
      leaveEditToReading();
      return;
    }
    Alert.alert("未保存的修改", "当前编辑内容尚未保存，是否先保存并返回阅读？", [
      { text: "继续编辑", style: "cancel" },
      {
        text: "放弃修改",
        style: "destructive",
        onPress: () => {
          setDraft(savedSnapshot);
          leaveEditToReading();
        }
      },
      {
        text: "保存并返回",
        onPress: async () => {
          const targetMode: WorkspaceMode = isThisDocPlaying ? "voice" : "read";
          const ok = await handleSavePress(false, targetMode);
          if (ok) leaveEditToReading();
        }
      }
    ]);
  }, [isDirty, isThisDocPlaying, leaveEditToReading, savedSnapshot]);

  // Edit mode owns Android hardware Back so edge-swipe returns cleanly to Reading mode
  useEffect(() => {
    if (!editing) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      handleEditCancelOrBack();
      return true;
    });
    return () => sub.remove();
  }, [editing, handleEditCancelOrBack]);

  const handleBackPress = () => {
    if (editing) {
      handleEditCancelOrBack();
      return;
    }
    onBack();
  };

  const handleHeadingSelect = (segIdx: number) => {
    userScrolledRef.current = true;
    latestViewportSegRef.current = segIdx;
    setViewportSegIdx(segIdx);
    onReadProgressChange(segIdx, totalSegs);
    if (isThisDocPlaying && playback.isPlaying) {
      setAutoFollow(true);
      onPlayFromSegment(segIdx, draft);
    } else {
      setAutoFollow(false);
    }
    // Instant window teleport for far headings, silent jump for nearby headings
    jumpToGlobalSegment(segIdx, false);
  };

  const applyProgrammaticSelection = (start: number, end: number) => {
    editorSelectionRef.current = { start, end };
    setForcedSelection({ start, end });
    if (selectionClearTimerRef.current) clearTimeout(selectionClearTimerRef.current);
    selectionClearTimerRef.current = setTimeout(() => {
      selectionClearTimerRef.current = null;
      setForcedSelection(undefined);
    }, 45);
  };

  const insertAtCursor = (snippet: string, cursorOffsetFromStart?: number) => {
    const sel = editorSelectionRef.current;
    const start = Math.max(0, Math.min(draft.length, sel.start));
    const end = Math.max(start, Math.min(draft.length, sel.end));
    const next = `${draft.slice(0, start)}${snippet}${draft.slice(end)}`;
    const nextPos =
      cursorOffsetFromStart !== undefined ? start + cursorOffsetFromStart : start + snippet.length;
    setDraft(next);
    applyProgrammaticSelection(nextPos, nextPos);
  };

  const wrapBoldAtCursor = () => {
    const sel = editorSelectionRef.current;
    const start = Math.max(0, Math.min(draft.length, sel.start));
    const end = Math.max(start, Math.min(draft.length, sel.end));
    if (end > start) {
      const selected = draft.slice(start, end);
      const wrapped = `**${selected}**`;
      setDraft(`${draft.slice(0, start)}${wrapped}${draft.slice(end)}`);
      applyProgrammaticSelection(start + wrapped.length, start + wrapped.length);
    } else {
      insertAtCursor("****", 2);
    }
  };

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const handleSegmentTriggerPlay = useCallback(
    (seg: SpeechSegment) => {
      if (!seg.speakable) return;
      setAutoFollow(true);
      onPlayFromSegment(seg.index, draftRef.current);
    },
    [onPlayFromSegment]
  );

  const handleDismissMenu = useCallback(() => {
    onMenuOpenChange(false);
  }, [onMenuOpenChange]);

  const renderSegmentItem = useCallback(
    ({ item: seg }: { item: SpeechSegment }) => {
      const active = seg.index === playback.currentSegmentIndex && isThisDocPlaying;
      return (
        <SegmentCardRow
          seg={seg}
          active={active}
          isPlaying={active ? playback.isPlaying : false}
          isBuffering={active ? playback.isBuffering : false}
          menuOpen={menuOpen}
          tapToPlay={tapToPlay}
          markdownStyle={markdownStyle}
          palette={palette}
          onTriggerPlay={handleSegmentTriggerPlay}
          onDismissMenu={handleDismissMenu}
          onFixWord={setWordFixSentence}
          onCopyText={onCopyText}
        />
      );
    },
    [
      playback.currentSegmentIndex,
      playback.isPlaying,
      playback.isBuffering,
      isThisDocPlaying,
      menuOpen,
      tapToPlay,
      markdownStyle,
      palette,
      handleSegmentTriggerPlay,
      handleDismissMenu,
      onCopyText
    ]
  );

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
            onPress={handleEditCancelOrBack}
            style={[styles.topPillBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <AppIcon name="chevron-left" size={16} color={palette.textPrimary} />
            <Text style={[styles.topPillText, { color: palette.textPrimary }]}>
              {isDirty ? "取消" : "阅读"}
            </Text>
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
            onPress={() => {
              if (isDirty) void handleSavePress(false, "edit");
              else void exitEditMode();
            }}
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
              {saving ? "保存中" : isDirty ? "保存" : "完成"}
            </Text>
          </Pressable>
        </View>

        <TextInput
          key={`editor-${editorInitKey}`}
          value={draft}
          onChangeText={(nextText) => {
            if (forcedSelection !== undefined) setForcedSelection(undefined);
            setDraft(nextText);
          }}
          selection={forcedSelection}
          onSelectionChange={(e) => {
            editorSelectionRef.current = e.nativeEvent.selection;
          }}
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
              if (clip) insertAtCursor(normalizePastedMarkdown(clip));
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
            onPress={wrapBoldAtCursor}
            style={[styles.editToolChip, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.editToolText, { color: palette.textPrimary }]}>B 粗体</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              editorSelectionRef.current = { start: 0, end: 0 };
              setForcedSelection(undefined);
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

  // --- Mode 1: Pure Immersive Reading (Windowed Slice + Zero-Flash Fade-in) ---
  return (
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {loadingContent ? (
        <View style={styles.loadingWrap}>
          {showDelayedSpinner && (
            <>
              <ActivityIndicator size="large" color={palette.accent} />
              <Text style={[styles.loadingText, { color: palette.textMuted }]}>
                正在读取本地文档...
              </Text>
            </>
          )}
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Animated.View style={{ flex: 1, opacity: listOpacity }}>
            <FlatList
              key={`win-${windowEpoch}`}
              ref={listRef}
              data={windowSegments}
              keyExtractor={(seg) => seg.id}
              contentContainerStyle={styles.segmentListContent}
              showsVerticalScrollIndicator={false}
              removeClippedSubviews={false}
              windowSize={7}
              initialNumToRender={24}
              maxToRenderPerBatch={14}
              maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
              onEndReachedThreshold={0.45}
              onEndReached={() => {
                const { end } = windowRangeRef.current;
                const total = totalSegsRef.current;
                const now = Date.now();
                if (end < total && now - lastExpandDownRef.current > 200) {
                  lastExpandDownRef.current = now;
                  setWindowRange((prev) => ({
                    start: prev.start,
                    end: Math.min(total, prev.end + EXPAND_STEP_DOWN)
                  }));
                }
              }}
              onScrollBeginDrag={() => {
                userScrolledRef.current = true;
                setAutoFollow(false);
                if (menuOpen) onMenuOpenChange(false);
              }}
              onScrollEndDrag={flushReadingProgressNow}
              onMomentumScrollEnd={flushReadingProgressNow}
              viewabilityConfig={viewabilityConfigRef.current}
              onViewableItemsChanged={onViewableItemsChangedRef.current}
              onScrollToIndexFailed={(info) => {
                // Always jump SILENTLY (animated: false) so user never sees dizzying rapid scrolling
                const approx = info.averageItemLength * info.index;
                listRef.current?.scrollToOffset({ offset: approx, animated: false });
                if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
                retryTimerRef.current = setTimeout(() => {
                  try {
                    listRef.current?.scrollToIndex({
                      index: info.index,
                      animated: false,
                      viewPosition: 0.02
                    });
                  } catch {
                    // stay at approximate offset
                  }
                  revealListSmoothly();
                }, 48);
              }}
              ListEmptyComponent={
                <View style={styles.emptyDocWrap}>
                  <Text style={[styles.emptyDocText, { color: palette.textMuted }]}>
                    空白文档，上滑底部工具栏点「编辑」开始写作或粘贴。
                  </Text>
                </View>
              }
              renderItem={renderSegmentItem}
            />
          </Animated.View>

          {/* Re-center pill when user manually scrolled away while listening */}
          {!autoFollow && isThisDocPlaying && !menuOpen && (
            <Pressable
              onPress={() => {
                setAutoFollow(true);
                jumpToGlobalSegment(playback.currentSegmentIndex, true);
              }}
              style={[styles.recenterBtn, { backgroundColor: palette.accentDark }]}
            >
              <AppIcon name="arrow-up" size={14} color="#FFFFFF" />
              <Text style={styles.recenterBtnText}>
                回到当前朗读（第 {playback.currentSegmentIndex + 1} 段）
              </Text>
            </Pressable>
          )}

          {/* Bottom Area: Unified MiniPlayer (with handle & menu button) OR Pure Reading Footer */}
          {hasAnyActivePlayback ? (
            <View {...swipeUpMenuPan.panHandlers}>
              <MiniPlayer
                playback={playback}
                sleepTimerMode={sleepTimerMode}
                sleepTimerRemainingMs={sleepTimerRemainingMs}
                palette={palette}
                showMenuHandle
                onOpenMenu={() => onMenuOpenChange(true)}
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

          {/* Overlay Bottom Menu Bar (absolute so toggling menu causes ZERO text viewport jump!) */}
          {menuOpen && (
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
          )}
        </View>
      )}

      {/* Overlay Top Bar (ONLY shown when menuOpen === true) */}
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
              {tapToPlay === "single" ? "点段落听读 · 长按选词复制" : "长按选词复制或听读"}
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
    marginBottom: 5,
    position: "relative",
    overflow: "hidden"
  },
  activeLeftBar: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: 3.5
  },
  activeBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4
  },
  activeBadgeActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  tableActionBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4
  },
  tableTagText: {
    fontSize: 11,
    fontWeight: "600"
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
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 60,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    elevation: 6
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
