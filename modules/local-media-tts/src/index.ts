import { requireNativeModule } from "expo-modules-core";

export type TtsModelId = "kokoro-fp32-multi-lang-v1_1";

export type PlaybackMode = "tts" | "external_audio";

export interface CustomPronunciationRuleInput {
  pattern: string;
  replacement: string;
  caseSensitive?: boolean;
}

export interface WordAudioCacheEntry {
  word: string;
  fileName: string;
  spokenPrompt: string;
  voiceId: string;
  sizeBytes: number;
  durationMs: number;
  updatedAt: number;
}

export type SleepTimerMode = "off" | "fixed" | "end_of_segment";

export interface TtsTelemetrySnapshot {
  status: string;
  mode: PlaybackMode;
  activeTitle: string;
  modelId: string;
  numThreads: number;
  speakerId: number;
  playbackSpeed: number;
  nativeSpeedMode: boolean;
  sampleRate: number;
  modelLoadMs: number;
  firstAudioLatencyMs: number;
  currentSegmentIndex: number;
  totalSegments: number;
  totalChars: number;
  bufferedAheadSegments: number;
  lastSegmentRtf: number;
  avgRtf: number;
  cacheHits: number;
  synthCount: number;
  cacheSizeMb: number;
  currentSegmentText: string;
  audioPositionMs: number;
  audioDurationMs: number;
  modelsDirPath: string;
  kokoroReady: boolean;
  wordAudioEnabled: boolean;
  wordAudioHasKey: boolean;
  wordAudioCachedCount: number;
  wordAudioCacheSizeKb: number;
  wordAudioHits: number;
  wordAudioFetches: number;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingMs: number;
  errorMessage: string | null;
}

export interface SegmentInput {
  index: number;
  text: string;
}

export interface StartStreamingOptions {
  rawText: string;
  modelId?: TtsModelId;
  numThreads?: number;
  speakerId?: number;
  playbackSpeed?: number;
  nativeSpeedMode?: boolean;
  startSegmentIndex?: number;
  title?: string;
}

export interface StartStreamingSegmentsOptions {
  segments: SegmentInput[];
  totalSegments: number;
  totalChars: number;
  modelId?: TtsModelId;
  numThreads?: number;
  speakerId?: number;
  playbackSpeed?: number;
  nativeSpeedMode?: boolean;
  startSegmentIndex?: number;
  title?: string;
}

export interface PlayExternalAudioOptions {
  uri: string;
  title: string;
  startPositionMs?: number;
  playbackSpeed?: number;
}

interface LocalMediaTtsNativeModule {
  ping(): string;
  getTelemetry(): TtsTelemetrySnapshot;
  warmup(modelId: TtsModelId, numThreads: number): Promise<TtsTelemetrySnapshot>;
  setCustomPronunciations(rules: CustomPronunciationRuleInput[]): void;
  previewSanitizedText(text: string): string;
  setWordAudioConfig(enabled: boolean, apiKey: string, voiceId: string): void;
  listWordAudioCache(): WordAudioCacheEntry[];
  regenerateWordAudio(word: string, promptText: string): Promise<WordAudioCacheEntry>;
  deleteWordAudio(wordOrFileName: string): boolean;
  clearWordAudioCache(): number;
  auditionWordAudio(wordOrFileName: string): boolean;
  startStreaming(options: StartStreamingOptions): Promise<void>;
  startStreamingSegments(options: StartStreamingSegmentsOptions): Promise<void>;
  playExternalAudio(options: PlayExternalAudioOptions): Promise<void>;
  seekExternalAudio(positionMs: number): void;
  seekByDeltaMs(deltaMs: number): void;
  togglePauseResume(): void;
  stop(): void;
  skipNext(): void;
  skipPrev(): void;
  jumpToSegment(index: number): void;
  setPlaybackSpeed(speed: number): void;
  setSleepTimer(mode: SleepTimerMode, durationMinutes: number): void;
  cancelSleepTimer(): void;
  clearCache(): void;
  addListener(
    eventName: "onTelemetry",
    listener: (snapshot: TtsTelemetrySnapshot) => void
  ): { remove: () => void };
}

const NativeMediaTts = requireNativeModule<LocalMediaTtsNativeModule>("LocalMediaTts");

export default NativeMediaTts;
