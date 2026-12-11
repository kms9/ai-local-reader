import React from "react";
import {
  AudioLines,
  BookOpen,
  ChevronDown,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward
} from "lucide-react";
import type { PlaybackSnapshot } from "@local-ai-reader/domain";
import type { ThemePalette } from "@local-ai-reader/app-host";
import { formatDurationMs } from "../utils/speech-driver";

const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];

interface AudioPlayerScreenProps {
  playback: PlaybackSnapshot;
  palette: ThemePalette;
  onCollapse: () => void;
  onOpenSourceText: () => void;
  onTogglePlay: () => void;
  onStepSegment: (delta: -1 | 1) => void;
  onSeekAudio: (ms: number) => void;
  onReplay15s: () => void;
  onCycleSpeed: (speed: number) => void;
}

export function AudioPlayerScreen({
  playback,
  palette,
  onCollapse,
  onOpenSourceText,
  onTogglePlay,
  onStepSegment,
  onSeekAudio,
  onReplay15s,
  onCycleSpeed
}: AudioPlayerScreenProps) {
  const isExternalAudio = playback.activeItemKind === "audio";
  const nextSpeed = () => {
    const idx = SPEEDS.indexOf(playback.playbackSpeed);
    return SPEEDS[(idx + 1) % SPEEDS.length] ?? 1.0;
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: palette.surface,
        padding: "12px 20px 26px"
      }}
    >
      {/* Top Bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
        <button
          onClick={onCollapse}
          style={{
            width: 36,
            height: 36,
            borderRadius: 999,
            background: palette.surfaceMuted,
            color: palette.textPrimary,
            display: "flex",
            alignItems: "center",
            justifyContent: "center"
          }}
        >
          <ChevronDown size={20} />
        </button>
        <div style={{ fontSize: 12.5, fontWeight: 600, color: palette.textMuted }}>
          {isExternalAudio ? "独立本地音频" : "语音沉浸模式"}
        </div>
        <div style={{ width: 36 }} />
      </div>

      {/* Artwork Card */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 20 }}>
        <div
          style={{
            width: 212,
            height: 212,
            borderRadius: 28,
            background: `linear-gradient(145deg, ${palette.accent}, ${palette.accentDark})`,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            color: "#fff",
            boxShadow: "0 18px 38px rgba(47, 84, 72, 0.25)",
            gap: 10
          }}
        >
          <AudioLines size={68} strokeWidth={1.7} />
          <span style={{ fontSize: 12, opacity: 0.85, letterSpacing: "0.04em" }}>
            {playback.isBuffering ? "正在合成当前段..." : playback.isPlaying ? "正在播放" : "已暂停"}
          </span>
        </div>

        <div style={{ textAlign: "center", maxWidth: "100%", padding: "0 6px" }}>
          <div style={{ fontSize: 19, fontWeight: 700, color: palette.textPrimary, lineHeight: 1.35 }}>
            {playback.activeTitle || "暂无播放内容"}
          </div>
          <div style={{ fontSize: 13, color: palette.textSecondary, marginTop: 6 }}>
            {isExternalAudio
              ? playback.currentHeading
              : playback.currentHeading || `第 ${playback.currentSegmentIndex + 1} 段`}
          </div>
        </div>
      </div>

      {/* Timeline — STRICTLY differentiate External Audio vs Streaming TTS (NO fake total duration / 72%!) */}
      <div style={{ marginBottom: 22 }}>
        {isExternalAudio ? (
          <>
            <input
              type="range"
              min={0}
              max={Math.max(1, playback.audioDurationMs)}
              value={playback.audioPositionMs}
              onChange={(e) => onSeekAudio(Number(e.target.value))}
              className="clean-range"
              style={{ background: palette.surfaceMuted }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: palette.textMuted, marginTop: 6 }}>
              <span>{formatDurationMs(playback.audioPositionMs)}</span>
              <span>{formatDurationMs(playback.audioDurationMs)}</span>
            </div>
          </>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                fontSize: 12.5,
                color: palette.textSecondary
              }}
            >
              <span style={{ fontWeight: 600 }}>
                第 {playback.currentSegmentIndex + 1} / {Math.max(1, playback.totalSegments)} 段
              </span>
              <span style={{ fontSize: 11.5, color: palette.textMuted }}>
                {playback.isBuffering
                  ? "缓冲当前段..."
                  : `滑动窗口 · 后方 ${playback.windowBufferedCount} 段已预取`}
              </span>
            </div>
            <div style={{ height: 4, borderRadius: 99, background: palette.surfaceMuted, overflow: "hidden" }}>
              <div
                style={{
                  height: "100%",
                  width: `${
                    playback.totalSegments > 1
                      ? ((playback.currentSegmentIndex + 1) / playback.totalSegments) * 100
                      : 100
                  }%`,
                  background: palette.accent,
                  transition: "width 0.25s ease"
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Controls */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 4px",
          marginBottom: 24
        }}
      >
        <button
          onClick={onReplay15s}
          title={isExternalAudio ? "后退 15 秒" : "命中临时缓存秒回听"}
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 2,
            color: palette.textSecondary,
            width: 44
          }}
        >
          <RotateCcw size={20} />
          <span style={{ fontSize: 10 }}>-15s</span>
        </button>

        {!isExternalAudio && (
          <button
            onClick={() => onStepSegment(-1)}
            style={{ color: palette.textPrimary, padding: 8 }}
            title="上一段"
          >
            <SkipBack size={22} />
          </button>
        )}

        <button
          onClick={onTogglePlay}
          style={{
            width: 64,
            height: 64,
            borderRadius: 999,
            background: palette.accent,
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 10px 24px rgba(62, 107, 93, 0.34)"
          }}
        >
          {playback.isPlaying ? <Pause size={28} /> : <Play size={28} style={{ marginLeft: 3 }} />}
        </button>

        {!isExternalAudio ? (
          <button
            onClick={() => onStepSegment(1)}
            style={{ color: palette.textPrimary, padding: 8 }}
            title="下一段"
          >
            <SkipForward size={22} />
          </button>
        ) : (
          <button
            onClick={() => onSeekAudio(playback.audioPositionMs + 15_000)}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 2,
              color: palette.textSecondary,
              width: 44
            }}
          >
            <RotateCw size={20} />
            <span style={{ fontSize: 10 }}>+15s</span>
          </button>
        )}

        <button
          onClick={() => onCycleSpeed(nextSpeed())}
          style={{
            width: 44,
            height: 32,
            borderRadius: 10,
            background: palette.surfaceMuted,
            color: palette.textPrimary,
            fontSize: 12.5,
            fontWeight: 700
          }}
        >
          {playback.playbackSpeed}x
        </button>
      </div>

      {/* Bottom Action Bar */}
      <div style={{ display: "flex", gap: 10 }}>
        {!isExternalAudio ? (
          <button
            onClick={onOpenSourceText}
            style={{
              flex: 1,
              padding: "12px 14px",
              borderRadius: 14,
              background: palette.accentSoft,
              color: palette.accent,
              fontSize: 13.5,
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 8
            }}
          >
            <BookOpen size={16} /> 查看原文（同屏听读不断音）
          </button>
        ) : (
          <div
            style={{
              flex: 1,
              padding: "11px 14px",
              borderRadius: 14,
              background: palette.surfaceMuted,
              color: palette.textMuted,
              fontSize: 12.5,
              textAlign: "center"
            }}
          >
            外部独立音频 · 受保护资产（永不自动清理）
          </div>
        )}
      </div>
    </div>
  );
}
