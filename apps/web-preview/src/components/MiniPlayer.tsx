import React from "react";
import { AudioLines, Pause, Play, X } from "lucide-react";
import type { PlaybackSnapshot } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { formatDurationMs } from "../utils/speech-driver";

interface MiniPlayerProps {
  playback: PlaybackSnapshot;
  palette: ThemePalette;
  onExpand: () => void;
  onTogglePlay: () => void;
  onClose: () => void;
}

export function MiniPlayer({
  playback,
  palette,
  onExpand,
  onTogglePlay,
  onClose
}: MiniPlayerProps) {
  if (!playback.activeItemId) return null;

  const isAudio = playback.activeItemKind === "audio";
  const progressPct = isAudio
    ? playback.audioDurationMs > 0
      ? (playback.audioPositionMs / playback.audioDurationMs) * 100
      : 0
    : playback.totalSegments > 1
      ? (playback.currentSegmentIndex / (playback.totalSegments - 1)) * 100
      : 0;

  // Strictly NO fake full-article duration for streaming TTS!
  const subtitle = isAudio
    ? `${formatDurationMs(playback.audioPositionMs)} / ${formatDurationMs(playback.audioDurationMs)}`
    : playback.isBuffering
      ? `第 ${playback.currentSegmentIndex + 1} / ${playback.totalSegments} 段 · 缓冲中...`
      : `第 ${playback.currentSegmentIndex + 1} / ${playback.totalSegments} 段 · ${playback.playbackSpeed}x`;

  return (
    <div
      style={{
        margin: "0 12px 8px",
        background: palette.surfaceElevated,
        border: `1px solid ${palette.border}`,
        borderRadius: 16,
        overflow: "hidden",
        boxShadow: "0 6px 18px rgba(24, 42, 34, 0.08)"
      }}
    >
      <div
        onClick={onExpand}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "9px 10px 8px",
          cursor: "pointer"
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            background: palette.accent,
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0
          }}
        >
          <AudioLines size={18} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              color: palette.textPrimary,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis"
            }}
          >
            {playback.activeTitle}
          </div>
          <div style={{ fontSize: 11.5, color: palette.textMuted, marginTop: 1 }}>{subtitle}</div>
        </div>
        <button
          aria-label={playback.isPlaying ? "暂停" : "播放"}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePlay();
          }}
          style={{
            width: 32,
            height: 32,
            borderRadius: 999,
            background: palette.accentSoft,
            color: palette.accent,
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
        >
          {playback.isPlaying ? <Pause size={16} /> : <Play size={16} style={{ marginLeft: 1 }} />}
        </button>
        <button
          aria-label="关闭迷你播放器"
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          style={{
            width: 28,
            height: 28,
            borderRadius: 999,
            color: palette.textMuted,
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
        >
          <X size={16} />
        </button>
      </div>
      <div style={{ height: 2.5, background: palette.surfaceMuted, width: "100%" }}>
        <div
          style={{
            height: "100%",
            width: `${Math.max(2, Math.min(100, progressPct))}%`,
            background: palette.accent,
            transition: "width 0.25s ease"
          }}
        />
      </div>
    </div>
  );
}
