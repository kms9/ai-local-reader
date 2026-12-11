import type {
  PlaybackSnapshot,
  ReaderItem,
  ReadingTheme,
  SanitizationPolicy,
  WorkspaceMode
} from "@local-ai-reader/domain";
import type { TtsModelId } from "local-media-tts";

export type MainTab = "library" | "files" | "settings";

export type ActiveOverlay =
  | { type: "none" }
  | { type: "workspace"; itemId: string; initialMode: WorkspaceMode }
  | { type: "audioPlayer" };

export type ItemSource = "saf" | "local" | "imported_audio" | "sample";

export interface MobileReaderItem extends ReaderItem {
  source: ItemSource;
  safDocumentId?: string;
  safUri?: string;
  safLastModifiedMs?: number;
}

export interface MobileFolderNode {
  path: string;
  name: string;
  parentPath: string | null;
  safDocumentId?: string;
}

export interface MobileVoiceOption {
  id: number;
  label: string;
  group: "中文女声" | "中文男声" | "中英双语";
}

export interface MobileVoiceModel {
  id: TtsModelId;
  name: string;
  badge: string;
  recommended?: boolean;
  description: string;
  sizeLabel: string;
  sampleRate: number;
  defaultThreads: number;
  ready: boolean;
  voices: MobileVoiceOption[];
}

export interface MobileSettings {
  activeModelId: TtsModelId;
  activeVoiceId: number;
  playbackSpeed: number;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  ephemeralLimitMb: number;
  wordAudioEnabled: boolean;
  wordAudioVoiceId: "stella" | "tide";
  deepseekApiKey: string;
  lastSleepTimerMinutes: number;
  pureListenShowSubtitle: boolean;
  policy: SanitizationPolicy;
}

export interface SaveDocumentResult {
  ok: boolean;
  conflict?: boolean;
  externalLastModifiedMs?: number;
  error?: string;
}

export interface CustomPronunciationItem {
  id: string;
  pattern: string;
  replacement: string;
  caseSensitive: boolean;
  enabled: boolean;
  updatedAt: number;
}

export const DEFAULT_POLICY: SanitizationPolicy = {
  mode: "semantic",
  speakCodePlaceholder: true,
  speakTablesAsNaturalLanguage: true,
  splitTechnicalSlash: true,
  convertArrowsAndSymbols: true,
  tapParagraphToPlay: "single"
};

export const DEFAULT_SETTINGS: MobileSettings = {
  activeModelId: "kokoro-fp32-multi-lang-v1_1",
  activeVoiceId: 45,
  playbackSpeed: 1.25,
  readingTheme: "light",
  fontSize: 16,
  lineHeight: 1.75,
  ephemeralLimitMb: 1024,
  wordAudioEnabled: true,
  wordAudioVoiceId: "stella",
  deepseekApiKey: "",
  lastSleepTimerMinutes: 30,
  pureListenShowSubtitle: true,
  policy: DEFAULT_POLICY
};

export const KOKORO_CURATED_VOICES: MobileVoiceOption[] = [
  { id: 45, label: "知性中文女声（zf_045 · 推荐）", group: "中文女声" },
  { id: 3, label: "清亮中文女声（zf_003）", group: "中文女声" },
  { id: 18, label: "柔和中文女声（zf_018）", group: "中文女声" },
  { id: 50, label: "温暖中文女声（zf_050）", group: "中文女声" },
  { id: 60, label: "沉稳中文男声（zm_060）", group: "中文男声" },
  { id: 75, label: "播客中文男声（zm_075）", group: "中文男声" },
  { id: 90, label: "低沉中文男声（zm_090）", group: "中文男声" },
  { id: 0, label: "英文自然女声（af_maple）", group: "中英双语" }
];

export const SPEED_PRESETS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

export const EMPTY_PLAYBACK: PlaybackSnapshot = {
  activeItemId: null,
  activeItemKind: null,
  activeTitle: "",
  isPlaying: false,
  isBuffering: false,
  playbackSpeed: 1.25,
  currentSegmentIndex: 0,
  totalSegments: 0,
  currentHeading: "",
  windowBufferedCount: 0,
  audioPositionMs: 0,
  audioDurationMs: 0
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatDateFromMs(ms: number): string {
  if (!ms || ms <= 0) return "今天";
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function inferAudioFormat(name: string): "MP3" | "M4A" | "WAV" {
  const lower = name.toLowerCase();
  if (lower.endsWith(".m4a") || lower.endsWith(".aac")) return "M4A";
  if (lower.endsWith(".wav") || lower.endsWith(".flac") || lower.endsWith(".ogg")) return "WAV";
  return "MP3";
}

export function deriveTitleFromMarkdown(content: string, fallback = "未命名笔记"): string {
  const lines = content.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed === "---") continue;
    const hMatch = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (hMatch?.[1]) {
      return hMatch[1].trim().slice(0, 48);
    }
    if (!trimmed.startsWith("title:") && !trimmed.startsWith("tags:")) {
      return trimmed.replace(/[*_`>#-]/g, "").trim().slice(0, 40) || fallback;
    }
  }
  return fallback;
}

export function sanitizeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 56);
  return cleaned || `笔记-${Date.now()}`;
}
