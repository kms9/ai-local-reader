import {
  DEFAULT_SANITIZATION_POLICY,
  INITIAL_FOLDERS,
  INITIAL_ITEMS,
  INITIAL_VOICE_MODELS,
  extractTitleFromMarkdown,
  parseMarkdownToSpeechDocument,
  type EphemeralCacheStats,
  type FileFolderNode,
  type PlaybackSnapshot,
  type ReaderItem,
  type ReadingTheme,
  type SanitizationPolicy,
  type SpeechDocument,
  type VoiceModelInfo,
  type WorkspaceMode
} from "@local-ai-reader/domain";

export interface SpeechDriver {
  speak(text: string, speed: number, onEnd: () => void): void;
  stop(): void;
}

/** Platform-agnostic persistence port: Web uses localStorage; Android uses expo-sqlite WAL + native progress journal. */
export interface PersistencePort {
  load(): PersistedHostSnapshot | null;
  save(snapshot: PersistedHostSnapshot): void;
  clear(): void;
}

export interface PersistedHostSnapshot {
  version: 1;
  savedAt: number;
  items: ReaderItem[];
  folders: FileFolderNode[];
  activeModelId: string;
  activeVoiceId: number;
  policy: SanitizationPolicy;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  ephemeralCache: EphemeralCacheStats;
  playback: Omit<PlaybackSnapshot, "isPlaying" | "isBuffering">;
  useBrowserSpeech: boolean;
}

export interface HostState {
  items: ReaderItem[];
  folders: FileFolderNode[];
  voiceModels: VoiceModelInfo[];
  activeModelId: string;
  activeVoiceId: number;
  policy: SanitizationPolicy;
  readingTheme: ReadingTheme;
  fontSize: number;
  lineHeight: number;
  windowAheadCount: number;
  ephemeralCache: EphemeralCacheStats;
  playback: PlaybackSnapshot;
  useBrowserSpeech: boolean;
  restoredFromDisk: boolean;
  lastSavedAt: number | null;
  toastMessage: string | null;
}

export interface SaveDocumentResult {
  ok: boolean;
  conflict?: {
    externalModifiedAt: string;
  };
}

function createDefaultState(): HostState {
  return {
    items: INITIAL_ITEMS,
    folders: INITIAL_FOLDERS,
    voiceModels: INITIAL_VOICE_MODELS,
    activeModelId: "matcha-icefall-zh-en",
    activeVoiceId: 0,
    policy: { ...DEFAULT_SANITIZATION_POLICY },
    readingTheme: "light",
    fontSize: 16,
    lineHeight: 1.75,
    windowAheadCount: 3,
    ephemeralCache: {
      modelsBytes: 282 * 1024 * 1024,
      ephemeralCacheBytes: 38 * 1024 * 1024,
      ephemeralLimitBytes: 150 * 1024 * 1024,
      protectedAudioBytes: 28_101_836,
      cachedSegmentCount: 14
    },
    playback: {
      activeItemId: "doc-agent-runtime",
      activeItemKind: "markdown",
      activeTitle: "Agent Runtime 架构解析",
      isPlaying: false,
      isBuffering: false,
      playbackSpeed: 1.0,
      currentSegmentIndex: 3,
      totalSegments: 11,
      currentHeading: "1. 什么是 Agent Runtime",
      windowBufferedCount: 3,
      audioPositionMs: 0,
      audioDurationMs: 0
    },
    useBrowserSpeech: true,
    restoredFromDisk: false,
    lastSavedAt: null,
    toastMessage: null
  };
}

export class ReaderAppHost {
  private state: HostState;
  private listeners = new Set<() => void>();
  private parsedDocs = new Map<string, SpeechDocument>();
  private cachedSegmentHashes = new Set<string>();
  private segmentTimer: ReturnType<typeof setTimeout> | null = null;
  private audioInterval: ReturnType<typeof setInterval> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private speechDriver: SpeechDriver | null;
  private persistence: PersistencePort | null;

  constructor(
    speechDriver: SpeechDriver | null = null,
    persistence: PersistencePort | null = null
  ) {
    this.speechDriver = speechDriver;
    this.persistence = persistence;
    this.state = this.hydrateInitialState();
  }

  private hydrateInitialState(): HostState {
    const base = createDefaultState();
    const persisted = this.persistence?.load();
    if (!persisted || persisted.version !== 1) {
      return base;
    }

    return {
      ...base,
      items: persisted.items.length > 0 ? persisted.items : base.items,
      folders: persisted.folders.length > 0 ? persisted.folders : base.folders,
      activeModelId: persisted.activeModelId ?? base.activeModelId,
      activeVoiceId: persisted.activeVoiceId ?? base.activeVoiceId,
      policy: { ...base.policy, ...persisted.policy },
      readingTheme: persisted.readingTheme ?? base.readingTheme,
      fontSize: persisted.fontSize ?? base.fontSize,
      lineHeight: persisted.lineHeight ?? base.lineHeight,
      ephemeralCache: persisted.ephemeralCache ?? base.ephemeralCache,
      // Restore exact breakpoint in paused-ready state (never auto-blasts sound on cold relaunch)
      playback: {
        ...base.playback,
        ...persisted.playback,
        isPlaying: false,
        isBuffering: false
      },
      useBrowserSpeech: persisted.useBrowserSpeech ?? base.useBrowserSpeech,
      restoredFromDisk: true,
      lastSavedAt: persisted.savedAt
    };
  }

  private schedulePersist(immediate = false) {
    if (!this.persistence) return;
    const write = () => {
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
      }
      const now = Date.now();
      const { isPlaying: _p, isBuffering: _b, ...persistedPlayback } = this.state.playback;
      this.persistence?.save({
        version: 1,
        savedAt: now,
        items: this.state.items,
        folders: this.state.folders,
        activeModelId: this.state.activeModelId,
        activeVoiceId: this.state.activeVoiceId,
        policy: this.state.policy,
        readingTheme: this.state.readingTheme,
        fontSize: this.state.fontSize,
        lineHeight: this.state.lineHeight,
        ephemeralCache: this.state.ephemeralCache,
        playback: persistedPlayback,
        useBrowserSpeech: this.state.useBrowserSpeech
      });
      this.state = { ...this.state, lastSavedAt: now };
    };

    if (immediate) {
      write();
      return;
    }
    if (this.persistTimer) clearTimeout(this.persistTimer);
    this.persistTimer = setTimeout(write, 250);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): HostState => this.state;

  private emit(partial: Partial<HostState>, persist: "none" | "debounced" | "immediate" = "none") {
    this.state = { ...this.state, ...partial };
    if (persist === "immediate") this.schedulePersist(true);
    else if (persist === "debounced") this.schedulePersist(false);
    this.listeners.forEach((l) => l());
  }

  showToast(message: string) {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.emit({ toastMessage: message });
    this.toastTimer = setTimeout(() => {
      this.emit({ toastMessage: null });
    }, 2400);
  }

  resetDemoState() {
    this.clearTimers();
    this.parsedDocs.clear();
    this.cachedSegmentHashes.clear();
    this.persistence?.clear();
    this.state = createDefaultState();
    this.listeners.forEach((l) => l());
    this.showToast("已重置为初始演示数据");
  }

  /** Lazily parses and caches SpeechDocument only when entering Read/Voice mode (NEVER during typing!). */
  getSpeechDocument(itemId: string): SpeechDocument | null {
    const item = this.state.items.find((i) => i.id === itemId);
    if (!item || item.kind !== "markdown" || item.markdownContent === undefined) return null;

    const existing = this.parsedDocs.get(itemId);
    const policyKey = `${this.state.policy.mode}|${this.state.policy.speakCodePlaceholder}|${this.state.policy.speakTablesAsNaturalLanguage}|${this.state.policy.splitTechnicalSlash}|${this.state.policy.convertArrowsAndSymbols}`;
    const cacheKey = `${item.id}:${item.updatedAt}:${item.markdownContent.length}:${policyKey}`;
    if (existing && existing.contentVersion === cacheKey) {
      return existing;
    }

    const doc = parseMarkdownToSpeechDocument(item.id, item.markdownContent, this.state.policy);
    const taggedDoc: SpeechDocument = { ...doc, contentVersion: cacheKey };
    this.parsedDocs.set(itemId, taggedDoc);
    return taggedDoc;
  }

  createDocumentFromText(
    rawText: string,
    folderPath = "内部存储/Inbox 粘贴剪藏",
    customTitle?: string
  ): ReaderItem {
    const title = customTitle?.trim() || extractTitleFromMarkdown(rawText, "粘贴文档");
    const id = `doc-${Date.now()}`;
    const nowDate = new Date().toISOString().slice(0, 10);
    const newItem: ReaderItem = {
      id,
      title,
      fileName: `${title}.md`,
      kind: "markdown",
      folderPath,
      updatedAt: nowDate,
      sizeBytes: new TextEncoder().encode(rawText).length,
      markdownContent: rawText,
      charCount: rawText.length,
      lastReadSegmentIndex: 0,
      lastSegmentIndex: 0,
      lastMode: rawText.trim().length > 0 ? "read" : "edit",
      lastOpenedAt: Date.now()
    };
    this.emit({ items: [newItem, ...this.state.items] }, "immediate");
    return newItem;
  }

  createFolder(parentPath: string, name: string) {
    const clean = name.trim();
    if (!clean) return;
    const path = `${parentPath}/${clean}`;
    if (this.state.folders.some((f) => f.path === path)) {
      this.showToast("同名文件夹已存在");
      return;
    }
    this.emit(
      { folders: [...this.state.folders, { path, name: clean, parentPath }] },
      "immediate"
    );
    this.showToast(`已新建文件夹「${clean}」`);
  }

  importExternalAudio(fileName: string, folderPath = "内部存储/Knowledge/AI Research") {
    const clean = fileName.trim() || `外部音频_${new Date().toTimeString().slice(0, 5).replace(":", "")}.mp3`;
    const ext = clean.toUpperCase().endsWith(".M4A")
      ? "M4A"
      : clean.toUpperCase().endsWith(".WAV")
        ? "WAV"
        : "MP3";
    const title = clean.replace(/\.(mp3|m4a|wav)$/i, "");
    const durationMs = 18 * 60 * 1000 + 24 * 1000;
    const sizeBytes = 19_400_000;
    const item: ReaderItem = {
      id: `audio-${Date.now()}`,
      title,
      fileName: clean,
      kind: "audio",
      folderPath,
      updatedAt: new Date().toISOString().slice(0, 10),
      sizeBytes,
      audioFormat: ext,
      durationMs,
      lastAudioPositionMs: 0,
      lastOpenedAt: Date.now()
    };
    this.emit(
      {
        items: [item, ...this.state.items],
        ephemeralCache: {
          ...this.state.ephemeralCache,
          protectedAudioBytes: this.state.ephemeralCache.protectedAudioBytes + sizeBytes
        }
      },
      "immediate"
    );
    this.showToast(`已导入独立音频「${title}」`);
    return item;
  }

  simulateExternalConflict(itemId: string) {
    this.emit({
      items: this.state.items.map((item) =>
        item.id === itemId
          ? { ...item, externalModifiedAt: new Date().toLocaleTimeString("zh-CN") }
          : item
      )
    });
    this.showToast("已模拟 Syncthing 外部修改，点击保存将触发冲突拦截");
  }

  saveDocument(itemId: string, newContent: string, forceOverwrite = false): SaveDocumentResult {
    const target = this.state.items.find((i) => i.id === itemId);
    if (!target || target.kind !== "markdown") return { ok: false };

    if (target.externalModifiedAt && !forceOverwrite) {
      return { ok: false, conflict: { externalModifiedAt: target.externalModifiedAt } };
    }

    const updatedTitle = extractTitleFromMarkdown(newContent, target.title);
    const nowDate = new Date().toISOString().slice(0, 10);
    this.parsedDocs.delete(itemId);

    this.emit(
      {
        items: this.state.items.map((item) =>
          item.id === itemId
            ? {
                ...item,
                title: updatedTitle,
                fileName: `${updatedTitle}.md`,
                markdownContent: newContent,
                charCount: newContent.length,
                sizeBytes: new TextEncoder().encode(newContent).length,
                updatedAt: nowDate,
                externalModifiedAt: undefined
              }
            : item
        )
      },
      "immediate"
    );
    this.showToast(`已保存（${newContent.length.toLocaleString()} 字）`);
    return { ok: true };
  }

  deleteItem(itemId: string) {
    if (this.state.playback.activeItemId === itemId) {
      this.stopPlayback(true);
    }
    this.parsedDocs.delete(itemId);
    this.emit({ items: this.state.items.filter((i) => i.id !== itemId) }, "immediate");
    this.showToast("已移除文档");
  }

  markOpened(itemId: string, mode?: WorkspaceMode) {
    this.emit(
      {
        items: this.state.items.map((item) =>
          item.id === itemId
            ? { ...item, lastOpenedAt: Date.now(), lastMode: mode ?? item.lastMode }
            : item
        )
      },
      "debounced"
    );
  }

  /** Persists pure text reading scroll position independently from voice listening breakpoint. */
  updateReadProgress(itemId: string, readSegmentIndex: number, totalSegments: number) {
    const target = this.state.items.find((i) => i.id === itemId);
    if (!target || target.lastReadSegmentIndex === readSegmentIndex) return;
    this.emit(
      {
        items: this.state.items.map((item) =>
          item.id === itemId
            ? {
                ...item,
                lastReadSegmentIndex: readSegmentIndex,
                totalSegments: totalSegments || item.totalSegments
              }
            : item
        )
      },
      "debounced"
    );
  }

  // --- Unified Playback & Sliding-Window Streaming Engine ---

  private clearTimers() {
    if (this.segmentTimer) {
      clearTimeout(this.segmentTimer);
      this.segmentTimer = null;
    }
    if (this.audioInterval) {
      clearInterval(this.audioInterval);
      this.audioInterval = null;
    }
    this.speechDriver?.stop();
  }

  playMarkdownFromSegment(itemId: string, segmentIndex?: number) {
    const item = this.state.items.find((i) => i.id === itemId);
    if (!item || item.kind !== "markdown") return;
    const doc = this.getSpeechDocument(itemId);
    if (!doc || doc.segments.length === 0) {
      this.showToast("文档暂无可朗读内容");
      return;
    }

    let targetIdx = segmentIndex ?? item.lastSegmentIndex ?? 0;
    targetIdx = Math.max(0, Math.min(targetIdx, doc.segments.length - 1));
    while (targetIdx < doc.segments.length && !doc.segments[targetIdx]?.speakable) {
      targetIdx++;
    }
    if (targetIdx >= doc.segments.length) targetIdx = 0;

    const seg = doc.segments[targetIdx]!;
    const isHit = this.cachedSegmentHashes.has(seg.contentHash);

    this.clearTimers();

    const heading = seg.headingPath[seg.headingPath.length - 1] || item.title;
    this.emit(
      {
        items: this.state.items.map((i) =>
          i.id === itemId
            ? {
                ...i,
                lastSegmentIndex: targetIdx,
                totalSegments: doc.segments.length,
                lastMode: "voice",
                lastOpenedAt: Date.now()
              }
            : i
        ),
        playback: {
          ...this.state.playback,
          activeItemId: itemId,
          activeItemKind: "markdown",
          activeTitle: item.title,
          isPlaying: true,
          isBuffering: !isHit,
          currentSegmentIndex: targetIdx,
          totalSegments: doc.segments.length,
          currentHeading: heading,
          windowBufferedCount: isHit ? this.state.windowAheadCount : 1,
          audioPositionMs: 0,
          audioDurationMs: 0
        }
      },
      "immediate"
    );

    const startSpeaking = () => {
      const newHashes: string[] = [];
      for (let k = targetIdx; k <= Math.min(doc.segments.length - 1, targetIdx + this.state.windowAheadCount); k++) {
        const s = doc.segments[k];
        if (s?.speakable && !this.cachedSegmentHashes.has(s.contentHash)) {
          this.cachedSegmentHashes.add(s.contentHash);
          newHashes.push(s.contentHash);
        }
      }
      const addedBytes = newHashes.length * 190_000;
      const nextBytes = Math.min(
        this.state.ephemeralCache.ephemeralLimitBytes,
        this.state.ephemeralCache.ephemeralCacheBytes + addedBytes
      );

      this.emit(
        {
          ephemeralCache: {
            ...this.state.ephemeralCache,
            ephemeralCacheBytes: nextBytes,
            cachedSegmentCount: this.state.ephemeralCache.cachedSegmentCount + newHashes.length
          },
          playback: {
            ...this.state.playback,
            isBuffering: false,
            windowBufferedCount: Math.min(
              this.state.windowAheadCount,
              Math.max(0, doc.segments.length - 1 - targetIdx)
            )
          }
        },
        "debounced"
      );

      const advance = () => {
        if (!this.state.playback.isPlaying || this.state.playback.activeItemId !== itemId) return;
        let nextIdx = targetIdx + 1;
        while (nextIdx < doc.segments.length && !doc.segments[nextIdx]?.speakable) {
          nextIdx++;
        }
        if (nextIdx < doc.segments.length) {
          this.playMarkdownFromSegment(itemId, nextIdx);
        } else {
          this.pausePlayback();
          this.showToast("已朗读至文末");
        }
      };

      if (this.state.useBrowserSpeech && this.speechDriver) {
        this.speechDriver.speak(seg.spokenText, this.state.playback.playbackSpeed, advance);
      } else {
        const ms = Math.round(seg.estimatedMs / this.state.playback.playbackSpeed);
        this.segmentTimer = setTimeout(advance, ms);
      }
    };

    if (isHit) {
      startSpeaking();
    } else {
      this.segmentTimer = setTimeout(() => {
        if (!this.state.playback.isPlaying || this.state.playback.activeItemId !== itemId) return;
        startSpeaking();
      }, 420);
    }
  }

  playExternalAudio(itemId: string, positionMs?: number) {
    const item = this.state.items.find((i) => i.id === itemId);
    if (!item || item.kind !== "audio") return;
    this.clearTimers();

    const durationMs = item.durationMs ?? 15 * 60 * 1000;
    const startPos = Math.max(0, Math.min(positionMs ?? item.lastAudioPositionMs ?? 0, durationMs));

    this.emit(
      {
        items: this.state.items.map((i) =>
          i.id === itemId ? { ...i, lastOpenedAt: Date.now(), lastAudioPositionMs: startPos } : i
        ),
        playback: {
          ...this.state.playback,
          activeItemId: itemId,
          activeItemKind: "audio",
          activeTitle: item.title,
          isPlaying: true,
          isBuffering: false,
          currentSegmentIndex: 0,
          totalSegments: 0,
          currentHeading: `${item.audioFormat ?? "MP3"} 独立本地音频`,
          windowBufferedCount: 0,
          audioPositionMs: startPos,
          audioDurationMs: durationMs
        }
      },
      "immediate"
    );

    this.audioInterval = setInterval(() => {
      const pb = this.state.playback;
      if (!pb.isPlaying || pb.activeItemId !== itemId) return;
      const step = Math.round(500 * pb.playbackSpeed);
      const nextPos = pb.audioPositionMs + step;
      if (nextPos >= pb.audioDurationMs) {
        this.pausePlayback();
        return;
      }
      this.emit(
        {
          items: this.state.items.map((i) =>
            i.id === itemId ? { ...i, lastAudioPositionMs: nextPos } : i
          ),
          playback: { ...pb, audioPositionMs: nextPos }
        },
        "debounced"
      );
    }, 500);
  }

  togglePlayPause() {
    const pb = this.state.playback;
    if (!pb.activeItemId) return;
    if (pb.isPlaying) {
      this.pausePlayback();
    } else if (pb.activeItemKind === "markdown") {
      this.playMarkdownFromSegment(pb.activeItemId, pb.currentSegmentIndex);
    } else if (pb.activeItemKind === "audio") {
      this.playExternalAudio(pb.activeItemId, pb.audioPositionMs);
    }
  }

  pausePlayback() {
    this.clearTimers();
    this.emit(
      { playback: { ...this.state.playback, isPlaying: false, isBuffering: false } },
      "immediate"
    );
  }

  stopPlayback(clearActive = false) {
    this.clearTimers();
    this.emit(
      {
        playback: {
          ...this.state.playback,
          activeItemId: clearActive ? null : this.state.playback.activeItemId,
          activeItemKind: clearActive ? null : this.state.playback.activeItemKind,
          isPlaying: false,
          isBuffering: false
        }
      },
      "immediate"
    );
  }

  stepSegment(delta: -1 | 1) {
    const pb = this.state.playback;
    if (pb.activeItemKind !== "markdown" || !pb.activeItemId) return;
    const doc = this.getSpeechDocument(pb.activeItemId);
    if (!doc) return;
    let idx = pb.currentSegmentIndex + delta;
    while (idx >= 0 && idx < doc.segments.length && !doc.segments[idx]?.speakable) {
      idx += delta;
    }
    if (idx < 0 || idx >= doc.segments.length) return;
    this.playMarkdownFromSegment(pb.activeItemId, idx);
  }

  seekExternalAudio(positionMs: number) {
    const pb = this.state.playback;
    if (pb.activeItemKind !== "audio" || !pb.activeItemId) return;
    const clamped = Math.max(0, Math.min(positionMs, pb.audioDurationMs));
    this.emit(
      {
        items: this.state.items.map((i) =>
          i.id === pb.activeItemId ? { ...i, lastAudioPositionMs: clamped } : i
        ),
        playback: { ...pb, audioPositionMs: clamped }
      },
      "immediate"
    );
  }

  replayRecent15s() {
    const pb = this.state.playback;
    if (pb.activeItemKind === "audio") {
      this.seekExternalAudio(pb.audioPositionMs - 15_000);
    } else if (pb.activeItemKind === "markdown" && pb.activeItemId) {
      const target = Math.max(0, pb.currentSegmentIndex - 1);
      this.playMarkdownFromSegment(pb.activeItemId, target);
      this.showToast("已命中临时缓存，秒回听上一段");
    }
  }

  setPlaybackSpeed(speed: number) {
    const pb = this.state.playback;
    this.emit({ playback: { ...pb, playbackSpeed: speed } }, "immediate");
    if (pb.isPlaying && pb.activeItemKind === "markdown" && pb.activeItemId) {
      this.playMarkdownFromSegment(pb.activeItemId, pb.currentSegmentIndex);
    }
  }

  // --- Settings & Voice Lab ---

  setReadingTheme(theme: ReadingTheme) {
    this.emit({ readingTheme: theme }, "immediate");
  }

  setTypography(fontSize: number, lineHeight: number) {
    this.emit({ fontSize, lineHeight }, "debounced");
  }

  setPolicy(partial: Partial<SanitizationPolicy>) {
    this.parsedDocs.clear();
    this.emit({ policy: { ...this.state.policy, ...partial } }, "immediate");
  }

  setActiveModel(modelId: string) {
    const model = this.state.voiceModels.find((m) => m.id === modelId);
    if (!model) return;
    if (model.status === "not_downloaded") {
      this.downloadModel(modelId);
      return;
    }
    if (model.status === "ready") {
      this.emit(
        {
          activeModelId: modelId,
          activeVoiceId: model.voices[0]?.id ?? 0
        },
        "immediate"
      );
      this.showToast(`已切换本地模型：${model.name}`);
    }
  }

  setActiveVoice(voiceId: number) {
    this.emit({ activeVoiceId: voiceId }, "immediate");
  }

  downloadModel(modelId: string) {
    this.emit({
      voiceModels: this.state.voiceModels.map((m) =>
        m.id === modelId ? { ...m, status: "downloading", downloadProgress: 18 } : m
      )
    });
    let pct = 18;
    const timer = setInterval(() => {
      pct += 28;
      if (pct >= 100) {
        clearInterval(timer);
        const target = this.state.voiceModels.find((m) => m.id === modelId);
        this.emit(
          {
            voiceModels: this.state.voiceModels.map((m) =>
              m.id === modelId ? { ...m, status: "ready", downloadProgress: 100 } : m
            ),
            activeModelId: modelId,
            activeVoiceId: target?.voices[0]?.id ?? 0,
            ephemeralCache: {
              ...this.state.ephemeralCache,
              modelsBytes: this.state.ephemeralCache.modelsBytes + 187 * 1024 * 1024
            }
          },
          "immediate"
        );
        this.showToast(`模型 ${target?.name ?? modelId} 已就绪`);
      } else {
        this.emit({
          voiceModels: this.state.voiceModels.map((m) =>
            m.id === modelId ? { ...m, downloadProgress: pct } : m
          )
        });
      }
    }, 360);
  }

  setEphemeralCacheLimitMb(mb: number) {
    this.emit(
      {
        ephemeralCache: {
          ...this.state.ephemeralCache,
          ephemeralLimitBytes: mb * 1024 * 1024
        }
      },
      "immediate"
    );
    this.showToast(`临时缓存上限已调整为 ${mb} MB`);
  }

  clearEphemeralCache() {
    this.cachedSegmentHashes.clear();
    this.emit(
      {
        ephemeralCache: {
          ...this.state.ephemeralCache,
          ephemeralCacheBytes: 0,
          cachedSegmentCount: 0
        }
      },
      "immediate"
    );
    this.showToast("已清空临时朗读缓存（原文与导入音频均安全保留）");
  }

  setUseBrowserSpeech(enabled: boolean) {
    if (!enabled) this.speechDriver?.stop();
    this.emit({ useBrowserSpeech: enabled }, "immediate");
  }

  previewTestSentence(text: string) {
    const clean = parseMarkdownToSpeechDocument("preview", text, this.state.policy)
      .segments.map((s) => s.spokenText)
      .join(" ");
    if (this.state.useBrowserSpeech && this.speechDriver) {
      this.speechDriver.speak(clean || text, 1.0, () => {});
    }
    this.showToast(`清洗后朗读文本：${clean.slice(0, 32)}${clean.length > 32 ? "..." : ""}`);
  }
}
