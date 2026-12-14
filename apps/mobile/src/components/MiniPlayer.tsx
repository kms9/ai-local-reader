import React from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { PlaybackSnapshot } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import type { SleepTimerMode } from "local-media-tts";
import { formatDurationMs } from "../types";
import { AppIcon } from "./AppIcons";

interface MiniPlayerProps {
  playback: PlaybackSnapshot;
  sleepTimerMode?: SleepTimerMode;
  sleepTimerRemainingMs?: number;
  palette: ThemePalette;
  showMenuHandle?: boolean;
  onOpenMenu?: () => void;
  onExpand: () => void;
  onTogglePlay: () => void;
  onClose: () => void;
}

/**
 * WeChat-Read style compact bottom-attached MiniPlayer (~56dp).
 * Rendered on Materials tab and inside Document Workspace (with optional menu handle/button).
 */
export function MiniPlayer({
  playback,
  sleepTimerMode = "off",
  sleepTimerRemainingMs = 0,
  palette,
  showMenuHandle = false,
  onOpenMenu,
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
      ? ` · 定时 ${formatDurationMs(sleepTimerRemainingMs)}`
      : sleepTimerMode === "end_of_segment"
        ? " · 本段后停"
        : "";

  const subtitle = isExternalAudio
    ? `${formatDurationMs(playback.audioPositionMs)} / ${
        playback.audioDurationMs > 0 ? formatDurationMs(playback.audioDurationMs) : "--:--"
      } · ${playback.playbackSpeed.toFixed(2).replace(/\.00$/, ".0")}x${timerBadge}`
    : playback.isBuffering
      ? `正在缓冲 · ${playback.playbackSpeed}x${timerBadge}`
      : `第 ${playback.currentSegmentIndex + 1} / ${Math.max(1, playback.totalSegments)} 段 · ${playback.playbackSpeed}x${
          playback.currentHeading ? ` · ${playback.currentHeading}` : ""
        }${timerBadge}`;

  return (
    <Pressable
      onPress={onExpand}
      style={[
        styles.bar,
        {
          backgroundColor: palette.surfaceElevated,
          borderTopColor: palette.border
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

      {showMenuHandle && (
        <View style={styles.handleWrap}>
          <View style={[styles.handlePill, { backgroundColor: palette.border }]} />
        </View>
      )}

      <View style={styles.row}>
        <View
          style={[
            styles.badge,
            { backgroundColor: isExternalAudio ? palette.warningSoft : palette.accentSoft }
          ]}
        >
          <AppIcon
            name={isExternalAudio ? "music" : "headphones"}
            size={17}
            color={isExternalAudio ? palette.warning : palette.accent}
          />
        </View>

        <View style={styles.meta}>
          <Text numberOfLines={1} style={[styles.title, { color: palette.textPrimary }]}>
            {playback.activeTitle || "正在播放"}
          </Text>
          <Text numberOfLines={1} style={[styles.subtitle, { color: palette.textSecondary }]}>
            {subtitle}
          </Text>
        </View>

        {onOpenMenu && (
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              onOpenMenu();
            }}
            hitSlop={8}
            accessibilityLabel="阅读菜单"
            style={[styles.menuBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <AppIcon name="list" size={15} color={palette.textPrimary} />
          </Pressable>
        )}

        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          hitSlop={8}
          accessibilityLabel={playback.isPlaying ? "暂停播放" : "继续播放"}
          style={[styles.playBtn, { backgroundColor: palette.accent }]}
        >
          {playback.isBuffering ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <AppIcon
              name={playback.isPlaying ? "pause" : "play"}
              size={14}
              color="#FFFFFF"
            />
          )}
        </Pressable>

        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            onClose();
          }}
          hitSlop={8}
          accessibilityLabel="关闭播放器"
          style={styles.closeBtn}
        >
          <AppIcon name="close" size={14} color={palette.textMuted} />
        </Pressable>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    overflow: "hidden"
  },
  progressTrack: {
    height: 2.5,
    width: "100%"
  },
  progressFill: {
    height: 2.5
  },
  handleWrap: {
    alignItems: "center",
    paddingTop: 5,
    marginBottom: -3
  },
  handlePill: {
    width: 30,
    height: 3.5,
    borderRadius: 2
  },
  row: {
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    gap: 10
  },
  menuBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center"
  },
  badge: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center"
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
    marginTop: 1.5
  },
  playBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center"
  },
  closeBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center"
  }
});
