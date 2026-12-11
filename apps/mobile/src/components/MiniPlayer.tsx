import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { PlaybackSnapshot } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { SleepTimerMode } from "local-media-tts";
import { formatDurationMs } from "../types";

interface MiniPlayerProps {
  playback: PlaybackSnapshot;
  sleepTimerMode?: SleepTimerMode;
  sleepTimerRemainingMs?: number;
  palette: ThemePalette;
  onExpand: () => void;
  onTogglePlay: () => void;
  onClose: () => void;
}

export function MiniPlayer({
  playback,
  sleepTimerMode = "off",
  sleepTimerRemainingMs = 0,
  palette,
  onExpand,
  onTogglePlay,
  onClose
}: MiniPlayerProps) {
  if (!playback.activeItemId && !playback.isPlaying && !playback.isBuffering && !playback.activeTitle) {
    return null;
  }

  const isExternalAudio = playback.activeItemKind === "audio";
  const progressRatio = isExternalAudio
    ? playback.audioDurationMs > 0
      ? Math.min(1, playback.audioPositionMs / playback.audioDurationMs)
      : 0
    : playback.totalSegments > 0
      ? Math.min(1, (playback.currentSegmentIndex + 1) / playback.totalSegments)
      : 0;

  const timerBadge =
    sleepTimerMode === "fixed" && sleepTimerRemainingMs > 0
      ? ` · ⏱ ${formatDurationMs(sleepTimerRemainingMs)}`
      : sleepTimerMode === "end_of_segment"
        ? " · ⏱ 本段后停"
        : "";

  const subtitle = isExternalAudio
    ? `${formatDurationMs(playback.audioPositionMs)} / ${
        playback.audioDurationMs > 0 ? formatDurationMs(playback.audioDurationMs) : "--:--"
      } · ${playback.playbackSpeed.toFixed(2).replace(/\.00$/, ".0")}x${timerBadge}`
    : playback.isBuffering
      ? `离线合成缓冲中 · ${playback.playbackSpeed}x${timerBadge}`
      : `第 ${playback.currentSegmentIndex + 1} / ${Math.max(1, playback.totalSegments)} 段 · ${playback.playbackSpeed}x${
          playback.currentHeading ? ` · ${playback.currentHeading}` : ""
        }${timerBadge}`;

  return (
    <View style={[styles.wrap, { backgroundColor: palette.bg }]}>
      <Pressable
        onPress={onExpand}
        style={[
          styles.card,
          {
            backgroundColor: palette.surfaceElevated,
            borderColor: palette.border
          }
        ]}
      >
        <View style={[styles.progressTrack, { backgroundColor: palette.surfaceMuted }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: palette.accent,
                width: `${Math.round(progressRatio * 100)}%`
              }
            ]}
          />
        </View>

        <View style={styles.row}>
          <View style={[styles.badge, { backgroundColor: palette.accentSoft }]}>
            <Text style={[styles.badgeIcon, { color: palette.accent }]}>
              {isExternalAudio ? "♪" : "◉"}
            </Text>
          </View>

          <View style={styles.meta}>
            <Text numberOfLines={1} style={[styles.title, { color: palette.textPrimary }]}>
              {playback.activeTitle || "正在播放"}
            </Text>
            <Text numberOfLines={1} style={[styles.subtitle, { color: palette.textSecondary }]}>
              {subtitle}
            </Text>
          </View>

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              onTogglePlay();
            }}
            hitSlop={8}
            style={[styles.playBtn, { backgroundColor: palette.accent }]}
          >
            {playback.isBuffering ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.playBtnText}>{playback.isPlaying ? "❚❚" : "▶"}</Text>
            )}
          </Pressable>

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              onClose();
            }}
            hitSlop={8}
            style={[styles.closeBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <Text style={[styles.closeBtnText, { color: palette.textSecondary }]}>✕</Text>
          </Pressable>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 6
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
    elevation: 3
  },
  progressTrack: {
    height: 3,
    width: "100%"
  },
  progressFill: {
    height: 3
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10
  },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  badgeIcon: {
    fontSize: 16,
    fontWeight: "700"
  },
  meta: {
    flex: 1,
    minWidth: 0
  },
  title: {
    fontSize: 13.5,
    fontWeight: "700"
  },
  subtitle: {
    fontSize: 11.5,
    marginTop: 2
  },
  playBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center"
  },
  playBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700"
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center"
  },
  closeBtnText: {
    fontSize: 12,
    fontWeight: "700"
  }
});
