import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { HeadingItem, PlaybackSnapshot, ReadingTheme } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { SleepTimerMode, WordAudioCacheEntry } from "local-media-tts";
import { AppIcon } from "../components/AppIcons";
import { TocSheet, VoicePickerSheet } from "../components/Modals";
import { extractEnglishTokens, WordFixSheet } from "../components/WordFixSheet";
import { KOKORO_CURATED_VOICES, SPEED_PRESETS, formatDurationMs, type MobileReaderItem } from "../types";

interface AudioPlayerScreenProps {
  playback: PlaybackSnapshot;
  standbyItem: MobileReaderItem | null;
  standbySegmentText?: string;
  standbyHeading?: string;
  currentSegmentText: string;
  totalChars: number;
  toc: HeadingItem[];
  activeVoiceId: number;
  auditioningVoiceId?: number | null;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingMs: number;
  lastSleepTimerMinutes: number;
  showSubtitle: boolean;
  readingTheme: ReadingTheme;
  wordAudioEntries: WordAudioCacheEntry[];
  palette: ThemePalette;
  onCollapse: () => void;
  onOpenSourceText: (targetItemId?: string) => void;
  onStartStandby: (item: MobileReaderItem, startSegmentIndex?: number) => void;
  onTogglePlay: () => void;
  onStepSegment: (delta: number) => void;
  onJumpToSegment: (segmentIndex: number) => void;
  onSeekAudio: (positionMs: number) => void;
  onSeekDeltaMs: (deltaMs: number) => void;
  onSelectSpeed: (speed: number) => void;
  onSelectVoice: (voiceId: number) => void;
  onAuditionVoice: (voiceId: number) => void;
  onSetSleepTimer: (mode: SleepTimerMode, durationMinutes?: number) => void;
  onToggleSubtitle: () => void;
  onToggleTheme: () => void;
  onAuditionWord: (wordOrFileName: string) => void;
  onFixWord: (word: string, spokenPrompt: string, replayCurrent: boolean) => Promise<boolean>;
  onCopyText: (text: string, toastLabel?: string) => boolean;
}

type ActiveSheet = "none" | "timer" | "voice" | "speed" | "toc";

const TIMER_PRESETS = [0, 15, 30, 45, 60, 90];
const WAVE_BASE_HEIGHTS = [12, 22, 16, 28, 18, 11];

function shortVoiceLabel(voiceId: number): string {
  const found = KOKORO_CURATED_VOICES.find((v) => v.id === voiceId);
  return found?.shortLabel ?? "知性女声";
}

export function AudioPlayerScreen({
  playback,
  standbyItem,
  standbySegmentText = "",
  standbyHeading = "",
  currentSegmentText,
  totalChars,
  toc,
  activeVoiceId,
  auditioningVoiceId = null,
  sleepTimerMode,
  sleepTimerRemainingMs,
  lastSleepTimerMinutes,
  showSubtitle,
  readingTheme,
  wordAudioEntries,
  palette,
  onCollapse,
  onOpenSourceText,
  onStartStandby,
  onTogglePlay,
  onStepSegment,
  onJumpToSegment,
  onSeekAudio,
  onSeekDeltaMs,
  onSelectSpeed,
  onSelectVoice,
  onAuditionVoice,
  onSetSleepTimer,
  onToggleSubtitle,
  onToggleTheme,
  onAuditionWord,
  onFixWord,
  onCopyText
}: AudioPlayerScreenProps) {
  const insets = useSafeAreaInsets();
  const [barWidth, setBarWidth] = useState(1);
  const [sheet, setSheet] = useState<ActiveSheet>("none");
  const [dragRatio, setDragRatio] = useState<number | null>(null);
  const [wordFixOpen, setWordFixOpen] = useState(false);
  const [wordFixInitial, setWordFixInitial] = useState<string | undefined>(undefined);

  const isActive = Boolean(playback.activeItemId);
  const isStandby = !isActive && Boolean(standbyItem);
  const hasAnyItem = isActive || Boolean(standbyItem);

  const effectiveItemId = playback.activeItemId ?? standbyItem?.id ?? null;
  const effectiveKind = isActive ? playback.activeItemKind : standbyItem?.kind ?? null;
  const isExternalAudio = effectiveKind === "audio";
  const effectiveTitle = isActive
    ? playback.activeTitle || "Local AI MD Reader"
    : standbyItem?.title || "暂无可听资料";
  const effectiveSegIdx = isActive
    ? playback.currentSegmentIndex
    : standbyItem?.lastSegmentIndex ?? standbyItem?.lastReadSegmentIndex ?? 0;
  const effectiveTotalSegs = isActive
    ? playback.totalSegments
    : standbyItem?.totalSegments ?? 0;
  const effectiveAudioPosMs = isActive
    ? playback.audioPositionMs
    : standbyItem?.lastAudioPositionMs ?? 0;
  const effectiveAudioDurMs = isActive
    ? playback.audioDurationMs
    : standbyItem?.durationMs ?? 0;
  const effectiveHeading = isActive
    ? playback.currentHeading
    : standbyHeading;
  const effectiveSegmentText = isActive ? currentSegmentText : standbySegmentText;

  const barWidthRef = useRef(1);
  const isExternalRef = useRef(false);
  const effectiveRef = useRef({
    isActive,
    standbyItem,
    totalSegments: effectiveTotalSegs,
    audioDurationMs: effectiveAudioDurMs
  });
  effectiveRef.current = {
    isActive,
    standbyItem,
    totalSegments: effectiveTotalSegs,
    audioDurationMs: effectiveAudioDurMs
  };
  const onSeekAudioRef = useRef(onSeekAudio);
  onSeekAudioRef.current = onSeekAudio;
  const onJumpToSegmentRef = useRef(onJumpToSegment);
  onJumpToSegmentRef.current = onJumpToSegment;
  const onStartStandbyRef = useRef(onStartStandby);
  onStartStandbyRef.current = onStartStandby;
  const onCollapseRef = useRef(onCollapse);
  onCollapseRef.current = onCollapse;

  // WeChat-Read style Swipe-Down gesture to smoothly collapse player back to bottom nav shell
  const dragY = useRef(new Animated.Value(0)).current;
  const collapsePanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) =>
        g.dy > 14 && Math.abs(g.dy) > Math.abs(g.dx) * 1.4,
      onPanResponderMove: (_, g) => {
        dragY.setValue(Math.max(0, Math.min(220, g.dy)));
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > 80 || g.vy > 0.65) {
          Animated.timing(dragY, {
            toValue: 240,
            duration: 140,
            useNativeDriver: true
          }).start(() => {
            dragY.setValue(0);
            onCollapseRef.current();
          });
        } else {
          Animated.spring(dragY, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 6
          }).start();
        }
      },
      onPanResponderTerminate: () => {
        Animated.spring(dragY, { toValue: 0, useNativeDriver: true }).start();
      }
    })
  ).current;

  // Subtle breathing waveform pulse while actively playing
  const wavePulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!playback.isPlaying) {
      wavePulse.stopAnimation();
      wavePulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(wavePulse, { toValue: 1, duration: 680, useNativeDriver: true }),
        Animated.timing(wavePulse, { toValue: 0, duration: 680, useNativeDriver: true })
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [playback.isPlaying, wavePulse]);

  isExternalRef.current = isExternalAudio;
  const speed = playback.playbackSpeed || 1.25;

  const liveProgressRatio = isExternalAudio
    ? effectiveAudioDurMs > 0
      ? Math.min(1, effectiveAudioPosMs / effectiveAudioDurMs)
      : 0
    : effectiveTotalSegs > 0
      ? Math.min(1, (effectiveSegIdx + 1) / effectiveTotalSegs)
      : 0;

  const displayRatio = dragRatio !== null ? dragRatio : liveProgressRatio;

  // PanResponder for smooth thumb drag + tap seeking on progress bar
  const progressPanResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const w = Math.max(1, barWidthRef.current);
        const r = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
        setDragRatio(r);
      },
      onPanResponderMove: (evt) => {
        const w = Math.max(1, barWidthRef.current);
        const r = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
        setDragRatio(r);
      },
      onPanResponderRelease: (evt) => {
        const w = Math.max(1, barWidthRef.current);
        const r = Math.max(0, Math.min(1, evt.nativeEvent.locationX / w));
        setDragRatio(null);
        const eff = effectiveRef.current;
        if (isExternalRef.current) {
          if (eff.isActive && eff.audioDurationMs > 0) {
            onSeekAudioRef.current(Math.round(r * eff.audioDurationMs));
          } else if (eff.standbyItem) {
            onStartStandbyRef.current(eff.standbyItem);
          }
          return;
        }
        if (eff.totalSegments > 0) {
          const targetSeg = Math.min(
            eff.totalSegments - 1,
            Math.max(0, Math.floor(r * eff.totalSegments))
          );
          if (eff.isActive) {
            onJumpToSegmentRef.current(targetSeg);
          } else if (eff.standbyItem) {
            onStartStandbyRef.current(eff.standbyItem, targetSeg);
          }
        }
      },
      onPanResponderTerminate: () => {
        setDragRatio(null);
      }
    })
  ).current;

  const dragPreviewLabel = useMemo(() => {
    if (dragRatio === null) return null;
    if (isExternalAudio) {
      if (effectiveAudioDurMs <= 0) return null;
      return `${formatDurationMs(Math.round(dragRatio * effectiveAudioDurMs))} / ${formatDurationMs(
        effectiveAudioDurMs
      )}`;
    }
    if (effectiveTotalSegs <= 0) return null;
    const targetSeg = Math.min(
      effectiveTotalSegs - 1,
      Math.max(0, Math.floor(dragRatio * effectiveTotalSegs))
    );
    let chapter = "";
    for (const h of toc) {
      if (h.segmentIndex <= targetSeg) chapter = h.text;
      else break;
    }
    return `第 ${targetSeg + 1} / ${effectiveTotalSegs} 段${chapter ? ` · ${chapter}` : ""}`;
  }, [dragRatio, isExternalAudio, effectiveAudioDurMs, effectiveTotalSegs, toc]);

  const estRemainingMins = useMemo(() => {
    if (isExternalAudio || totalChars <= 0 || effectiveTotalSegs <= 0) return null;
    const remRatio = Math.max(0, 1 - displayRatio);
    const remChars = totalChars * remRatio;
    return Math.max(1, Math.round(remChars / (260 * Math.max(0.5, speed))));
  }, [isExternalAudio, totalChars, effectiveTotalSegs, displayRatio, speed]);

  const handleBarLayout = (e: LayoutChangeEvent) => {
    const w = Math.max(1, e.nativeEvent.layout.width);
    barWidthRef.current = w;
    setBarWidth(w);
  };

  // Split subtitle text into plain chunks + clickable English tokens for 1-tap pronunciation fix
  const subtitleParts = useMemo(() => {
    if (!effectiveSegmentText) return [];
    const regex = /([A-Za-z][A-Za-z0-9_-]{1,})/g;
    const parts: { text: string; isEnglish: boolean }[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(effectiveSegmentText)) !== null) {
      if (m.index > last) {
        parts.push({ text: effectiveSegmentText.slice(last, m.index), isEnglish: false });
      }
      parts.push({ text: m[0], isEnglish: true });
      last = m.index + m[0].length;
    }
    if (last < effectiveSegmentText.length) {
      parts.push({ text: effectiveSegmentText.slice(last), isEnglish: false });
    }
    return parts;
  }, [effectiveSegmentText]);

  const englishTokens = useMemo(
    () => extractEnglishTokens(effectiveSegmentText),
    [effectiveSegmentText]
  );

  const handlePrimaryPlayPress = () => {
    if (isActive) {
      onTogglePlay();
    } else if (standbyItem) {
      onStartStandby(standbyItem);
    }
  };

  const handleStep = (delta: number) => {
    if (isActive) {
      onStepSegment(delta);
    } else if (standbyItem && !isExternalAudio) {
      const nextIdx = Math.max(
        0,
        Math.min(Math.max(0, effectiveTotalSegs - 1), effectiveSegIdx + delta)
      );
      onStartStandby(standbyItem, nextIdx);
    }
  };

  const handleTocSelect = (segIdx: number) => {
    if (isActive) {
      onJumpToSegment(segIdx);
    } else if (standbyItem) {
      onStartStandby(standbyItem, segIdx);
    }
  };

  const timerActive = sleepTimerMode !== "off";
  const timerLabel =
    sleepTimerMode === "fixed" && sleepTimerRemainingMs > 0
      ? formatDurationMs(sleepTimerRemainingMs)
      : sleepTimerMode === "end_of_segment"
        ? isExternalAudio
          ? "本曲后停"
          : "本段后停"
        : "定时关闭";

  const activeTimerMinutes =
    sleepTimerMode === "fixed" ? Math.ceil(sleepTimerRemainingMs / 60_000) : 0;

  return (
    <Animated.View
      style={[
        styles.container,
        { backgroundColor: palette.bg, transform: [{ translateY: dragY }] }
      ]}
    >
      {/* Top Bar + Center Cover support WeChat-Read style Swipe-Down to collapse */}
      <View {...collapsePanResponder.panHandlers}>
        <View style={styles.topBar}>
          <Pressable
            onPress={onCollapse}
            hitSlop={10}
            accessibilityLabel="收起播放器"
            style={styles.topIconBtn}
          >
            <AppIcon name="chevron-down" size={22} color={palette.textPrimary} />
          </Pressable>

          <View
            style={[
              styles.modePill,
              { backgroundColor: palette.surface, borderColor: palette.border }
            ]}
          >
            <View
              style={[
                styles.modeDot,
                { backgroundColor: playback.isPlaying ? palette.accent : palette.textMuted }
              ]}
            />
            <Text style={[styles.modePillText, { color: palette.textPrimary }]}>
              {!hasAnyItem
                ? "纯听 · 暂无内容"
                : isStandby
                  ? isExternalAudio
                    ? "待命 · 本地音频"
                    : "待命 · 点击播放续听"
                  : isExternalAudio
                    ? "纯听 · 本地音频"
                    : "纯听 · 离线语音"}
            </Text>
          </View>

          <Pressable
            onPress={onToggleTheme}
            hitSlop={10}
            accessibilityLabel="切换深浅主题"
            style={styles.topIconBtn}
          >
            <AppIcon
              name={readingTheme === "dark" ? "sun" : "moon"}
              size={20}
              color={palette.textPrimary}
            />
          </Pressable>
        </View>
      </View>

      {/* Center Book-Cover Card + Chapter + Interactive Subtitle */}
      <View style={styles.center} {...collapsePanResponder.panHandlers}>
        <View
          style={[
            styles.bookCover,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <View
            style={[
              styles.coverGraphic,
              { backgroundColor: isExternalAudio ? palette.warningSoft : palette.accentSoft }
            ]}
          >
            {isExternalAudio ? (
              <AppIcon name="music" size={44} color={palette.warning} strokeWidth={2.2} />
            ) : (
              <Text style={[styles.coverGlyph, { color: palette.accent }]}>读</Text>
            )}
            <View
              style={[
                styles.coverWaveRow,
                { opacity: playback.isPlaying ? 1 : 0.42 }
              ]}
            >
              {WAVE_BASE_HEIGHTS.map((h, i) => {
                const scaleY = wavePulse.interpolate({
                  inputRange: [0, 1],
                  outputRange: i % 2 === 0 ? [0.75, 1.22] : [1.18, 0.72]
                });
                return (
                  <Animated.View
                    key={i}
                    style={[
                      styles.coverWaveBar,
                      {
                        height: h,
                        backgroundColor: isExternalAudio ? palette.warning : palette.accent,
                        transform: [{ scaleY: playback.isPlaying ? scaleY : 1 }]
                      }
                    ]}
                  />
                );
              })}
            </View>
          </View>

          <View style={styles.coverTitleBox}>
            <Text numberOfLines={2} style={[styles.coverTitle, { color: palette.textPrimary }]}>
              {effectiveTitle}
            </Text>
          </View>
        </View>

        {/* Chapter / Heading */}
        <Text numberOfLines={1} style={[styles.chapterHeading, { color: palette.textPrimary }]}>
          {!hasAnyItem
            ? "请先在资料页粘贴文章或导入音频"
            : effectiveHeading ||
              (isExternalAudio
                ? isStandby
                  ? "上次收听断点已就绪"
                  : "本地音频播放"
                : effectiveTotalSegs > 0
                  ? `第 ${effectiveSegIdx + 1} / ${effectiveTotalSegs} 段`
                  : "准备就绪 · 点击下方播放")}
        </Text>

        {/* Interactive Subtitle Area: Tap any highlighted English word to fix pronunciation in 1 step */}
        <View style={styles.subtitleWrap}>
          {!hasAnyItem ? (
            <Pressable
              onPress={onCollapse}
              style={[styles.inlineFixHint, { backgroundColor: palette.accentSoft }]}
            >
              <Text style={[styles.inlineFixHintText, { color: palette.accent }]}>
                返回资料页选择文档
              </Text>
            </Pressable>
          ) : showSubtitle && !isExternalAudio && effectiveSegmentText ? (
            <View style={styles.subtitleContent}>
              <Text numberOfLines={3} style={[styles.subtitleText, { color: palette.textSecondary }]}>
                {subtitleParts.map((part, idx) =>
                  part.isEnglish ? (
                    <Text
                      key={idx}
                      onPress={() => {
                        setWordFixInitial(part.text);
                        setWordFixOpen(true);
                      }}
                      style={[
                        styles.englishWordInline,
                        { color: palette.accent }
                      ]}
                    >
                      {part.text}
                    </Text>
                  ) : (
                    <Text key={idx}>{part.text}</Text>
                  )
                )}
              </Text>
              <View style={styles.subtitleActionRow}>
                <Pressable
                  onPress={() => onCopyText(effectiveSegmentText, "已复制当前片段")}
                  hitSlop={6}
                  style={[styles.inlineCopyBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <AppIcon name="clipboard" size={12} color={palette.textSecondary} />
                  <Text style={[styles.inlineCopyText, { color: palette.textSecondary }]}>
                    复制本句
                  </Text>
                </Pressable>
                {englishTokens.length > 0 && (
                  <Pressable
                    onPress={() => {
                      setWordFixInitial(englishTokens[0]);
                      setWordFixOpen(true);
                    }}
                    hitSlop={6}
                    style={[styles.inlineFixHint, { backgroundColor: palette.accentSoft }]}
                  >
                    <Text style={[styles.inlineFixHintText, { color: palette.accent }]}>
                      点击英文词即可原地纠音
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          ) : isStandby ? (
            <Text style={[styles.subtitleMuted, { color: palette.textMuted }]}>
              已保留上次断点 · 点击下方 ▶ 立即继续听读
            </Text>
          ) : !showSubtitle && !isExternalAudio ? (
            <Text style={[styles.subtitleMuted, { color: palette.textMuted }]}>
              纯听无字幕模式 · 锁屏后台持续播放
            </Text>
          ) : (
            <Text style={[styles.subtitleMuted, { color: palette.textMuted }]}>
              后台持续播放 · 支持蓝牙耳机线控
            </Text>
          )}
        </View>
      </View>

      {/* Bottom Controls Stack */}
      <View style={styles.bottomStack}>
        {/* 4-Column High-Frequency Toolbar with Unified Vector Icons */}
        <View style={styles.toolRow}>
          <Pressable onPress={() => setSheet("timer")} style={styles.toolItem}>
            <AppIcon
              name="timer"
              size={22}
              color={timerActive ? palette.accent : palette.textPrimary}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.toolLabel,
                {
                  color: timerActive ? palette.accent : palette.textSecondary,
                  fontWeight: timerActive ? "700" : "500"
                }
              ]}
            >
              {timerLabel}
            </Text>
          </Pressable>

          <Pressable
            disabled={isExternalAudio}
            onPress={() => setSheet("voice")}
            style={[styles.toolItem, { opacity: isExternalAudio ? 0.35 : 1 }]}
          >
            <AppIcon name="voice" size={22} color={palette.textPrimary} />
            <Text numberOfLines={1} style={[styles.toolLabel, { color: palette.textSecondary }]}>
              {isExternalAudio ? "原声轨" : shortVoiceLabel(activeVoiceId)}
            </Text>
          </Pressable>

          <Pressable onPress={() => setSheet("speed")} style={styles.toolItem}>
            <AppIcon name="speed" size={22} color={palette.textPrimary} />
            <Text numberOfLines={1} style={[styles.toolLabel, { color: palette.textSecondary }]}>
              语速 {speed.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}x
            </Text>
          </Pressable>

          <Pressable
            disabled={isExternalAudio}
            onPress={onToggleSubtitle}
            style={[styles.toolItem, { opacity: isExternalAudio ? 0.35 : 1 }]}
          >
            <AppIcon
              name="subtitles"
              size={22}
              color={showSubtitle && !isExternalAudio ? palette.accent : palette.textMuted}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.toolLabel,
                {
                  color: showSubtitle && !isExternalAudio ? palette.accent : palette.textMuted,
                  fontWeight: showSubtitle && !isExternalAudio ? "700" : "500"
                }
              ]}
            >
              {showSubtitle ? "字幕已开" : "字幕已关"}
            </Text>
          </Pressable>
        </View>

        {/* Live Drag Preview Pill */}
        {dragPreviewLabel ? (
          <View style={styles.dragPreviewWrap}>
            <View style={[styles.dragPreviewPill, { backgroundColor: palette.accentDark }]}>
              <Text numberOfLines={1} style={styles.dragPreviewText}>
                {dragPreviewLabel}
              </Text>
            </View>
          </View>
        ) : null}

        {/* Draggable Progress Bar Row with -15s / +15s */}
        <View style={styles.progressRow}>
          <Pressable
            disabled={!isActive}
            onPress={() => onSeekDeltaMs(-15_000)}
            hitSlop={8}
            style={[
              styles.skipCircle,
              { borderColor: palette.border, opacity: isActive ? 1 : 0.4 }
            ]}
          >
            <Text style={[styles.skipCircleText, { color: palette.textPrimary }]}>-15</Text>
          </Pressable>

          <View style={styles.barColumn}>
            <View
              {...progressPanResponder.panHandlers}
              onLayout={handleBarLayout}
              style={styles.barHitArea}
            >
              <View style={[styles.barTrack, { backgroundColor: palette.surfaceMuted }]}>
                <View
                  style={[
                    styles.barFill,
                    {
                      backgroundColor: palette.accent,
                      width: `${Math.round(displayRatio * 100)}%`
                    }
                  ]}
                />
              </View>
              <View
                pointerEvents="none"
                style={[
                  styles.barThumb,
                  {
                    backgroundColor: palette.accent,
                    left: Math.max(0, Math.min(barWidth - 14, displayRatio * barWidth - 7)),
                    transform: [{ scale: dragRatio !== null ? 1.25 : 1 }]
                  }
                ]}
              />
            </View>

            <View style={styles.barMetaRow}>
              <Text style={[styles.barMetaText, { color: palette.textSecondary }]}>
                {!hasAnyItem
                  ? "-- / --"
                  : isExternalAudio
                    ? `${formatDurationMs(effectiveAudioPosMs)} / ${
                        effectiveAudioDurMs > 0
                          ? formatDurationMs(effectiveAudioDurMs)
                          : "--:--"
                      }`
                    : effectiveTotalSegs > 0
                      ? `第 ${effectiveSegIdx + 1} / ${effectiveTotalSegs} 段`
                      : "准备就绪"}
              </Text>
              <Text style={[styles.barMetaText, { color: palette.textMuted }]}>
                {isExternalAudio
                  ? "支持拖动进度条"
                  : estRemainingMins !== null
                    ? `约剩 ${estRemainingMins} 分钟`
                    : ""}
              </Text>
            </View>
          </View>

          <Pressable
            disabled={!isActive}
            onPress={() => onSeekDeltaMs(15_000)}
            hitSlop={8}
            style={[
              styles.skipCircle,
              { borderColor: palette.border, opacity: isActive ? 1 : 0.4 }
            ]}
          >
            <Text style={[styles.skipCircleText, { color: palette.textPrimary }]}>+15</Text>
          </Pressable>
        </View>

        {/* Bottom 5-Key Golden Transport Bar with Unified Vector Icons */}
        <View style={styles.transportRow}>
          <Pressable
            disabled={isExternalAudio || !effectiveItemId}
            onPress={() => onOpenSourceText(effectiveItemId ?? undefined)}
            style={[
              styles.sideAction,
              { opacity: isExternalAudio || !effectiveItemId ? 0.35 : 1 }
            ]}
          >
            <AppIcon name="book" size={22} color={palette.textPrimary} />
            <Text style={[styles.sideActionLabel, { color: palette.textSecondary }]}>原文</Text>
          </Pressable>

          <Pressable
            disabled={!hasAnyItem || (isStandby && isExternalAudio)}
            onPress={() => handleStep(-1)}
            hitSlop={10}
            style={[
              styles.stepBtn,
              { opacity: hasAnyItem && !(isStandby && isExternalAudio) ? 1 : 0.35 }
            ]}
          >
            <AppIcon name="prev" size={24} color={palette.textPrimary} />
          </Pressable>

          <Pressable
            disabled={!hasAnyItem}
            onPress={handlePrimaryPlayPress}
            style={[
              styles.playBtn,
              { backgroundColor: palette.accent, opacity: hasAnyItem ? 1 : 0.4 }
            ]}
          >
            {playback.isBuffering ? (
              <ActivityIndicator size="large" color="#FFFFFF" />
            ) : (
              <AppIcon
                name={playback.isPlaying ? "pause" : "play"}
                size={28}
                color="#FFFFFF"
              />
            )}
          </Pressable>

          <Pressable
            disabled={!hasAnyItem || (isStandby && isExternalAudio)}
            onPress={() => handleStep(1)}
            hitSlop={10}
            style={[
              styles.stepBtn,
              { opacity: hasAnyItem && !(isStandby && isExternalAudio) ? 1 : 0.35 }
            ]}
          >
            <AppIcon name="next" size={24} color={palette.textPrimary} />
          </Pressable>

          <Pressable
            disabled={isExternalAudio || toc.length === 0}
            onPress={() => setSheet("toc")}
            style={[
              styles.sideAction,
              { opacity: isExternalAudio || toc.length === 0 ? 0.35 : 1 }
            ]}
          >
            <AppIcon name="list" size={22} color={palette.textPrimary} />
            <Text style={[styles.sideActionLabel, { color: palette.textSecondary }]}>
              {toc.length > 0 ? `${toc.length} 章` : "目录"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Sheet 1: Sleep Timer */}
      <Modal
        visible={sheet === "timer"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[
              styles.sheetCard,
              {
                backgroundColor: palette.surface,
                paddingBottom: Math.max(insets.bottom + 14, 28)
              }
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />

            <View
              style={[
                styles.sheetInnerBox,
                { backgroundColor: palette.bg, borderColor: palette.border }
              ]}
            >
              <Text
                style={[
                  styles.sheetPrimaryTitle,
                  { color: timerActive ? palette.accent : palette.textPrimary }
                ]}
              >
                {sleepTimerMode === "fixed" && sleepTimerRemainingMs > 0
                  ? `播放 ${formatDurationMs(sleepTimerRemainingMs)} 后平滑淡出关闭`
                  : sleepTimerMode === "end_of_segment"
                    ? isExternalAudio
                      ? "本曲播完后自动暂停"
                      : "当前段落播完后自动暂停"
                    : "定时关闭（锁屏后台精准生效）"}
              </Text>

              <View style={[styles.scaleTrack, { backgroundColor: palette.surfaceMuted }]}>
                {TIMER_PRESETS.map((mins) => {
                  const selected =
                    (mins === 0 && sleepTimerMode === "off") ||
                    (mins > 0 &&
                      sleepTimerMode === "fixed" &&
                      Math.abs(activeTimerMinutes - mins) <= 2);
                  return (
                    <Pressable
                      key={mins}
                      onPress={() => {
                        if (mins === 0) onSetSleepTimer("off", 0);
                        else onSetSleepTimer("fixed", mins);
                      }}
                      style={[
                        styles.scaleOption,
                        selected && {
                          backgroundColor: palette.surface,
                          elevation: 2
                        }
                      ]}
                    >
                      <Text
                        style={[
                          styles.scaleOptionText,
                          {
                            color: selected ? palette.accent : palette.textSecondary,
                            fontWeight: selected ? "800" : "600"
                          }
                        ]}
                      >
                        {mins === 0 ? "关" : `${mins}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[styles.scaleUnitHint, { color: palette.textMuted }]}>
                单位：分钟 · 结束前 3 秒自动音量淡出并保存断点
              </Text>
            </View>

            <View style={styles.timerQuickRow}>
              <Pressable
                onPress={() => {
                  onSetSleepTimer("end_of_segment", 0);
                  setSheet("none");
                }}
                style={[
                  styles.timerQuickCard,
                  {
                    backgroundColor:
                      sleepTimerMode === "end_of_segment" ? palette.accentSoft : palette.bg,
                    borderColor:
                      sleepTimerMode === "end_of_segment" ? palette.accent : palette.border
                  }
                ]}
              >
                <Text
                  style={[
                    styles.timerQuickTitle,
                    {
                      color:
                        sleepTimerMode === "end_of_segment" ? palette.accent : palette.textPrimary
                    }
                  ]}
                >
                  {isExternalAudio ? "本曲结束后关闭" : "播完本段后关闭"}
                </Text>
                <Text style={[styles.timerQuickSub, { color: palette.textMuted }]}>
                  不打断当前句
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  onSetSleepTimer("fixed", lastSleepTimerMinutes);
                  setSheet("none");
                }}
                style={[
                  styles.timerQuickCard,
                  { backgroundColor: palette.bg, borderColor: palette.border }
                ]}
              >
                <Text style={[styles.timerQuickTitle, { color: palette.textPrimary }]}>
                  上次定时时间
                </Text>
                <Text style={[styles.timerQuickSub, { color: palette.accent }]}>
                  {lastSleepTimerMinutes} 分钟
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Sheet 2: Speed Selector */}
      <Modal
        visible={sheet === "speed"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[
              styles.sheetCard,
              {
                backgroundColor: palette.surface,
                paddingBottom: Math.max(insets.bottom + 14, 28)
              }
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
            <View
              style={[
                styles.sheetInnerBox,
                { backgroundColor: palette.bg, borderColor: palette.border }
              ]}
            >
              <View style={styles.sheetHeaderRow}>
                <Text style={[styles.sheetPrimaryTitle, { color: palette.textPrimary }]}>
                  语速设置
                </Text>
                <Text style={[styles.sheetHeaderBadge, { color: palette.accent }]}>
                  当前 {speed}x
                </Text>
              </View>

              <View style={[styles.scaleTrack, { backgroundColor: palette.surfaceMuted }]}>
                {SPEED_PRESETS.map((sp) => {
                  const selected = Math.abs(speed - sp) < 0.04;
                  return (
                    <Pressable
                      key={sp}
                      onPress={() => onSelectSpeed(sp)}
                      style={[
                        styles.scaleOption,
                        selected && {
                          backgroundColor: palette.surface,
                          elevation: 2
                        }
                      ]}
                    >
                      <Text
                        style={[
                          styles.scaleOptionText,
                          {
                            color: selected ? palette.accent : palette.textSecondary,
                            fontWeight: selected ? "800" : "600"
                          }
                        ]}
                      >
                        {sp}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={[styles.scaleUnitHint, { color: palette.textMuted }]}>
                推荐 1.25x 倍速 · 节奏流畅清晰
              </Text>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Sheet 3: Unified Voice Picker (with inline audition) */}
      <VoicePickerSheet
        visible={sheet === "voice"}
        activeVoiceId={activeVoiceId}
        auditioningVoiceId={auditioningVoiceId}
        palette={palette}
        onClose={() => setSheet("none")}
        onSelectVoice={onSelectVoice}
        onAuditionVoice={onAuditionVoice}
      />

      {/* Sheet 4: Unified TOC Sheet */}
      <TocSheet
        visible={sheet === "toc"}
        title={effectiveTitle || "章节目录"}
        headings={toc}
        activeSegmentIndex={effectiveSegIdx}
        palette={palette}
        onClose={() => setSheet("none")}
        onSelectHeading={handleTocSelect}
      />

      {/* Sheet 5: 1-Tap In-Player English Word Pronunciation Fix */}
      <WordFixSheet
        visible={wordFixOpen}
        sentenceText={effectiveSegmentText}
        initialWord={wordFixInitial}
        wordAudioEntries={wordAudioEntries}
        palette={palette}
        onClose={() => setWordFixOpen(false)}
        onAuditionWord={onAuditionWord}
        onFixWord={onFixWord}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 24,
    justifyContent: "space-between"
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: 44
  },
  topIconBtn: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center"
  },
  modePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    height: 32,
    borderRadius: 16,
    borderWidth: 1
  },
  modeDot: {
    width: 7,
    height: 7,
    borderRadius: 4
  },
  modePillText: {
    fontSize: 12.5,
    fontWeight: "600"
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10
  },
  bookCover: {
    width: 208,
    borderRadius: 18,
    borderWidth: 1,
    overflow: "hidden",
    elevation: 4,
    marginBottom: 20
  },
  coverGraphic: {
    height: 168,
    alignItems: "center",
    justifyContent: "center",
    gap: 14
  },
  coverGlyph: {
    fontSize: 48,
    fontWeight: "800"
  },
  coverWaveRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 34
  },
  coverWaveBar: {
    width: 4,
    borderRadius: 2
  },
  coverTitleBox: {
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  coverTitle: {
    fontSize: 14.5,
    fontWeight: "800",
    lineHeight: 20,
    textAlign: "center"
  },
  chapterHeading: {
    fontSize: 15.5,
    fontWeight: "700",
    marginBottom: 10,
    maxWidth: "94%",
    textAlign: "center"
  },
  subtitleWrap: {
    minHeight: 74,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 10
  },
  subtitleContent: {
    alignItems: "center",
    gap: 8
  },
  subtitleText: {
    fontSize: 13.5,
    lineHeight: 22,
    textAlign: "center"
  },
  englishWordInline: {
    fontWeight: "700",
    textDecorationLine: "underline"
  },
  subtitleActionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexWrap: "wrap",
    gap: 8
  },
  inlineCopyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99
  },
  inlineCopyText: {
    fontSize: 11,
    fontWeight: "600"
  },
  inlineFixHint: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99
  },
  inlineFixHintText: {
    fontSize: 11,
    fontWeight: "600"
  },
  subtitleMuted: {
    fontSize: 12.5,
    textAlign: "center"
  },
  bottomStack: {
    gap: 18
  },
  toolRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4
  },
  toolItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 6
  },
  toolLabel: {
    fontSize: 12
  },
  dragPreviewWrap: {
    alignItems: "center",
    marginBottom: -10
  },
  dragPreviewPill: {
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 99,
    maxWidth: "88%"
  },
  dragPreviewText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "700"
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  skipCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center"
  },
  skipCircleText: {
    fontSize: 11.5,
    fontWeight: "700"
  },
  barColumn: {
    flex: 1,
    gap: 4
  },
  barHitArea: {
    height: 28,
    justifyContent: "center",
    position: "relative"
  },
  barTrack: {
    height: 5,
    borderRadius: 3,
    overflow: "hidden"
  },
  barFill: {
    height: 5,
    borderRadius: 3
  },
  barThumb: {
    position: "absolute",
    width: 14,
    height: 14,
    borderRadius: 7,
    top: 7,
    elevation: 2
  },
  barMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  barMetaText: {
    fontSize: 11.5,
    fontWeight: "500"
  },
  transportRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 6,
    marginTop: 2
  },
  sideAction: {
    width: 52,
    alignItems: "center",
    justifyContent: "center",
    gap: 5
  },
  sideActionLabel: {
    fontSize: 11.5,
    fontWeight: "600"
  },
  stepBtn: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center"
  },
  playBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    elevation: 5
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.42)",
    justifyContent: "flex-end"
  },
  sheetCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 14
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 4
  },
  sheetInnerBox: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14
  },
  sheetHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  sheetPrimaryTitle: {
    fontSize: 15.5,
    fontWeight: "700"
  },
  sheetHeaderBadge: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  scaleTrack: {
    flexDirection: "row",
    borderRadius: 24,
    padding: 4,
    alignItems: "center"
  },
  scaleOption: {
    flex: 1,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center"
  },
  scaleOptionText: {
    fontSize: 13.5
  },
  scaleUnitHint: {
    fontSize: 11.5,
    textAlign: "center"
  },
  timerQuickRow: {
    flexDirection: "row",
    gap: 12
  },
  timerQuickCard: {
    flex: 1,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: "center",
    gap: 4
  },
  timerQuickTitle: {
    fontSize: 14,
    fontWeight: "700"
  },
  timerQuickSub: {
    fontSize: 12
  }
});
