export type WorkspaceMode = "edit" | "read" | "voice";

export type ReadingTheme = "light" | "paper" | "dark";

export type ReadingPolicyMode = "semantic" | "raw" | "concise";

export interface SanitizationPolicy {
  mode: ReadingPolicyMode;
  speakCodePlaceholder: boolean;
  speakTablesAsNaturalLanguage: boolean;
  splitTechnicalSlash: boolean;
  convertArrowsAndSymbols: boolean;
  tapParagraphToPlay: "single" | "longpress";
}

export type SegmentKind =
  | "heading"
  | "paragraph"
  | "list"
  | "blockquote"
  | "code"
  | "table"
  | "hr";

export interface SpeechSegment {
  id: string;
  index: number;
  kind: SegmentKind;
  headingLevel?: number;
  headingPath: string[];
  rawMarkdown: string;
  spokenText: string;
  sourceStart: number;
  sourceEnd: number;
  estimatedMs: number;
  contentHash: string;
  speakable: boolean;
}

export interface HeadingItem {
  id: string;
  text: string;
  level: number;
  segmentIndex: number;
}

export interface SpeechDocument {
  documentId: string;
  contentVersion: string;
  charCount: number;
  segments: SpeechSegment[];
  headings: HeadingItem[];
  parseDurationMs: number;
}

export type ReaderItemKind = "markdown" | "audio";

export interface ReaderItem {
  id: string;
  title: string;
  fileName: string;
  kind: ReaderItemKind;
  folderPath: string;
  updatedAt: string;
  sizeBytes: number;
  // Markdown content (when kind === 'markdown')
  markdownContent?: string;
  charCount?: number;
  // External audio metadata (when kind === 'audio')
  audioFormat?: "MP3" | "M4A" | "WAV";
  durationMs?: number;
  // Reading & listening independent breakpoints (persisted across app restarts)
  lastReadSegmentIndex?: number;
  lastSegmentIndex?: number;
  totalSegments?: number;
  lastAudioPositionMs?: number;
  lastMode?: WorkspaceMode;
  lastOpenedAt?: number;
  // Simulated SAF conflict flag for UX testing
  externalModifiedAt?: string;
  permissionLost?: boolean;
}

export interface FileFolderNode {
  path: string;
  name: string;
  parentPath: string | null;
}

export interface VoiceModelInfo {
  id: string;
  name: string;
  badge: string;
  recommended?: boolean;
  description: string;
  sizeLabel: string;
  sampleRate: number;
  status: "ready" | "not_downloaded" | "downloading";
  downloadProgress?: number;
  voices: { id: number; label: string; group: "中文女声" | "中文男声" | "中英双语" }[];
}

export interface EphemeralCacheStats {
  modelsBytes: number;
  ephemeralCacheBytes: number;
  ephemeralLimitBytes: number;
  protectedAudioBytes: number;
  cachedSegmentCount: number;
}

export interface PlaybackSnapshot {
  activeItemId: string | null;
  activeItemKind: ReaderItemKind | null;
  activeTitle: string;
  isPlaying: boolean;
  isBuffering: boolean;
  playbackSpeed: number;
  // For streaming TTS (NO fake full-article total duration!)
  currentSegmentIndex: number;
  totalSegments: number;
  currentHeading: string;
  windowBufferedCount: number;
  // For standalone external audio ONLY
  audioPositionMs: number;
  audioDurationMs: number;
}
