import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent
} from "react-native";
import type { HeadingItem, PlaybackSnapshot, ReadingTheme } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { SleepTimerMode } from "local-media-tts";
import { KOKORO_CURATED_VOICES, SPEED_PRESETS, formatDurationMs } from "../types";

interface AudioPlayerScreenProps {
  playback: PlaybackSnapshot;
  currentSegmentText: string;
  totalChars: number;
  toc: HeadingItem[];
  activeVoiceId: number;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingMs: number;
  lastSleepTimerMinutes: number;
  showSubtitle: boolean;
  readingTheme: ReadingTheme;
  palette: ThemePalette;
  onCollapse: () => void;
  onOpenSourceText: () => void;
  onTogglePlay: () => void;
  onStepSegment: (delta: number) => void;
  onJumpToSegment: (segmentIndex: number) => void;
  onSeekAudio: (positionMs: number) => void;
  onSeekDeltaMs: (deltaMs: number) => void;
  onSelectSpeed: (speed: number) => void;
  onSelectVoice: (voiceId: number) => void;
  onSetSleepTimer: (mode: SleepTimerMode, durationMinutes?: number) => void;
  onToggleSubtitle: () => void;
  onToggleTheme: () => void;
}

type ActiveSheet = "none" | "timer" | "voice" | "speed" | "toc";

const TIMER_PRESETS = [0, 15, 30, 45, 60, 90];

function shortVoiceLabel(voiceId: number): string {
  const found = KOKORO_CURATED_VOICES.find((v) => v.id === voiceId);
  if (!found) return "知性女声";
  // Extract crisp short label before parenthesis, e.g. "知性中文女声" -> "知性女声"
  const base = found.label.split("（")[0] ?? found.label;
  return base.replace("中文", "").slice(0, 6);
}

export function AudioPlayerScreen({
  playback,
  currentSegmentText,
  totalChars,
  toc,
  activeVoiceId,
  sleepTimerMode,
  sleepTimerRemainingMs,
  lastSleepTimerMinutes,
  showSubtitle,
  readingTheme,
  palette,
  onCollapse,
  onOpenSourceText,
  onTogglePlay,
  onStepSegment,
  onJumpToSegment,
  onSeekAudio,
  onSeekDeltaMs,
  onSelectSpeed,
  onSelectVoice,
  onSetSleepTimer,
  onToggleSubtitle,
  onToggleTheme
}: AudioPlayerScreenProps) {
  const [barWidth, setBarWidth] = useState(1);
  const [sheet, setSheet] = useState<ActiveSheet>("none");

  const isExternalAudio = playback.activeItemKind === "audio";
  const speed = playback.playbackSpeed || 1.25;

  const progressRatio = isExternalAudio
    ? playback.audioDurationMs > 0
      ? Math.min(1, playback.audioPositionMs / playback.audioDurationMs)
      : 0
    : playback.totalSegments > 0
      ? Math.min(1, (playback.currentSegmentIndex + 1) / playback.totalSegments)
      : 0;

  // Honest estimated remaining reading minutes for streaming TTS (~260 Chinese chars/min at 1.0x)
  const estRemainingMins = useMemo(() => {
    if (isExternalAudio || totalChars <= 0 || playback.totalSegments <= 0) return null;
    const remRatio = Math.max(0, 1 - progressRatio);
    const remChars = totalChars * remRatio;
    const mins = Math.max(1, Math.round(remChars / (260 * Math.max(0.5, speed))));
    return mins;
  }, [isExternalAudio, totalChars, playback.totalSegments, progressRatio, speed]);

  const activeTocIndex = useMemo(() => {
    if (toc.length === 0) return -1;
    let active = 0;
    for (let i = 0; i < toc.length; i++) {
      if (toc[i]!.segmentIndex <= playback.currentSegmentIndex) active = i;
      else break;
    }
    return active;
  }, [toc, playback.currentSegmentIndex]);

  const handleBarLayout = (e: LayoutChangeEvent) => {
    setBarWidth(Math.max(1, e.nativeEvent.layout.width));
  };

  const handleSeekPress = (e: GestureResponderEvent) => {
    const x = Math.max(0, Math.min(barWidth, e.nativeEvent.locationX));
    const ratio = x / barWidth;
    if (isExternalAudio) {
      if (playback.audioDurationMs <= 0) return;
      onSeekAudio(Math.round(ratio * playback.audioDurationMs));
      return;
    }
    if (playback.totalSegments > 0) {
      const targetSeg = Math.min(
        playback.totalSegments - 1,
        Math.max(0, Math.floor(ratio * playback.totalSegments))
      );
      onJumpToSegment(targetSeg);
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
    <View style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <Pressable onPress={onCollapse} hitSlop={10} style={styles.topIconBtn}>
          <Text style={[styles.chevronText, { color: palette.textPrimary }]}>⌄</Text>
        </Pressable>

        <View
          style={[
            styles.modePill,
            { backgroundColor: palette.surface, borderColor: palette.border }
          ]}
        >
          <View style={[styles.modeDot, { backgroundColor: palette.accent }]} />
          <Text style={[styles.modePillText, { color: palette.textPrimary }]}>
            {isExternalAudio ? "纯听 · 本地音频" : "纯听 · 离线语音"}
          </Text>
        </View>

        <Pressable onPress={onToggleTheme} hitSlop={10} style={styles.topIconBtn}>
          <Text style={[styles.themeIconText, { color: palette.textPrimary }]}>
            {readingTheme === "dark" ? "☀" : "☾"}
          </Text>
        </Pressable>
      </View>

      {/* Center Book-Cover Card + Chapter + Optional Subtitle */}
      <View style={styles.center}>
        <View
          style={[
            styles.bookCover,
            {
              backgroundColor: palette.surface,
              borderColor: palette.border
            }
          ]}
        >
          <View
            style={[
              styles.coverGraphic,
              {
                backgroundColor: isExternalAudio ? palette.warningSoft : palette.accentSoft
              }
            ]}
          >
            <Text
              style={[
                styles.coverGlyph,
                { color: isExternalAudio ? palette.warning : palette.accent }
              ]}
            >
              {isExternalAudio ? "♪" : "读"}
            </Text>
            <View
              style={[
                styles.coverWaveRow,
                { opacity: playback.isPlaying ? 1 : 0.45 }
              ]}
            >
              {[12, 22, 16, 28, 18, 10].map((h, i) => (
                <View
                  key={i}
                  style={[
                    styles.coverWaveBar,
                    {
                      height: h,
                      backgroundColor: isExternalAudio ? palette.warning : palette.accent
                    }
                  ]}
                />
              ))}
            </View>
          </View>

          <View style={styles.coverTitleBox}>
            <Text numberOfLines={2} style={[styles.coverTitle, { color: palette.textPrimary }]}>
              {playback.activeTitle || "Local AI MD Reader"}
            </Text>
          </View>
        </View>

        {/* Chapter / Heading */}
        <Text numberOfLines={1} style={[styles.chapterHeading, { color: palette.textPrimary }]}>
          {playback.currentHeading ||
            (isExternalAudio
              ? "本地音频播放"
              : `第 ${playback.currentSegmentIndex + 1} / ${Math.max(1, playback.totalSegments)} 段`)}
        </Text>

        {/* Optional Gentle Subtitle Area (toggled by 4th toolbar item) */}
        <View style={styles.subtitleWrap}>
          {showSubtitle && !isExternalAudio && currentSegmentText ? (
            <Pressable onPress={onToggleSubtitle}>
              <Text numberOfLines={3} style={[styles.subtitleText, { color: palette.textSecondary }]}>
                {currentSegmentText}
              </Text>
            </Pressable>
          ) : !showSubtitle && !isExternalAudio ? (
            <Text style={[styles.subtitleMuted, { color: palette.textMuted }]}>
              纯听无字幕模式 · 锁屏后台持续播放
            </Text>
          ) : (
            <Text style={[styles.subtitleMuted, { color: palette.textMuted }]}>
              MediaSession 后台保活 · 支持蓝牙耳机线控
            </Text>
          )}
        </View>
      </View>

      {/* Bottom Controls Stack */}
      <View style={styles.bottomStack}>
        {/* 4-Column High-Frequency Toolbar (WeRead-style) */}
        <View style={styles.toolRow}>
          <Pressable onPress={() => setSheet("timer")} style={styles.toolItem}>
            <Text
              style={[
                styles.toolIcon,
                { color: timerActive ? palette.accent : palette.textPrimary }
              ]}
            >
              ⏱
            </Text>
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
            <Text style={[styles.toolIcon, { color: palette.textPrimary }]}>◉</Text>
            <Text numberOfLines={1} style={[styles.toolLabel, { color: palette.textSecondary }]}>
              {isExternalAudio ? "原声轨" : shortVoiceLabel(activeVoiceId)}
            </Text>
          </Pressable>

          <Pressable onPress={() => setSheet("speed")} style={styles.toolItem}>
            <Text style={[styles.toolIcon, { color: palette.textPrimary }]}>◔</Text>
            <Text numberOfLines={1} style={[styles.toolLabel, { color: palette.textSecondary }]}>
              语速 {speed.toFixed(2).replace(/\.00$/, ".0").replace(/(\.\d)0$/, "$1")}x
            </Text>
          </Pressable>

          <Pressable
            disabled={isExternalAudio}
            onPress={onToggleSubtitle}
            style={[styles.toolItem, { opacity: isExternalAudio ? 0.35 : 1 }]}
          >
            <Text
              style={[
                styles.toolIcon,
                { color: showSubtitle && !isExternalAudio ? palette.accent : palette.textMuted }
              ]}
            >
              ▤
            </Text>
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

        {/* Progress Bar Row with -15s / +15s */}
        <View style={styles.progressRow}>
          <Pressable
            onPress={() => onSeekDeltaMs(-15_000)}
            hitSlop={8}
            style={[styles.skipCircle, { borderColor: palette.border }]}
          >
            <Text style={[styles.skipCircleText, { color: palette.textPrimary }]}>-15</Text>
          </Pressable>

          <View style={styles.barColumn}>
            <Pressable onPress={handleSeekPress} onLayout={handleBarLayout} style={styles.barHitArea}>
              <View style={[styles.barTrack, { backgroundColor: palette.surfaceMuted }]}>
                <View
                  style={[
                    styles.barFill,
                    {
                      backgroundColor: palette.accent,
                      width: `${Math.round(progressRatio * 100)}%`
                    }
                  ]}
                />
              </View>
            </Pressable>

            <View style={styles.barMetaRow}>
              <Text style={[styles.barMetaText, { color: palette.textSecondary }]}>
                {isExternalAudio
                  ? `${formatDurationMs(playback.audioPositionMs)} / ${
                      playback.audioDurationMs > 0
                        ? formatDurationMs(playback.audioDurationMs)
                        : "--:--"
                    }`
                  : `第 ${playback.currentSegmentIndex + 1} / ${Math.max(1, playback.totalSegments)} 段`}
              </Text>
              <Text style={[styles.barMetaText, { color: palette.textMuted }]}>
                {isExternalAudio
                  ? "可点按进度条跳转"
                  : estRemainingMins !== null
                    ? `约剩 ${estRemainingMins} 分钟`
                    : `已预取 ${playback.windowBufferedCount} 段`}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => onSeekDeltaMs(15_000)}
            hitSlop={8}
            style={[styles.skipCircle, { borderColor: palette.border }]}
          >
            <Text style={[styles.skipCircleText, { color: palette.textPrimary }]}>+15</Text>
          </Pressable>
        </View>

        {/* Bottom 5-Key Golden Transport Bar (WeRead layout) */}
        <View style={styles.transportRow}>
          <Pressable
            disabled={isExternalAudio || !playback.activeItemId}
            onPress={onOpenSourceText}
            style={[
              styles.sideAction,
              { opacity: isExternalAudio || !playback.activeItemId ? 0.35 : 1 }
            ]}
          >
            <Text style={[styles.sideActionIcon, { color: palette.textPrimary }]}>📖</Text>
            <Text style={[styles.sideActionLabel, { color: palette.textSecondary }]}>原文</Text>
          </Pressable>

          <Pressable onPress={() => onStepSegment(-1)} hitSlop={10} style={styles.stepBtn}>
            <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>⏮</Text>
          </Pressable>

          <Pressable
            onPress={onTogglePlay}
            style={[styles.playBtn, { backgroundColor: palette.accent }]}
          >
            {playback.isBuffering ? (
              <ActivityIndicator size="large" color="#FFFFFF" />
            ) : (
              <Text style={styles.playBtnText}>{playback.isPlaying ? "❚❚" : "▶"}</Text>
            )}
          </Pressable>

          <Pressable onPress={() => onStepSegment(1)} hitSlop={10} style={styles.stepBtn}>
            <Text style={[styles.stepBtnText, { color: palette.textPrimary }]}>⏭</Text>
          </Pressable>

          <Pressable
            disabled={isExternalAudio || toc.length === 0}
            onPress={() => setSheet("toc")}
            style={[
              styles.sideAction,
              { opacity: isExternalAudio || toc.length === 0 ? 0.35 : 1 }
            ]}
          >
            <Text style={[styles.sideActionIcon, { color: palette.textPrimary }]}>☰</Text>
            <Text style={[styles.sideActionLabel, { color: palette.textSecondary }]}>
              {toc.length > 0 ? `${toc.length} 章` : "目录"}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Sheet 1: Sleep Timer (WeRead-style) */}
      <Modal
        visible={sheet === "timer"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[styles.sheetCard, { backgroundColor: palette.surface }]}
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

      {/* Sheet 2: Speed Selector (WeRead-style) */}
      <Modal
        visible={sheet === "speed"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[styles.sheetCard, { backgroundColor: palette.surface }]}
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
                推荐 1.25x 原生倍速 · 音质清晰且节奏流畅
              </Text>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Sheet 3: Voice Picker (WeRead-style) */}
      <Modal
        visible={sheet === "voice"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[styles.sheetCard, styles.sheetTallCard, { backgroundColor: palette.surface }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
            <Text style={[styles.sheetListTitle, { color: palette.textPrimary }]}>
              选择朗读音色（Kokoro FP32 本地）
            </Text>
            <FlatList
              data={KOKORO_CURATED_VOICES}
              keyExtractor={(v) => String(v.id)}
              renderItem={({ item }) => {
                const selected = item.id === activeVoiceId;
                const badgeBg =
                  item.group === "中文女声"
                    ? "#FCE7F3"
                    : item.group === "中文男声"
                      ? "#DBEAFE"
                      : palette.accentSoft;
                const badgeFg =
                  item.group === "中文女声"
                    ? "#BE185D"
                    : item.group === "中文男声"
                      ? "#1D4ED8"
                      : palette.accent;
                return (
                  <Pressable
                    onPress={() => {
                      onSelectVoice(item.id);
                      setSheet("none");
                    }}
                    style={[styles.voiceRow, { borderBottomColor: palette.border }]}
                  >
                    <View style={[styles.voiceAvatar, { backgroundColor: badgeBg }]}>
                      <Text style={[styles.voiceAvatarText, { color: badgeFg }]}>
                        {item.group === "中文女声" ? "女" : item.group === "中文男声" ? "男" : "双"}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.voiceName,
                          {
                            color: selected ? palette.accent : palette.textPrimary,
                            fontWeight: selected ? "700" : "500"
                          }
                        ]}
                      >
                        {item.label}
                      </Text>
                      <Text style={[styles.voiceGroup, { color: palette.textMuted }]}>
                        {item.group} · 24kHz 纯离线
                      </Text>
                    </View>
                    {selected ? (
                      <Text style={[styles.checkMark, { color: palette.accent }]}>✓</Text>
                    ) : null}
                  </Pressable>
                );
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Sheet 4: Chapter Catalog (WeRead-style) */}
      <Modal
        visible={sheet === "toc"}
        transparent
        animationType="slide"
        onRequestClose={() => setSheet("none")}
      >
        <Pressable style={styles.sheetBackdrop} onPress={() => setSheet("none")}>
          <Pressable
            style={[styles.sheetCard, styles.sheetTallCard, { backgroundColor: palette.surface }]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={[styles.sheetHandle, { backgroundColor: palette.border }]} />
            <Text numberOfLines={1} style={[styles.sheetListTitle, { color: palette.textPrimary }]}>
              {playback.activeTitle || "章节目录"}（共 {toc.length} 节）
            </Text>
            <FlatList
              data={toc}
              keyExtractor={(t) => t.id}
              renderItem={({ item, index }) => {
                const active = index === activeTocIndex;
                return (
                  <Pressable
                    onPress={() => {
                      onJumpToSegment(item.segmentIndex);
                      setSheet("none");
                    }}
                    style={[
                      styles.tocRow,
                      {
                        borderBottomColor: palette.border,
                        paddingLeft: 12 + Math.max(0, item.level - 1) * 14
                      }
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.tocTitle,
                        {
                          color: active ? palette.accent : palette.textPrimary,
                          fontWeight: active ? "700" : "500"
                        }
                      ]}
                    >
                      {active ? "▶ " : ""}
                      {item.text}
                    </Text>
                    <Text style={[styles.tocMeta, { color: palette.textMuted }]}>
                      第 {item.segmentIndex + 1} 段
                    </Text>
                  </Pressable>
                );
              }}
            />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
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
  chevronText: {
    fontSize: 28,
    lineHeight: 28,
    marginTop: -6
  },
  themeIconText: {
    fontSize: 19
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
    fontWeight: "700"
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12
  },
  bookCover: {
    width: 204,
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    elevation: 4,
    marginBottom: 18
  },
  coverGraphic: {
    height: 172,
    alignItems: "center",
    justifyContent: "center",
    gap: 14
  },
  coverGlyph: {
    fontSize: 54,
    fontWeight: "800"
  },
  coverWaveRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 5,
    height: 28
  },
  coverWaveBar: {
    width: 4,
    borderRadius: 2
  },
  coverTitleBox: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    minHeight: 68,
    justifyContent: "center"
  },
  coverTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    lineHeight: 21
  },
  chapterHeading: {
    fontSize: 15,
    fontWeight: "700",
    textAlign: "center",
    paddingHorizontal: 16
  },
  subtitleWrap: {
    minHeight: 66,
    marginTop: 10,
    paddingHorizontal: 14,
    justifyContent: "center",
    alignItems: "center"
  },
  subtitleText: {
    fontSize: 13.5,
    lineHeight: 21,
    textAlign: "center"
  },
  subtitleMuted: {
    fontSize: 12,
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
    gap: 5,
    paddingVertical: 6
  },
  toolIcon: {
    fontSize: 21
  },
  toolLabel: {
    fontSize: 11.5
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
    borderWidth: 1.4,
    alignItems: "center",
    justifyContent: "center"
  },
  skipCircleText: {
    fontSize: 11,
    fontWeight: "700"
  },
  barColumn: {
    flex: 1
  },
  barHitArea: {
    paddingVertical: 10
  },
  barTrack: {
    height: 5,
    borderRadius: 99,
    overflow: "hidden"
  },
  barFill: {
    height: 5,
    borderRadius: 99
  },
  barMetaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 2
  },
  barMetaText: {
    fontSize: 11,
    fontWeight: "600"
  },
  transportRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
    paddingTop: 2
  },
  sideAction: {
    width: 52,
    alignItems: "center",
    justifyContent: "center",
    gap: 4
  },
  sideActionIcon: {
    fontSize: 20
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
  stepBtnText: {
    fontSize: 22
  },
  playBtn: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: "center",
    justifyContent: "center",
    elevation: 5
  },
  playBtnText: {
    color: "#FFFFFF",
    fontSize: 24,
    fontWeight: "700"
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.42)",
    justifyContent: "flex-end"
  },
  sheetCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 28,
    gap: 14
  },
  sheetTallCard: {
    maxHeight: "66%"
  },
  sheetHandle: {
    width: 40,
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
    fontSize: 15,
    fontWeight: "700"
  },
  sheetHeaderBadge: {
    fontSize: 13,
    fontWeight: "700"
  },
  scaleTrack: {
    flexDirection: "row",
    borderRadius: 24,
    padding: 4,
    gap: 4
  },
  scaleOption: {
    flex: 1,
    height: 40,
    borderRadius: 20,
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
    gap: 10
  },
  timerQuickCard: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: "center",
    gap: 3
  },
  timerQuickTitle: {
    fontSize: 14,
    fontWeight: "700"
  },
  timerQuickSub: {
    fontSize: 12
  },
  sheetListTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    paddingHorizontal: 4,
    paddingBottom: 4
  },
  voiceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth
  },
  voiceAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center"
  },
  voiceAvatarText: {
    fontSize: 14,
    fontWeight: "800"
  },
  voiceName: {
    fontSize: 14.5
  },
  voiceGroup: {
    fontSize: 11.5,
    marginTop: 2
  },
  checkMark: {
    fontSize: 18,
    fontWeight: "800"
  },
  tocRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 13,
    paddingRight: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10
  },
  tocTitle: {
    flex: 1,
    fontSize: 14
  },
  tocMeta: {
    fontSize: 11.5
  }
});
