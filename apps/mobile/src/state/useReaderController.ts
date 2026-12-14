import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  INITIAL_ITEMS,
  parseMarkdownToSpeechDocument,
  type PlaybackSnapshot,
  type ReadingTheme,
  type SanitizationPolicy,
  type SpeechDocument,
  type WorkspaceMode
} from "@local-ai-reader/domain";
import NativeMediaTts, {
  type SleepTimerMode,
  type TtsModelId,
  type TtsTelemetrySnapshot,
  type WordAudioCacheEntry
} from "local-media-tts";
import NativeSafFs, { type SafScanResult } from "local-saf-fs";
import {
  deleteCustomPronunciation,
  deleteImportedAudio,
  deleteLocalDoc,
  getJournalMode,
  kvGet,
  kvSet,
  loadAllProgress,
  loadCustomPronunciations,
  loadImportedAudios,
  loadLocalDocs,
  loadSettings,
  migrateProgressId,
  saveSettings,
  updateImportedAudioFolder,
  updateLocalDocFolder,
  upsertCustomPronunciation,
  upsertImportedAudio,
  upsertLocalDoc,
  upsertProgress,
  type ImportedAudioRow,
  type LocalDocRow,
  type PersistedProgressRow
} from "../storage";
import {
  DEFAULT_SETTINGS,
  EMPTY_PLAYBACK,
  KOKORO_CURATED_VOICES,
  deriveTitleFromMarkdown,
  formatDateFromMs,
  inferAudioFormat,
  sanitizeFileName,
  type CustomPronunciationItem,
  type LibrarySubTab,
  type MobileFolderNode,
  type MobileReaderItem,
  type MobileSettings,
  type MobileVoiceModel,
  type SaveDocumentResult
} from "../types";

const KV_SAF_URI = "saf_default_root_uri";
const KV_SAF_NAME = "saf_default_root_name";
const KV_LAST_LISTEN_ITEM_ID = "last_listen_item_id";
const KV_LAST_READ_ITEM_ID = "last_read_item_id";
const KV_LIBRARY_SUB_TAB = "library_sub_tab";
const KV_PINNED_FOLDERS = "pinned_folders_v1";
const LOCAL_ROOT_NAME = "本地内置空间";
const LOCAL_INBOX_PATH = `${LOCAL_ROOT_NAME}/Inbox 粘贴剪藏`;

function buildBuiltInSampleItems(): MobileReaderItem[] {
  return INITIAL_ITEMS.filter((it) => it.kind === "markdown").map((it) => ({
    ...it,
    id: `sample:${it.id}`,
    folderPath: LOCAL_INBOX_PATH,
    source: "sample"
  }));
}

export function useReaderController() {
  const [booted, setBooted] = useState(false);
  const [settings, setSettings] = useState<MobileSettings>(DEFAULT_SETTINGS);
  const [telemetry, setTelemetry] = useState<TtsTelemetrySnapshot | null>(null);

  const [safTreeUri, setSafTreeUri] = useState<string | null>(null);
  const [safRootName, setSafRootName] = useState<string>("本地文档目录");
  const [safScan, setSafScan] = useState<SafScanResult | null>(null);
  const [safScanning, setSafScanning] = useState(false);
  const [safPermissionLost, setSafPermissionLost] = useState(false);

  const [localDocs, setLocalDocs] = useState<LocalDocRow[]>([]);
  const [importedAudios, setImportedAudios] = useState<ImportedAudioRow[]>([]);
  const [customPronunciations, setCustomPronunciations] = useState<CustomPronunciationItem[]>([]);
  const [wordAudioEntries, setWordAudioEntries] = useState<WordAudioCacheEntry[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, PersistedProgressRow>>({});
  const [contentCache, setContentCache] = useState<Record<string, { content: string; lastModifiedMs: number }>>({});

  const [activePlaybackItemId, setActivePlaybackItemId] = useState<string | null>(null);
  const [activePlaybackKind, setActivePlaybackKind] = useState<"markdown" | "audio" | null>(null);
  const [activePlaybackTitle, setActivePlaybackTitle] = useState<string>("");
  const [lastListenItemId, setLastListenItemId] = useState<string | null>(null);
  const [lastReadItemId, setLastReadItemId] = useState<string | null>(null);
  const [librarySubTab, setLibrarySubTabState] = useState<LibrarySubTab>("recent");
  const [pinnedFolderPaths, setPinnedFolderPaths] = useState<string[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selfCheckText, setSelfCheckText] = useState<string>("就绪");
  const [isAuditioning, setIsAuditioning] = useState(false);
  const [auditioningVoiceId, setAuditioningVoiceId] = useState<number | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechDocCacheRef = useRef<
    Map<string, { content: string; policyKey: string; doc: SpeechDocument }>
  >(new Map());
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const activePlaybackItemIdRef = useRef(activePlaybackItemId);
  activePlaybackItemIdRef.current = activePlaybackItemId;
  const activePlaybackKindRef = useRef(activePlaybackKind);
  activePlaybackKindRef.current = activePlaybackKind;
  const activePlaybackTitleRef = useRef(activePlaybackTitle);
  activePlaybackTitleRef.current = activePlaybackTitle;
  const telemetryRef = useRef(telemetry);
  telemetryRef.current = telemetry;
  const isAuditioningRef = useRef(false);
  const auditionStartedAtRef = useRef(0);
  const needsResumeFromSnapshotRef = useRef(false);
  const preAuditionSnapshotRef = useRef<{
    itemId: string;
    kind: "markdown" | "audio";
    title: string;
    segmentIndex: number;
    totalSegments: number;
    currentHeading: string;
    currentSegmentText: string;
    audioPositionMs: number;
    audioDurationMs: number;
  } | null>(null);
  const lastProgressPersistRef = useRef<number>(0);

  const showToast = useCallback((msg: string, durationMs = 2400) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    if (!msg) {
      setToastMessage(null);
      return;
    }
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
    }, durationMs);
  }, []);

  const persistProgressPatch = useCallback(
    (itemId: string, patch: Partial<PersistedProgressRow>) => {
      setProgressMap((prev) => {
        const cur: PersistedProgressRow = prev[itemId] ?? {
          itemId,
          lastReadSegmentIndex: 0,
          lastSegmentIndex: 0,
          totalSegments: 0,
          lastAudioPositionMs: 0,
          audioDurationMs: 0,
          lastMode: "read",
          lastOpenedAt: 0,
          lastListenedAt: 0,
          isPinned: false
        };
        const next: PersistedProgressRow = { ...cur, ...patch };
        void upsertProgress(next);
        return { ...prev, [itemId]: next };
      });
    },
    []
  );

  const setLibrarySubTab = useCallback((nextTab: LibrarySubTab) => {
    setLibrarySubTabState(nextTab);
    void kvSet(KV_LIBRARY_SUB_TAB, nextTab);
  }, []);

  // Merge SAF scanned items + local SQLite docs + imported external audios + sample fallback
  const { items, folders, rootFolderPath } = useMemo(() => {
    const outItems: MobileReaderItem[] = [];
    const folderMap = new Map<string, MobileFolderNode>();

    const rootName = safTreeUri ? safRootName || "默认文档目录" : LOCAL_ROOT_NAME;

    if (safTreeUri && safScan) {
      // Normalize SAF relative paths (Android returns "/" for root and "/sub/dir" for children)
      const cleanRel = (raw?: string | null): string =>
        (raw ?? "").replace(/^\/+|\/+$/g, "");

      // Build folder tree from SAF folderEntries
      for (const fe of safScan.folderEntries ?? []) {
        const rel = cleanRel(fe.path);
        const mappedPath = rel ? `${rootName}/${rel}` : rootName;
        let mappedParent: string | null = null;
        if (fe.parentPath !== null && fe.parentPath !== undefined) {
          const parentRel = cleanRel(fe.parentPath);
          mappedParent = parentRel ? `${rootName}/${parentRel}` : rootName;
        }
        folderMap.set(mappedPath, {
          path: mappedPath,
          name: rel ? fe.name : rootName,
          parentPath: mappedParent,
          safDocumentId: fe.documentId
        });
      }
      if (!folderMap.has(rootName)) {
        folderMap.set(rootName, {
          path: rootName,
          name: rootName,
          parentPath: null,
          safDocumentId: ""
        });
      }

      for (const f of safScan.files) {
        const id = `saf:${f.documentId}`;
        const prog = progressMap[id];
        const cached = contentCache[id];
        const relFolder = cleanRel(f.folderPath);
        const folderPath = relFolder ? `${rootName}/${relFolder}` : rootName;
        const title = f.name.replace(/\.(md|markdown|txt|mp3|m4a|wav|aac|ogg|flac)$/i, "");
        outItems.push({
          id,
          title,
          fileName: f.name,
          kind: f.kind,
          source: "saf",
          folderPath,
          updatedAt: formatDateFromMs(cached?.lastModifiedMs ?? f.lastModifiedMs),
          sizeBytes: f.sizeBytes,
          markdownContent: f.kind === "markdown" ? cached?.content : undefined,
          charCount: f.kind === "markdown" && cached ? cached.content.length : undefined,
          audioFormat: f.kind === "audio" ? inferAudioFormat(f.name) : undefined,
          durationMs: prog?.audioDurationMs || undefined,
          lastReadSegmentIndex: prog?.lastReadSegmentIndex,
          lastSegmentIndex: prog?.lastSegmentIndex,
          totalSegments: prog?.totalSegments || undefined,
          lastAudioPositionMs: prog?.lastAudioPositionMs,
          lastMode: prog?.lastMode,
          lastOpenedAt: prog?.lastOpenedAt ?? 0,
          lastListenedAt: prog?.lastListenedAt ?? 0,
          isPinned: prog?.isPinned ?? false,
          fileModifiedMs: cached?.lastModifiedMs ?? f.lastModifiedMs,
          safDocumentId: f.documentId,
          safUri: f.uri,
          safLastModifiedMs: cached?.lastModifiedMs ?? f.lastModifiedMs
        });
      }
    } else {
      folderMap.set(LOCAL_ROOT_NAME, {
        path: LOCAL_ROOT_NAME,
        name: LOCAL_ROOT_NAME,
        parentPath: null
      });
      folderMap.set(LOCAL_INBOX_PATH, {
        path: LOCAL_INBOX_PATH,
        name: "Inbox 粘贴剪藏",
        parentPath: LOCAL_ROOT_NAME
      });
    }

    // Add local SQLite docs (created when SAF not bound, or quick scratch notes)
    const isInsideRootTree = (p?: string | null): p is string =>
      Boolean(p && (p === rootName || p.startsWith(`${rootName}/`)));

    for (const doc of localDocs) {
      const prog = progressMap[doc.id];
      const fallbackLocalFolder = safTreeUri ? `${rootName}/本地临时笔记` : LOCAL_INBOX_PATH;
      const fPath = isInsideRootTree(doc.folderPath) ? doc.folderPath : fallbackLocalFolder;
      if (!folderMap.has(fPath)) {
        const parentIdx = fPath.lastIndexOf("/");
        folderMap.set(fPath, {
          path: fPath,
          name: fPath.split("/").pop() || fPath,
          parentPath: parentIdx > 0 ? fPath.slice(0, parentIdx) : rootName
        });
      }
      outItems.push({
        id: doc.id,
        title: doc.title,
        fileName: doc.fileName,
        kind: "markdown",
        source: "local",
        folderPath: fPath,
        updatedAt: formatDateFromMs(doc.updatedAt),
        sizeBytes: doc.sizeBytes,
        markdownContent: doc.content,
        charCount: doc.content.length,
        lastReadSegmentIndex: prog?.lastReadSegmentIndex,
        lastSegmentIndex: prog?.lastSegmentIndex,
        totalSegments: prog?.totalSegments || undefined,
        lastMode: prog?.lastMode,
        lastOpenedAt: prog?.lastOpenedAt ?? 0,
        lastListenedAt: prog?.lastListenedAt ?? 0,
        isPinned: prog?.isPinned ?? false,
        fileModifiedMs: doc.updatedAt
      });
    }

    // Add imported standalone audio files (respect user-chosen folder inside current tree)
    const defaultAudioFolder = `${rootName}/导入音频`;
    for (const aud of importedAudios) {
      const prog = progressMap[aud.id];
      const fPath = isInsideRootTree(aud.folderPath) ? aud.folderPath : defaultAudioFolder;
      if (!folderMap.has(fPath)) {
        const parentIdx = fPath.lastIndexOf("/");
        folderMap.set(fPath, {
          path: fPath,
          name: fPath.split("/").pop() || fPath,
          parentPath: parentIdx > 0 ? fPath.slice(0, parentIdx) : rootName
        });
      }
      outItems.push({
        id: aud.id,
        title: aud.title,
        fileName: aud.fileName,
        kind: "audio",
        source: "imported_audio",
        folderPath: fPath,
        updatedAt: formatDateFromMs(aud.updatedAt),
        sizeBytes: aud.sizeBytes,
        audioFormat: aud.audioFormat,
        durationMs: prog?.audioDurationMs || aud.durationMs || undefined,
        lastAudioPositionMs: prog?.lastAudioPositionMs ?? 0,
        lastOpenedAt: prog?.lastOpenedAt ?? 0,
        lastListenedAt: prog?.lastListenedAt ?? 0,
        isPinned: prog?.isPinned ?? false,
        fileModifiedMs: aud.updatedAt,
        safUri: aud.uri
      });
    }

    // If user hasn't picked a SAF folder and has no local docs yet, show sample notes so app is immediately usable
    if (!safTreeUri && localDocs.length === 0) {
      for (const sample of buildBuiltInSampleItems()) {
        const prog = progressMap[sample.id];
        outItems.push({
          ...sample,
          lastReadSegmentIndex: prog?.lastReadSegmentIndex ?? sample.lastReadSegmentIndex,
          lastSegmentIndex: prog?.lastSegmentIndex ?? sample.lastSegmentIndex,
          totalSegments: prog?.totalSegments || sample.totalSegments,
          lastMode: prog?.lastMode ?? sample.lastMode,
          lastOpenedAt: prog?.lastOpenedAt ?? 0,
          lastListenedAt: prog?.lastListenedAt ?? 0,
          isPinned: prog?.isPinned ?? false,
          fileModifiedMs: sample.lastOpenedAt ?? 0
        });
      }
    }

    const pinnedSet = new Set(pinnedFolderPaths);
    const enrichedFolders = Array.from(folderMap.values()).map((f) => ({
      ...f,
      isPinned: pinnedSet.has(f.path)
    }));

    return {
      items: outItems,
      folders: enrichedFolders,
      rootFolderPath: rootName
    };
  }, [safTreeUri, safRootName, safScan, localDocs, importedAudios, progressMap, contentCache, pinnedFolderPaths]);

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const safFolderDocIdCacheRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const next = new Map<string, string>();
    for (const f of folders) {
      if (f.safDocumentId) next.set(f.path, f.safDocumentId);
    }
    safFolderDocIdCacheRef.current = next;
  }, [folders]);

  // SpeechDocument memoized lookup with exact content + policy comparison (immune to same-day same-length edits)
  const getSpeechDocument = useCallback(
    (item: MobileReaderItem | null): SpeechDocument | null => {
      if (!item || item.kind !== "markdown") return null;
      const content = item.markdownContent;
      if (content === undefined) return null;
      const policyKey = JSON.stringify(settings.policy);
      const cached = speechDocCacheRef.current.get(item.id);
      if (cached && cached.content === content && cached.policyKey === policyKey) {
        return cached.doc;
      }
      const doc = parseMarkdownToSpeechDocument(item.id, content, settings.policy);
      speechDocCacheRef.current.set(item.id, { content, policyKey, doc });
      return doc;
    },
    [settings.policy]
  );

  // Voice models reflecting real on-device model availability (Kokoro FP32 sole offline base)
  const voiceModels: MobileVoiceModel[] = useMemo(
    () => [
      {
        id: "kokoro-fp32-multi-lang-v1_1",
        name: "Kokoro v1.1 FP32",
        badge: "本地中文底座 · 默认",
        recommended: true,
        description:
          "纯离线 24kHz 中文高自然度底座（CPU 6 线程 + 1.25x 原生倍速 + 短字动态防拖音），搭配英文词纯语音缓存重组",
        sizeLabel: "约 390 MB",
        sampleRate: 24000,
        defaultThreads: 6,
        ready: telemetry?.kokoroReady ?? false,
        voices: KOKORO_CURATED_VOICES
      }
    ],
    [telemetry?.kokoroReady]
  );

  // Unified PlaybackSnapshot derived from native telemetry (isolated from voice/word audition)
  const playback: PlaybackSnapshot = useMemo(() => {
    const idlePlayback: PlaybackSnapshot = {
      ...EMPTY_PLAYBACK,
      playbackSpeed: settings.playbackSpeed
    };

    // During or right after an isolated audition clip, preserve any active book/audio snapshot
    // (or stay cleanly idle if nothing was playing before audition)
    if (isAuditioning || needsResumeFromSnapshotRef.current) {
      const saved = preAuditionSnapshotRef.current;
      if (saved && activePlaybackItemId === saved.itemId) {
        return {
          activeItemId: saved.itemId,
          activeItemKind: saved.kind,
          activeTitle: saved.title,
          isPlaying: false,
          isBuffering: false,
          playbackSpeed: settings.playbackSpeed,
          currentSegmentIndex: saved.segmentIndex,
          totalSegments: saved.totalSegments,
          currentHeading: saved.currentHeading,
          windowBufferedCount: 0,
          audioPositionMs: saved.audioPositionMs,
          audioDurationMs: saved.audioDurationMs
        };
      }
      return idlePlayback;
    }

    if (!telemetry) return idlePlayback;
    const isActiveStatus =
      telemetry.status === "PLAYING" ||
      telemetry.status === "PAUSED" ||
      telemetry.status === "BUFFERING" ||
      telemetry.status === "LOADING_MODEL" ||
      telemetry.status === "COMPLETED";

    if (!activePlaybackItemId) {
      return idlePlayback;
    }
    if (!isActiveStatus) {
      return idlePlayback;
    }

    const activeItem = items.find((i) => i.id === activePlaybackItemId) ?? null;

    let currentHeading = "";
    if (activeItem && activeItem.kind === "markdown" && activeItem.markdownContent !== undefined) {
      const sd = getSpeechDocument(activeItem);
      const seg = sd?.segments[telemetry.currentSegmentIndex];
      currentHeading = seg?.headingPath.at(-1) ?? "";
    }

    return {
      activeItemId: activePlaybackItemId,
      activeItemKind:
        activePlaybackKind ?? (telemetry.mode === "external_audio" ? "audio" : "markdown"),
      activeTitle: activePlaybackTitle || telemetry.activeTitle || activeItem?.title || "语音播控",
      isPlaying: telemetry.status === "PLAYING",
      isBuffering: telemetry.status === "BUFFERING" || telemetry.status === "LOADING_MODEL",
      playbackSpeed: telemetry.playbackSpeed || settings.playbackSpeed,
      currentSegmentIndex: telemetry.currentSegmentIndex,
      totalSegments: telemetry.totalSegments,
      currentHeading,
      windowBufferedCount: telemetry.bufferedAheadSegments,
      audioPositionMs: telemetry.audioPositionMs,
      audioDurationMs: telemetry.audioDurationMs
    };
  }, [
    isAuditioning,
    telemetry,
    activePlaybackItemId,
    activePlaybackKind,
    activePlaybackTitle,
    items,
    getSpeechDocument,
    settings.playbackSpeed
  ]);

  const effectiveCurrentSegmentText = useMemo(() => {
    if (isAuditioning || needsResumeFromSnapshotRef.current) {
      return preAuditionSnapshotRef.current?.currentSegmentText ?? "";
    }
    return telemetry?.currentSegmentText ?? "";
  }, [isAuditioning, telemetry?.currentSegmentText]);

  const scanSafUri = useCallback(async (treeUri: string, silent = false) => {
    setSafScanning(true);
    try {
      const ok = await NativeSafFs.hasPersistedPermission(treeUri);
      if (!ok) {
        setSafPermissionLost(true);
        if (!silent) showToast("目录授权已失效，请重新授权默认文档目录");
        return null;
      }
      setSafPermissionLost(false);
      const res = await NativeSafFs.scanMarkdownTree(treeUri);
      setSafScan(res);
      return res;
    } catch (e) {
      if (!silent) showToast(`扫描目录失败：${String(e)}`);
      return null;
    } finally {
      setSafScanning(false);
    }
  }, [showToast]);

  // Boot: SQLite + Telemetry listener + App-launch Kokoro FP32 async warmup + SAF scan
  useEffect(() => {
    let alive = true;
    const sub = NativeMediaTts.addListener("onTelemetry", (snap) => {
      if (!alive) return;
      setTelemetry(snap);

      // NEVER overwrite book/audio progress in SQLite while auditioning a voice, rule, or word clip!
      if (isAuditioningRef.current) {
        const elapsedSinceAuditionStart = Date.now() - auditionStartedAtRef.current;
        if (
          elapsedSinceAuditionStart > 180 &&
          (snap.status === "COMPLETED" || snap.status === "ERROR")
        ) {
          isAuditioningRef.current = false;
          setIsAuditioning(false);
          setAuditioningVoiceId(null);
        }
        return;
      }
      if (needsResumeFromSnapshotRef.current) {
        return;
      }

      // Throttled persist of live playback breakpoint into SQLite WAL
      const activeId = activePlaybackItemIdRef.current;
      const activeKind = activePlaybackKindRef.current;
      if (
        activeId &&
        (snap.status === "PLAYING" || snap.status === "PAUSED" || snap.status === "COMPLETED")
      ) {
        const now = Date.now();
        if (now - lastProgressPersistRef.current > 1500 || snap.status !== "PLAYING") {
          lastProgressPersistRef.current = now;
          const prev = progressMapRef.current[activeId];
          if (activeKind === "audio" || snap.mode === "external_audio") {
            const nextRow: PersistedProgressRow = {
              itemId: activeId,
              lastReadSegmentIndex: prev?.lastReadSegmentIndex ?? 0,
              lastSegmentIndex: prev?.lastSegmentIndex ?? 0,
              totalSegments: prev?.totalSegments ?? 0,
              lastAudioPositionMs: Math.round(snap.audioPositionMs),
              audioDurationMs: Math.round(snap.audioDurationMs || prev?.audioDurationMs || 0),
              lastMode: "voice",
              lastOpenedAt: Math.max(prev?.lastOpenedAt ?? 0, now),
              lastListenedAt: now,
              isPinned: prev?.isPinned ?? false
            };
            void upsertProgress(nextRow);
            setProgressMap((m) => ({ ...m, [activeId]: nextRow }));
          } else {
            const nextTotal = snap.totalSegments || prev?.totalSegments || 0;
            const unchangedDuringPlay =
              snap.status === "PLAYING" &&
              prev !== undefined &&
              prev.lastSegmentIndex === snap.currentSegmentIndex &&
              prev.lastReadSegmentIndex === snap.currentSegmentIndex &&
              prev.totalSegments === nextTotal &&
              prev.lastMode === "voice";
            if (!unchangedDuringPlay) {
              const nextRow: PersistedProgressRow = {
                itemId: activeId,
                // Keep reading breakpoint synced with live listening progress
                lastReadSegmentIndex: snap.currentSegmentIndex,
                lastSegmentIndex: snap.currentSegmentIndex,
                totalSegments: nextTotal,
                lastAudioPositionMs: prev?.lastAudioPositionMs ?? 0,
                audioDurationMs: prev?.audioDurationMs ?? 0,
                lastMode: "voice",
                lastOpenedAt: Math.max(prev?.lastOpenedAt ?? 0, now),
                lastListenedAt: now,
                isPinned: prev?.isPinned ?? false
              };
              void upsertProgress(nextRow);
              setProgressMap((m) => ({ ...m, [activeId]: nextRow }));
            }
          }
        }
      }
    });

    (async () => {
      try {
        const [
          loadedSettings,
          prog,
          docs,
          audios,
          loadedRules,
          seededFlag,
          savedUri,
          savedName,
          savedLastListenId,
          savedLastReadId,
          savedSubTab,
          savedPinnedFoldersRaw
        ] = await Promise.all([
          loadSettings(),
          loadAllProgress(),
          loadLocalDocs(),
          loadImportedAudios(),
          loadCustomPronunciations(),
          kvGet("custom_pronunciations_seeded_v1"),
          kvGet(KV_SAF_URI),
          kvGet(KV_SAF_NAME),
          kvGet(KV_LAST_LISTEN_ITEM_ID),
          kvGet(KV_LAST_READ_ITEM_ID),
          kvGet(KV_LIBRARY_SUB_TAB),
          kvGet(KV_PINNED_FOLDERS)
        ]);
        if (!alive) return;

        if (savedLastListenId) setLastListenItemId(savedLastListenId);
        if (savedLastReadId) setLastReadItemId(savedLastReadId);
        if (savedSubTab === "recent" || savedSubTab === "directory") {
          setLibrarySubTabState(savedSubTab);
        }
        if (savedPinnedFoldersRaw) {
          try {
            const parsed = JSON.parse(savedPinnedFoldersRaw);
            if (Array.isArray(parsed)) {
              setPinnedFolderPaths(parsed.filter((p): p is string => typeof p === "string"));
            }
          } catch {
            // ignore corrupted kv
          }
        }

        let activeRules = loadedRules;
        if (!seededFlag && loadedRules.length === 0) {
          const starter: CustomPronunciationItem = {
            id: "starter-skillopt",
            pattern: "SkillOpt",
            replacement: "Skill O P T",
            caseSensitive: true,
            enabled: true,
            updatedAt: Date.now()
          };
          await upsertCustomPronunciation(starter);
          await kvSet("custom_pronunciations_seeded_v1", "1");
          activeRules = [starter];
        }

        const normalizedSettings: MobileSettings = {
          ...loadedSettings,
          activeModelId: "kokoro-fp32-multi-lang-v1_1"
        };
        setSettings(normalizedSettings);
        setProgressMap(prog);
        setLocalDocs(docs);
        setImportedAudios(audios);
        setCustomPronunciations(activeRules);
        NativeMediaTts.setCustomPronunciations(
          activeRules
            .filter((r) => r.enabled)
            .map((r) => ({
              pattern: r.pattern,
              replacement: r.replacement,
              caseSensitive: r.caseSensitive
            }))
        );
        NativeMediaTts.setWordAudioConfig(
          normalizedSettings.wordAudioEnabled,
          normalizedSettings.deepseekApiKey,
          normalizedSettings.wordAudioVoiceId
        );
        setWordAudioEntries(NativeMediaTts.listWordAudioCache());

        const initialSnap = NativeMediaTts.getTelemetry();
        setTelemetry(initialSnap);

        if (savedUri) {
          setSafTreeUri(savedUri);
          setSafRootName(savedName || "本地文档目录");
          void scanSafUri(savedUri, true);
        }

        setBooted(true);

        // App-launch async warmup of default offline TTS model (Kokoro FP32 6T)
        if (initialSnap.kokoroReady && initialSnap.status !== "PLAYING" && initialSnap.status !== "BUFFERING") {
          void NativeMediaTts.warmup("kokoro-fp32-multi-lang-v1_1", 6).then((warmed) => {
            if (alive) setTelemetry(warmed);
          });
        }
      } catch (e) {
        if (alive) {
          setBooted(true);
          showToast(`初始化异常：${String(e)}`);
        }
      }
    })();

    return () => {
      alive = false;
      sub.remove();
    };
  }, [scanSafUri, showToast]);

  // --- SAF & File Operations ---
  const pickDefaultDirectory = useCallback(async () => {
    try {
      const picked = await NativeSafFs.pickRootDirectory();
      if (!picked) return false;
      await kvSet(KV_SAF_URI, picked.treeUri);
      await kvSet(KV_SAF_NAME, picked.displayName);
      setSafTreeUri(picked.treeUri);
      setSafRootName(picked.displayName);
      setSafPermissionLost(false);
      const res = await scanSafUri(picked.treeUri, false);
      if (res) {
        showToast(`已绑定默认目录「${picked.displayName}」（${res.totalFiles} 个文件，${res.scanDurationMs}ms）`);
      }
      return true;
    } catch (e) {
      showToast(`选择目录失败：${String(e)}`);
      return false;
    }
  }, [scanSafUri, showToast]);

  const refreshSafDirectory = useCallback(async () => {
    if (!safTreeUri) {
      showToast("尚未绑定默认文档目录");
      return;
    }
    const res = await scanSafUri(safTreeUri, false);
    if (res) {
      showToast(`目录已同步：${res.totalFiles} 个文件 · ${res.totalFolders} 个目录（${res.scanDurationMs}ms）`);
    }
  }, [safTreeUri, scanSafUri, showToast]);

  const ensureDocumentLoaded = useCallback(
    async (itemId: string): Promise<MobileReaderItem | null> => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target) return null;
      if (target.kind !== "markdown") return target;
      if (target.source !== "saf") return target;
      if (!safTreeUri || !target.safDocumentId) return target;

      try {
        const res = await NativeSafFs.readTextFile(safTreeUri, target.safDocumentId);
        setContentCache((prev) => ({
          ...prev,
          [itemId]: { content: res.content, lastModifiedMs: res.lastModifiedMs }
        }));
        return {
          ...target,
          markdownContent: res.content,
          charCount: res.content.length,
          safLastModifiedMs: res.lastModifiedMs,
          updatedAt: formatDateFromMs(res.lastModifiedMs)
        };
      } catch (e) {
        showToast(`读取文档失败：${String(e)}`);
        return target;
      }
    },
    [safTreeUri, showToast]
  );

  const markOpened = useCallback(
    (itemId: string, mode: WorkspaceMode) => {
      const now = Date.now();
      persistProgressPatch(itemId, { lastMode: mode, lastOpenedAt: now });
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target || target.kind === "markdown") {
        setLastReadItemId(itemId);
        void kvSet(KV_LAST_READ_ITEM_ID, itemId);
      }
    },
    [persistProgressPatch]
  );

  const updateReadProgress = useCallback(
    (itemId: string, segIdx: number, totalSegments: number) => {
      persistProgressPatch(itemId, {
        lastReadSegmentIndex: segIdx,
        totalSegments,
        lastMode: "read",
        lastOpenedAt: Date.now()
      });
    },
    [persistProgressPatch]
  );

  const togglePinItems = useCallback(
    (itemIds: string[], explicitPin?: boolean) => {
      if (itemIds.length === 0) return;
      const allPinned = itemIds.every((id) => progressMapRef.current[id]?.isPinned);
      const nextPin = explicitPin !== undefined ? explicitPin : !allPinned;
      for (const id of itemIds) {
        persistProgressPatch(id, { isPinned: nextPin });
      }
      showToast(
        itemIds.length === 1
          ? nextPin
            ? "已置顶该资料"
            : "已取消置顶"
          : nextPin
            ? `已置顶 ${itemIds.length} 项资料`
            : `已取消置顶 ${itemIds.length} 项资料`
      );
    },
    [persistProgressPatch, showToast]
  );

  const saveDocument = useCallback(
    async (itemId: string, content: string, forceOverwrite = false): Promise<SaveDocumentResult> => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target) return { ok: false, error: "未找到文档" };

      if (target.source === "saf" && safTreeUri && target.safDocumentId) {
        try {
          const expectedTs = target.safLastModifiedMs ?? 0;
          const res = await NativeSafFs.writeTextFileWithConflictCheck(
            safTreeUri,
            target.safDocumentId,
            content,
            expectedTs,
            forceOverwrite
          );
          if (res.conflict) {
            return {
              ok: false,
              conflict: true,
              externalLastModifiedMs: res.externalLastModifiedMs
            };
          }
          // Read-back verification
          const verify = await NativeSafFs.readTextFile(safTreeUri, target.safDocumentId);
          setContentCache((prev) => ({
            ...prev,
            [itemId]: { content: verify.content, lastModifiedMs: verify.lastModifiedMs }
          }));
          showToast(`已保存回磁盘（${verify.content.length} 字）`);
          return { ok: true };
        } catch (e) {
          const msg = String(e);
          showToast(`保存失败：${msg}`);
          return { ok: false, error: msg };
        }
      }

      // Local SQLite doc or promoted sample doc
      const now = Date.now();
      const title = deriveTitleFromMarkdown(content, target.title);
      const isSamplePromotion = target.source === "sample";
      const id = isSamplePromotion ? `local:${now}` : target.id;
      const row: LocalDocRow = {
        id,
        title,
        fileName: target.fileName,
        folderPath: target.folderPath,
        content,
        sizeBytes: content.length * 2,
        updatedAt: now
      };
      await upsertLocalDoc(row);
      setLocalDocs((prev) => [row, ...prev.filter((d) => d.id !== id)]);

      if (isSamplePromotion) {
        await migrateProgressId(itemId, id);
        setProgressMap((prev) => {
          const existing = prev[itemId];
          const copy = { ...prev };
          delete copy[itemId];
          copy[id] = existing
            ? { ...existing, itemId: id, lastOpenedAt: now }
            : {
                itemId: id,
                lastReadSegmentIndex: target.lastReadSegmentIndex ?? 0,
                lastSegmentIndex: target.lastSegmentIndex ?? 0,
                totalSegments: target.totalSegments ?? 0,
                lastAudioPositionMs: 0,
                audioDurationMs: 0,
                lastMode: "edit",
                lastOpenedAt: now,
                lastListenedAt: 0,
                isPinned: Boolean(target.isPinned)
              };
          return copy;
        });
        if (activePlaybackItemIdRef.current === itemId) setActivePlaybackItemId(id);
        if (lastListenItemId === itemId) {
          setLastListenItemId(id);
          void kvSet(KV_LAST_LISTEN_ITEM_ID, id);
        }
        if (lastReadItemId === itemId) {
          setLastReadItemId(id);
          void kvSet(KV_LAST_READ_ITEM_ID, id);
        }
      }

      showToast(`已保存到本地空间（${content.length} 字）`);
      return { ok: true, promotedItemId: isSamplePromotion ? id : undefined };
    },
    [safTreeUri, showToast, lastListenItemId, lastReadItemId]
  );

  const findSafParentDocId = useCallback((folderPath?: string): string => {
    if (!folderPath) return "";
    const match = foldersRef.current.find((f) => f.path === folderPath);
    if (match?.safDocumentId) return match.safDocumentId;
    return safFolderDocIdCacheRef.current.get(folderPath) ?? "";
  }, []);

  const createDocumentFromText = useCallback(
    async (
      content: string,
      folderPath?: string,
      explicitTitle?: string
    ): Promise<MobileReaderItem | null> => {
      const title = explicitTitle?.trim() || deriveTitleFromMarkdown(content, "粘贴笔记");
      const fileName = `${sanitizeFileName(title)}.md`;

      if (safTreeUri && !safPermissionLost) {
        try {
          const parentDocId = findSafParentDocId(folderPath);
          const created = await NativeSafFs.createMarkdownFile(
            safTreeUri,
            parentDocId,
            fileName,
            content
          );
          const newId = `saf:${created.documentId}`;
          setContentCache((prev) => ({
            ...prev,
            [newId]: { content, lastModifiedMs: created.lastModifiedMs }
          }));
          await scanSafUri(safTreeUri, true);
          const now = Date.now();
          persistProgressPatch(newId, { lastOpenedAt: now, lastMode: "read" });
          setLastReadItemId(newId);
          void kvSet(KV_LAST_READ_ITEM_ID, newId);
          const createdItem: MobileReaderItem = {
            id: newId,
            title: created.name.replace(/\.md$/i, ""),
            fileName: created.name,
            kind: "markdown",
            source: "saf",
            folderPath: folderPath || rootFolderPath,
            updatedAt: formatDateFromMs(created.lastModifiedMs),
            sizeBytes: content.length * 2,
            markdownContent: content,
            charCount: content.length,
            lastOpenedAt: now,
            fileModifiedMs: created.lastModifiedMs,
            safDocumentId: created.documentId,
            safUri: created.uri,
            safLastModifiedMs: created.lastModifiedMs
          };
          showToast(`已创建「${created.name}」`);
          return createdItem;
        } catch (e) {
          showToast(`写入 SAF 失败，已回退到本地：${String(e)}`);
        }
      }

      const now = Date.now();
      const id = `local:${now}`;
      const row: LocalDocRow = {
        id,
        title,
        fileName,
        folderPath: folderPath || LOCAL_INBOX_PATH,
        content,
        sizeBytes: content.length * 2,
        updatedAt: now
      };
      await upsertLocalDoc(row);
      setLocalDocs((prev) => [row, ...prev]);
      persistProgressPatch(id, { lastOpenedAt: now, lastMode: "read" });
      setLastReadItemId(id);
      void kvSet(KV_LAST_READ_ITEM_ID, id);
      showToast(`已创建「${fileName}」`);
      return {
        id,
        title,
        fileName,
        kind: "markdown",
        source: "local",
        folderPath: row.folderPath,
        updatedAt: formatDateFromMs(now),
        sizeBytes: row.sizeBytes,
        markdownContent: content,
        charCount: content.length,
        lastOpenedAt: now,
        fileModifiedMs: now
      };
    },
    [safTreeUri, safPermissionLost, findSafParentDocId, scanSafUri, rootFolderPath, persistProgressPatch, showToast]
  );

  const createFolder = useCallback(
    async (parentFolderPath: string, folderName: string): Promise<string | null> => {
      const cleanName = sanitizeFileName(folderName);
      if (!safTreeUri) {
        showToast("请先绑定默认文档目录后再新建文件夹");
        return null;
      }
      try {
        const parentDocId = findSafParentDocId(parentFolderPath);
        const created = await NativeSafFs.createFolder(safTreeUri, parentDocId, cleanName);
        const createdPath = `${parentFolderPath}/${created.name || cleanName}`;
        if (created.documentId) {
          safFolderDocIdCacheRef.current.set(createdPath, created.documentId);
        }
        await scanSafUri(safTreeUri, true);
        showToast(`已新建目录「${created.name || cleanName}」`);
        return createdPath;
      } catch (e) {
        showToast(`新建目录失败：${String(e)}`);
        return null;
      }
    },
    [safTreeUri, findSafParentDocId, scanSafUri, showToast]
  );

  const togglePinFolder = useCallback(
    (folderPath: string) => {
      if (!folderPath || folderPath === rootFolderPath) return;
      setPinnedFolderPaths((prev) => {
        const exists = prev.includes(folderPath);
        const next = exists ? prev.filter((p) => p !== folderPath) : [...prev, folderPath];
        void kvSet(KV_PINNED_FOLDERS, JSON.stringify(next));
        showToast(exists ? "已取消目录置顶" : "已置顶该目录");
        return next;
      });
    },
    [rootFolderPath, showToast]
  );

  const renameFolder = useCallback(
    async (folderPath: string, newName: string): Promise<string | null> => {
      const cleanName = sanitizeFileName(newName);
      if (!cleanName) return null;
      if (!safTreeUri) {
        showToast("仅支持重命名本地绑定目录中的文件夹");
        return null;
      }
      const targetFolder = folders.find((f) => f.path === folderPath);
      if (!targetFolder || !targetFolder.safDocumentId || !targetFolder.parentPath) {
        showToast("根目录不可重命名");
        return null;
      }
      if (targetFolder.name === cleanName) return folderPath;

      try {
        const oldDocIdPrefix = targetFolder.safDocumentId;
        const renamed = await NativeSafFs.renameDocument(
          safTreeUri,
          targetFolder.safDocumentId,
          cleanName
        );
        const newDocIdPrefix = renamed.documentId;
        const newFolderPath = `${targetFolder.parentPath}/${renamed.name || cleanName}`;

        // Migrate pinned folder paths under this subtree
        setPinnedFolderPaths((prev) => {
          const next = prev.map((p) =>
            p === folderPath
              ? newFolderPath
              : p.startsWith(`${folderPath}/`)
                ? `${newFolderPath}${p.slice(folderPath.length)}`
                : p
          );
          void kvSet(KV_PINNED_FOLDERS, JSON.stringify(next));
          return next;
        });

        // Migrate SQLite progress rows for SAF files whose documentId prefix changed
        if (oldDocIdPrefix && newDocIdPrefix && oldDocIdPrefix !== newDocIdPrefix) {
          const affected = itemsRef.current.filter(
            (it) =>
              it.source === "saf" &&
              it.safDocumentId &&
              it.safDocumentId.startsWith(`${oldDocIdPrefix}/`)
          );
          for (const it of affected) {
            const oldId = it.id;
            const newDocId = `${newDocIdPrefix}${it.safDocumentId!.slice(oldDocIdPrefix.length)}`;
            const newId = `saf:${newDocId}`;
            await migrateProgressId(oldId, newId);
            setProgressMap((prev) => {
              const row = prev[oldId];
              if (!row) return prev;
              const copy = { ...prev };
              delete copy[oldId];
              copy[newId] = { ...row, itemId: newId };
              return copy;
            });
            if (activePlaybackItemIdRef.current === oldId) setActivePlaybackItemId(newId);
            if (lastListenItemId === oldId) {
              setLastListenItemId(newId);
              void kvSet(KV_LAST_LISTEN_ITEM_ID, newId);
            }
            if (lastReadItemId === oldId) {
              setLastReadItemId(newId);
              void kvSet(KV_LAST_READ_ITEM_ID, newId);
            }
          }
        }

        await scanSafUri(safTreeUri, true);
        showToast(`目录已重命名为「${renamed.name || cleanName}」`);
        return newFolderPath;
      } catch (e) {
        showToast(`重命名目录失败：${String(e)}`);
        return null;
      }
    },
    [safTreeUri, folders, scanSafUri, showToast, lastListenItemId, lastReadItemId]
  );

  const deleteFolder = useCallback(
    async (folderPath: string): Promise<boolean> => {
      if (!safTreeUri) {
        showToast("仅支持删除本地绑定目录中的文件夹");
        return false;
      }
      const targetFolder = folders.find((f) => f.path === folderPath);
      if (!targetFolder || !targetFolder.safDocumentId || !targetFolder.parentPath) {
        showToast("根目录不可删除");
        return false;
      }

      // Stop playback if active item lives inside the deleted folder subtree
      const affectedIds = new Set(
        itemsRef.current
          .filter(
            (i) => i.folderPath === folderPath || i.folderPath.startsWith(`${folderPath}/`)
          )
          .map((i) => i.id)
      );
      if (activePlaybackItemIdRef.current && affectedIds.has(activePlaybackItemIdRef.current)) {
        NativeMediaTts.stop();
        setActivePlaybackItemId(null);
        setActivePlaybackKind(null);
        setActivePlaybackTitle("");
      }
      if (lastListenItemId && affectedIds.has(lastListenItemId)) {
        setLastListenItemId(null);
        void kvSet(KV_LAST_LISTEN_ITEM_ID, "");
      }
      if (lastReadItemId && affectedIds.has(lastReadItemId)) {
        setLastReadItemId(null);
        void kvSet(KV_LAST_READ_ITEM_ID, "");
      }

      try {
        await NativeSafFs.deleteDocument(safTreeUri, targetFolder.safDocumentId);
        setPinnedFolderPaths((prev) => {
          const next = prev.filter(
            (p) => p !== folderPath && !p.startsWith(`${folderPath}/`)
          );
          void kvSet(KV_PINNED_FOLDERS, JSON.stringify(next));
          return next;
        });
        await scanSafUri(safTreeUri, true);
        showToast(`已删除目录「${targetFolder.name}」`);
        return true;
      } catch (e) {
        showToast(`删除目录失败：${String(e)}`);
        return false;
      }
    },
    [safTreeUri, folders, scanSafUri, showToast, lastListenItemId, lastReadItemId]
  );

  const moveItemsToFolder = useCallback(
    async (itemIds: string[], targetFolderPath: string): Promise<number> => {
      if (itemIds.length === 0) return 0;
      const idSet = new Set(itemIds);
      const targets = itemsRef.current.filter(
        (i) => idSet.has(i.id) && i.source !== "sample" && i.folderPath !== targetFolderPath
      );
      if (targets.length === 0) {
        showToast("所选资料已在目标目录中");
        return 0;
      }

      const targetParentDocId = findSafParentDocId(targetFolderPath);
      let movedCount = 0;
      let touchedSaf = false;

      for (const item of targets) {
        if (item.source === "saf" && safTreeUri && item.safDocumentId) {
          try {
            const sourceParentDocId = findSafParentDocId(item.folderPath);
            const moved = await NativeSafFs.moveDocument(
              safTreeUri,
              item.safDocumentId,
              sourceParentDocId,
              targetParentDocId
            );
            const oldId = item.id;
            const newId = `saf:${moved.documentId}`;
            if (oldId !== newId) {
              await migrateProgressId(oldId, newId);
              setProgressMap((prev) => {
                const row = prev[oldId];
                if (!row) return prev;
                const copy = { ...prev };
                delete copy[oldId];
                copy[newId] = { ...row, itemId: newId };
                return copy;
              });
              setContentCache((prev) => {
                const cached = prev[oldId];
                if (!cached) return prev;
                const copy = { ...prev };
                delete copy[oldId];
                copy[newId] = cached;
                return copy;
              });
              if (activePlaybackItemIdRef.current === oldId) {
                setActivePlaybackItemId(newId);
              }
              if (lastListenItemId === oldId) {
                setLastListenItemId(newId);
                void kvSet(KV_LAST_LISTEN_ITEM_ID, newId);
              }
              if (lastReadItemId === oldId) {
                setLastReadItemId(newId);
                void kvSet(KV_LAST_READ_ITEM_ID, newId);
              }
            }
            movedCount++;
            touchedSaf = true;
          } catch {
            // continue moving remaining items
          }
        } else if (item.source === "local") {
          await updateLocalDocFolder(item.id, targetFolderPath);
          setLocalDocs((prev) =>
            prev.map((d) => (d.id === item.id ? { ...d, folderPath: targetFolderPath } : d))
          );
          movedCount++;
        } else if (item.source === "imported_audio") {
          await updateImportedAudioFolder(item.id, targetFolderPath);
          setImportedAudios((prev) =>
            prev.map((a) => (a.id === item.id ? { ...a, folderPath: targetFolderPath } : a))
          );
          movedCount++;
        }
      }

      if (touchedSaf && safTreeUri) {
        await scanSafUri(safTreeUri, true);
      }

      const targetLabel = targetFolderPath.split("/").pop() || targetFolderPath;
      if (movedCount > 0) {
        showToast(`已移动 ${movedCount} 个资料到「${targetLabel}」`);
      } else {
        showToast("移动失败，请检查目录授权或是否已存在同名文件");
      }
      return movedCount;
    },
    [safTreeUri, findSafParentDocId, scanSafUri, showToast, lastListenItemId, lastReadItemId]
  );

  const renameItem = useCallback(
    async (itemId: string, newTitleRaw: string): Promise<boolean> => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target || target.source === "sample") {
        showToast("内置示例文档不可重命名");
        return false;
      }
      const cleanTitle = sanitizeFileName(newTitleRaw);
      if (!cleanTitle || cleanTitle === target.title) return false;

      const extMatch = target.fileName.match(/(\.[A-Za-z0-9]+)$/);
      const ext = extMatch?.[1] ?? (target.kind === "markdown" ? ".md" : "");
      const newFileName = cleanTitle.toLowerCase().endsWith(ext.toLowerCase())
        ? cleanTitle
        : `${cleanTitle}${ext}`;

      if (target.source === "saf" && safTreeUri && target.safDocumentId) {
        try {
          const renamed = await NativeSafFs.renameDocument(
            safTreeUri,
            target.safDocumentId,
            newFileName
          );
          const oldId = target.id;
          const newId = `saf:${renamed.documentId}`;
          if (oldId !== newId) {
            await migrateProgressId(oldId, newId);
            setProgressMap((prev) => {
              const row = prev[oldId];
              if (!row) return prev;
              const copy = { ...prev };
              delete copy[oldId];
              copy[newId] = { ...row, itemId: newId };
              return copy;
            });
            setContentCache((prev) => {
              const cached = prev[oldId];
              if (!cached) return prev;
              const copy = { ...prev };
              delete copy[oldId];
              copy[newId] = cached;
              return copy;
            });
            if (activePlaybackItemIdRef.current === oldId) {
              setActivePlaybackItemId(newId);
              setActivePlaybackTitle(cleanTitle);
            }
            if (lastListenItemId === oldId) {
              setLastListenItemId(newId);
              void kvSet(KV_LAST_LISTEN_ITEM_ID, newId);
            }
            if (lastReadItemId === oldId) {
              setLastReadItemId(newId);
              void kvSet(KV_LAST_READ_ITEM_ID, newId);
            }
          } else if (activePlaybackItemIdRef.current === oldId) {
            setActivePlaybackTitle(cleanTitle);
          }
          await scanSafUri(safTreeUri, true);
          showToast(`已重命名为「${cleanTitle}」`);
          return true;
        } catch (e) {
          showToast(`重命名失败：${String(e)}`);
          return false;
        }
      }

      if (target.source === "local") {
        const existing = localDocs.find((d) => d.id === target.id);
        if (!existing) return false;
        const updated: LocalDocRow = {
          ...existing,
          title: cleanTitle,
          fileName: newFileName,
          updatedAt: Date.now()
        };
        await upsertLocalDoc(updated);
        setLocalDocs((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        if (activePlaybackItemIdRef.current === target.id) {
          setActivePlaybackTitle(cleanTitle);
        }
        showToast(`已重命名为「${cleanTitle}」`);
        return true;
      }

      if (target.source === "imported_audio") {
        const existing = importedAudios.find((a) => a.id === target.id);
        if (!existing) return false;
        const updated: ImportedAudioRow = {
          ...existing,
          title: cleanTitle,
          fileName: newFileName,
          updatedAt: Date.now()
        };
        await upsertImportedAudio(updated);
        setImportedAudios((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
        if (activePlaybackItemIdRef.current === target.id) {
          setActivePlaybackTitle(cleanTitle);
        }
        showToast(`已重命名为「${cleanTitle}」`);
        return true;
      }

      return false;
    },
    [safTreeUri, scanSafUri, localDocs, importedAudios, showToast, lastListenItemId, lastReadItemId]
  );

  const deleteItem = useCallback(
    async (itemId: string): Promise<boolean> => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target) return false;

      if (activePlaybackItemIdRef.current === itemId) {
        NativeMediaTts.stop();
        setActivePlaybackItemId(null);
        setActivePlaybackKind(null);
        setActivePlaybackTitle("");
      }
      if (lastListenItemId === itemId) {
        setLastListenItemId(null);
        void kvSet(KV_LAST_LISTEN_ITEM_ID, "");
      }
      if (lastReadItemId === itemId) {
        setLastReadItemId(null);
        void kvSet(KV_LAST_READ_ITEM_ID, "");
      }

      if (target.source === "saf" && safTreeUri && target.safDocumentId) {
        try {
          await NativeSafFs.deleteDocument(safTreeUri, target.safDocumentId);
          await scanSafUri(safTreeUri, true);
          showToast(`已删除「${target.fileName}」`);
          return true;
        } catch (e) {
          showToast(`删除失败：${String(e)}`);
          return false;
        }
      }

      if (target.source === "local") {
        await deleteLocalDoc(target.id);
        setLocalDocs((prev) => prev.filter((d) => d.id !== target.id));
        showToast(`已删除「${target.fileName}」`);
        return true;
      }

      if (target.source === "imported_audio") {
        await deleteImportedAudio(target.id);
        setImportedAudios((prev) => prev.filter((a) => a.id !== target.id));
        showToast(`已移除音频「${target.title}」`);
        return true;
      }

      showToast("内置示例文档不可删除");
      return false;
    },
    [safTreeUri, scanSafUri, showToast, lastListenItemId, lastReadItemId]
  );

  const deleteItems = useCallback(
    async (itemIds: string[]): Promise<number> => {
      if (itemIds.length === 0) return 0;
      const idSet = new Set(itemIds);
      const targets = itemsRef.current.filter((i) => idSet.has(i.id) && i.source !== "sample");
      if (targets.length === 0) return 0;

      if (activePlaybackItemIdRef.current && idSet.has(activePlaybackItemIdRef.current)) {
        NativeMediaTts.stop();
        setActivePlaybackItemId(null);
        setActivePlaybackKind(null);
        setActivePlaybackTitle("");
      }
      if (lastListenItemId && idSet.has(lastListenItemId)) {
        setLastListenItemId(null);
        void kvSet(KV_LAST_LISTEN_ITEM_ID, "");
      }
      if (lastReadItemId && idSet.has(lastReadItemId)) {
        setLastReadItemId(null);
        void kvSet(KV_LAST_READ_ITEM_ID, "");
      }

      let deletedCount = 0;
      let touchedSaf = false;
      const removedLocalIds = new Set<string>();
      const removedAudioIds = new Set<string>();

      for (const target of targets) {
        if (target.source === "saf" && safTreeUri && target.safDocumentId) {
          try {
            await NativeSafFs.deleteDocument(safTreeUri, target.safDocumentId);
            deletedCount++;
            touchedSaf = true;
          } catch {
            // continue deleting remaining items
          }
        } else if (target.source === "local") {
          await deleteLocalDoc(target.id);
          removedLocalIds.add(target.id);
          deletedCount++;
        } else if (target.source === "imported_audio") {
          await deleteImportedAudio(target.id);
          removedAudioIds.add(target.id);
          deletedCount++;
        }
      }

      if (removedLocalIds.size > 0) {
        setLocalDocs((prev) => prev.filter((d) => !removedLocalIds.has(d.id)));
      }
      if (removedAudioIds.size > 0) {
        setImportedAudios((prev) => prev.filter((a) => !removedAudioIds.has(a.id)));
      }
      if (touchedSaf && safTreeUri) {
        await scanSafUri(safTreeUri, true);
      }

      if (deletedCount > 0) {
        showToast(`已删除 ${deletedCount} 个文件`);
      } else {
        showToast("删除失败，请检查目录授权");
      }
      return deletedCount;
    },
    [safTreeUri, scanSafUri, showToast, lastListenItemId, lastReadItemId]
  );

  const readClipboardText = useCallback((): string => {
    try {
      return NativeSafFs.readClipboardText() ?? "";
    } catch {
      return "";
    }
  }, []);

  const copyToClipboard = useCallback(
    (text: string, toastLabel?: string): boolean => {
      const cleaned = text.trim();
      if (!cleaned) return false;
      try {
        const ok = NativeSafFs.writeClipboardText(cleaned);
        if (ok) {
          showToast(toastLabel ?? `已复制 ${cleaned.length} 字到剪贴板`);
        } else {
          showToast("复制失败，请重试");
        }
        return ok;
      } catch {
        showToast("复制失败，请重试");
        return false;
      }
    },
    [showToast]
  );

  const importAudioFile = useCallback(async (): Promise<MobileReaderItem | null> => {
    try {
      const picked = await NativeSafFs.pickAudioFile();
      if (!picked) return null;
      const now = Date.now();
      const id = `audio:${now}`;
      const title = picked.displayName.replace(/\.(mp3|m4a|wav|aac|ogg|flac)$/i, "");
      const row: ImportedAudioRow = {
        id,
        title,
        fileName: picked.displayName,
        uri: picked.uri,
        folderPath: `${rootFolderPath}/导入音频`,
        sizeBytes: picked.sizeBytes,
        audioFormat: inferAudioFormat(picked.displayName),
        durationMs: 0,
        updatedAt: now
      };
      await upsertImportedAudio(row);
      setImportedAudios((prev) => [row, ...prev]);
      showToast(`已导入音频「${title}」`);
      return {
        id,
        title,
        fileName: picked.displayName,
        kind: "audio",
        source: "imported_audio",
        folderPath: row.folderPath,
        updatedAt: formatDateFromMs(now),
        sizeBytes: picked.sizeBytes,
        audioFormat: row.audioFormat,
        lastAudioPositionMs: 0,
        lastOpenedAt: now,
        safUri: picked.uri
      };
    } catch (e) {
      showToast(`导入音频失败：${String(e)}`);
      return null;
    }
  }, [rootFolderPath, showToast]);

  // --- Unified Playback (TTS + External Audio inside MediaSessionService) ---
  const clearAuditionGuard = useCallback(() => {
    isAuditioningRef.current = false;
    needsResumeFromSnapshotRef.current = false;
    preAuditionSnapshotRef.current = null;
    setIsAuditioning(false);
    setAuditioningVoiceId(null);
  }, []);

  const capturePreAuditionSnapshotIfNeeded = useCallback(() => {
    if (isAuditioningRef.current || needsResumeFromSnapshotRef.current) {
      // Already captured from the real book/audio before a previous audition clip; preserve it!
      return;
    }
    const activeId = activePlaybackItemIdRef.current;
    const activeKind = activePlaybackKindRef.current;
    const snap = telemetryRef.current;
    if (!activeId || !activeKind) {
      preAuditionSnapshotRef.current = null;
      return;
    }
    const item = itemsRef.current.find((i) => i.id === activeId) ?? null;
    let heading = "";
    if (item && item.kind === "markdown" && item.markdownContent !== undefined) {
      const sd = getSpeechDocument(item);
      heading = sd?.segments[snap?.currentSegmentIndex ?? 0]?.headingPath.at(-1) ?? "";
    }
    const prog = progressMapRef.current[activeId];
    preAuditionSnapshotRef.current = {
      itemId: activeId,
      kind: activeKind,
      title: activePlaybackTitleRef.current || snap?.activeTitle || item?.title || "语音播控",
      segmentIndex: snap?.currentSegmentIndex ?? prog?.lastSegmentIndex ?? 0,
      totalSegments: snap?.totalSegments || prog?.totalSegments || 0,
      currentHeading: heading,
      currentSegmentText: snap?.currentSegmentText ?? "",
      audioPositionMs: snap?.audioPositionMs ?? prog?.lastAudioPositionMs ?? 0,
      audioDurationMs: snap?.audioDurationMs || prog?.audioDurationMs || item?.durationMs || 0
    };
  }, [getSpeechDocument]);

  const playMarkdownFromSegment = useCallback(
    async (
      itemId: string,
      startSegmentIndex = 0,
      explicitContent?: string,
      overrideVoiceId?: number
    ) => {
      clearAuditionGuard();
      let item = itemsRef.current.find((i) => i.id === itemId) ?? null;
      if (item && item.markdownContent === undefined && !explicitContent) {
        item = await ensureDocumentLoaded(itemId);
      }
      const rawContent = explicitContent ?? item?.markdownContent;
      if (!item || rawContent === undefined) {
        showToast("文档尚未加载完成，无法朗读");
        return;
      }

      const speechDoc = parseMarkdownToSpeechDocument(item.id, rawContent, settings.policy);
      const speakableSegments = speechDoc.segments
        .filter((s) => s.speakable && s.spokenText.trim().length > 0)
        .map((s) => ({ index: s.index, text: s.spokenText }));

      if (speakableSegments.length === 0) {
        showToast("当前文档没有可朗读的文本段落");
        return;
      }

      const modelId: TtsModelId = "kokoro-fp32-multi-lang-v1_1";
      const numThreads = 6;
      const speakerId = overrideVoiceId ?? settings.activeVoiceId;

      const now = Date.now();
      setActivePlaybackItemId(item.id);
      setActivePlaybackKind("markdown");
      setActivePlaybackTitle(item.title);
      setLastListenItemId(item.id);
      void kvSet(KV_LAST_LISTEN_ITEM_ID, item.id);
      setLastReadItemId(item.id);
      void kvSet(KV_LAST_READ_ITEM_ID, item.id);

      persistProgressPatch(item.id, {
        lastReadSegmentIndex: startSegmentIndex,
        lastSegmentIndex: startSegmentIndex,
        totalSegments: speechDoc.segments.length,
        lastMode: "voice",
        lastOpenedAt: now,
        lastListenedAt: now
      });

      await NativeMediaTts.startStreamingSegments({
        segments: speakableSegments,
        totalSegments: speechDoc.segments.length,
        totalChars: rawContent.length,
        modelId,
        numThreads,
        speakerId,
        playbackSpeed: settings.playbackSpeed,
        nativeSpeedMode: true,
        startSegmentIndex,
        title: item.title
      });
    },
    [clearAuditionGuard, ensureDocumentLoaded, persistProgressPatch, settings, showToast]
  );

  const playExternalAudio = useCallback(
    async (itemId: string, overrideItem?: MobileReaderItem, explicitStartPosMs?: number) => {
      clearAuditionGuard();
      const target = overrideItem ?? itemsRef.current.find((i) => i.id === itemId);
      if (!target || !target.safUri) {
        showToast("音频文件地址无效");
        return;
      }

      const prog = progressMapRef.current[target.id];
      const startPos =
        explicitStartPosMs !== undefined
          ? explicitStartPosMs
          : prog?.lastAudioPositionMs ?? target.lastAudioPositionMs ?? 0;

      const now = Date.now();
      setActivePlaybackItemId(target.id);
      setActivePlaybackKind("audio");
      setActivePlaybackTitle(target.title);
      setLastListenItemId(target.id);
      void kvSet(KV_LAST_LISTEN_ITEM_ID, target.id);
      persistProgressPatch(target.id, { lastOpenedAt: now, lastListenedAt: now });

      await NativeMediaTts.playExternalAudio({
        uri: target.safUri,
        title: target.title,
        startPositionMs: startPos,
        playbackSpeed: settings.playbackSpeed
      });
    },
    [clearAuditionGuard, persistProgressPatch, settings.playbackSpeed, showToast]
  );

  const togglePlayPause = useCallback(() => {
    if (isAuditioningRef.current || needsResumeFromSnapshotRef.current) {
      const saved = preAuditionSnapshotRef.current;
      if (saved) {
        if (saved.kind === "audio") {
          void playExternalAudio(saved.itemId, undefined, saved.audioPositionMs);
        } else {
          void playMarkdownFromSegment(saved.itemId, saved.segmentIndex);
        }
        return;
      }
      clearAuditionGuard();
      NativeMediaTts.stop();
      return;
    }
    NativeMediaTts.togglePauseResume();
  }, [clearAuditionGuard, playExternalAudio, playMarkdownFromSegment]);

  const stopPlayback = useCallback(() => {
    clearAuditionGuard();
    NativeMediaTts.stop();
    setActivePlaybackItemId(null);
    setActivePlaybackKind(null);
    setActivePlaybackTitle("");
  }, [clearAuditionGuard]);

  const stepSegment = useCallback(
    (delta: number) => {
      if (isAuditioningRef.current || needsResumeFromSnapshotRef.current) {
        const saved = preAuditionSnapshotRef.current;
        if (saved && saved.kind === "markdown") {
          const maxIdx = Math.max(0, saved.totalSegments - 1);
          const nextIdx = Math.max(0, Math.min(maxIdx, saved.segmentIndex + delta));
          void playMarkdownFromSegment(saved.itemId, nextIdx);
          return;
        }
      }
      if (delta > 0) NativeMediaTts.skipNext();
      else if (delta < 0) NativeMediaTts.skipPrev();
    },
    [playMarkdownFromSegment]
  );

  const jumpToSegment = useCallback(
    (itemId: string, segmentIndex: number, explicitContent?: string) => {
      if (
        !isAuditioningRef.current &&
        !needsResumeFromSnapshotRef.current &&
        activePlaybackItemIdRef.current === itemId &&
        activePlaybackKindRef.current === "markdown" &&
        telemetry &&
        (telemetry.status === "PLAYING" ||
          telemetry.status === "PAUSED" ||
          telemetry.status === "BUFFERING")
      ) {
        NativeMediaTts.jumpToSegment(segmentIndex);
        return;
      }
      void playMarkdownFromSegment(itemId, segmentIndex, explicitContent);
    },
    [playMarkdownFromSegment, telemetry]
  );

  const seekExternalAudio = useCallback(
    (positionMs: number) => {
      if (isAuditioningRef.current || needsResumeFromSnapshotRef.current) {
        const saved = preAuditionSnapshotRef.current;
        if (saved && saved.kind === "audio") {
          void playExternalAudio(saved.itemId, undefined, positionMs);
          return;
        }
      }
      NativeMediaTts.seekExternalAudio(positionMs);
    },
    [playExternalAudio]
  );

  const seekByDeltaMs = useCallback(
    (deltaMs: number) => {
      if (isAuditioningRef.current || needsResumeFromSnapshotRef.current) {
        const saved = preAuditionSnapshotRef.current;
        if (saved) {
          if (saved.kind === "audio") {
            const nextPos = Math.max(0, saved.audioPositionMs + deltaMs);
            void playExternalAudio(saved.itemId, undefined, nextPos);
          } else {
            void playMarkdownFromSegment(saved.itemId, saved.segmentIndex);
          }
          return;
        }
      }
      NativeMediaTts.seekByDeltaMs(deltaMs);
    },
    [playExternalAudio, playMarkdownFromSegment]
  );

  // --- Settings Updates ---
  const updateSettings = useCallback((updater: (prev: MobileSettings) => MobileSettings) => {
    setSettings((prev) => {
      const next = updater(prev);
      void saveSettings(next);
      return next;
    });
  }, []);

  const setPlaybackSpeed = useCallback(
    (speed: number) => {
      updateSettings((prev) => ({ ...prev, playbackSpeed: speed }));
      NativeMediaTts.setPlaybackSpeed(speed);
    },
    [updateSettings]
  );

  const setReadingTheme = useCallback(
    (theme: ReadingTheme) => {
      updateSettings((prev) => ({ ...prev, readingTheme: theme }));
    },
    [updateSettings]
  );

  const setTypography = useCallback(
    (fontSize: number, lineHeight: number) => {
      updateSettings((prev) => ({ ...prev, fontSize, lineHeight }));
    },
    [updateSettings]
  );

  const updatePolicy = useCallback(
    (partial: Partial<SanitizationPolicy>) => {
      speechDocCacheRef.current.clear();
      updateSettings((prev) => ({
        ...prev,
        policy: { ...prev.policy, ...partial }
      }));
    },
    [updateSettings]
  );

  const selectModel = useCallback(
    async (modelId: TtsModelId) => {
      updateSettings((prev) => ({
        ...prev,
        activeModelId: modelId
      }));
      showToast("正在预热 Kokoro FP32...");
      const snap = await NativeMediaTts.warmup("kokoro-fp32-multi-lang-v1_1", 6);
      setTelemetry(snap);
      if (snap.status === "ERROR") {
        showToast(`模型加载失败：${snap.errorMessage ?? "未知错误"}`);
      } else {
        showToast(`模型已就绪（加载 ${snap.modelLoadMs}ms）`);
      }
    },
    [updateSettings, showToast]
  );

  const selectVoice = useCallback(
    (voiceId: number) => {
      updateSettings((prev) => ({ ...prev, activeVoiceId: voiceId }));
      // If actively playing/paused on a markdown document (even after auditioning voices),
      // seamlessly restart from the real saved segment index with the new voice!
      const saved = preAuditionSnapshotRef.current;
      if (
        (isAuditioningRef.current || needsResumeFromSnapshotRef.current) &&
        saved &&
        saved.kind === "markdown"
      ) {
        void playMarkdownFromSegment(saved.itemId, saved.segmentIndex, undefined, voiceId);
        return;
      }
      const activeId = activePlaybackItemIdRef.current;
      if (
        activeId &&
        activePlaybackKindRef.current === "markdown" &&
        telemetry &&
        (telemetry.status === "PLAYING" ||
          telemetry.status === "PAUSED" ||
          telemetry.status === "BUFFERING")
      ) {
        void playMarkdownFromSegment(activeId, telemetry.currentSegmentIndex, undefined, voiceId);
      }
    },
    [playMarkdownFromSegment, telemetry, updateSettings]
  );

  const setSleepTimer = useCallback(
    (mode: SleepTimerMode, durationMinutes = 30) => {
      if (mode === "fixed") {
        const mins = Math.max(1, Math.min(240, Math.round(durationMinutes)));
        updateSettings((prev) => ({ ...prev, lastSleepTimerMinutes: mins }));
        NativeMediaTts.setSleepTimer("fixed", mins);
        showToast(`已设定 ${mins} 分钟后平滑淡出暂停`);
      } else if (mode === "end_of_segment") {
        NativeMediaTts.setSleepTimer("end_of_segment", 0);
        showToast("已设定播完当前段后自动暂停");
      } else {
        NativeMediaTts.cancelSleepTimer();
        showToast("已关闭定时暂停");
      }
    },
    [showToast, updateSettings]
  );

  const togglePureListenSubtitle = useCallback(() => {
    updateSettings((prev) => ({
      ...prev,
      pureListenShowSubtitle: !prev.pureListenShowSubtitle
    }));
  }, [updateSettings]);

  const previewVoice = useCallback(
    async (text: string, overrideVoiceId?: number) => {
      const sample = text.trim() || "你好，欢迎使用离线语音阅读，支持中英混读与流畅跟读。";
      const speakerId = overrideVoiceId ?? settings.activeVoiceId;
      // Isolate audition from main book/audio playback & SQLite breakpoint persistence
      capturePreAuditionSnapshotIfNeeded();
      auditionStartedAtRef.current = Date.now();
      isAuditioningRef.current = true;
      needsResumeFromSnapshotRef.current = Boolean(preAuditionSnapshotRef.current);
      setIsAuditioning(true);
      setAuditioningVoiceId(overrideVoiceId ?? null);
      try {
        await NativeMediaTts.startStreaming({
          rawText: sample,
          modelId: "kokoro-fp32-multi-lang-v1_1",
          numThreads: 6,
          speakerId,
          playbackSpeed: settings.playbackSpeed,
          nativeSpeedMode: true,
          startSegmentIndex: 0,
          title: "音色试听"
        });
      } catch (e) {
        isAuditioningRef.current = false;
        setIsAuditioning(false);
        setAuditioningVoiceId(null);
        showToast(`试听失败：${String(e)}`);
      }
    },
    [capturePreAuditionSnapshotIfNeeded, settings.activeVoiceId, settings.playbackSpeed, showToast]
  );

  const refreshWordAudioCache = useCallback(() => {
    try {
      setWordAudioEntries(NativeMediaTts.listWordAudioCache());
      setTelemetry(NativeMediaTts.getTelemetry());
    } catch {
      // ignore
    }
  }, []);

  const updateWordAudioConfig = useCallback(
    (partial: {
      wordAudioEnabled?: boolean;
      deepseekApiKey?: string;
      wordAudioVoiceId?: "stella" | "tide";
    }) => {
      setSettings((prev) => {
        const next: MobileSettings = {
          ...prev,
          wordAudioEnabled: partial.wordAudioEnabled ?? prev.wordAudioEnabled,
          deepseekApiKey: partial.deepseekApiKey ?? prev.deepseekApiKey,
          wordAudioVoiceId: partial.wordAudioVoiceId ?? prev.wordAudioVoiceId
        };
        void saveSettings(next);
        NativeMediaTts.setWordAudioConfig(
          next.wordAudioEnabled,
          next.deepseekApiKey,
          next.wordAudioVoiceId
        );
        setWordAudioEntries(NativeMediaTts.listWordAudioCache());
        setTelemetry(NativeMediaTts.getTelemetry());
        return next;
      });
    },
    []
  );

  const auditionWordAudio = useCallback(
    (wordOrFileName: string) => {
      capturePreAuditionSnapshotIfNeeded();
      auditionStartedAtRef.current = Date.now();
      isAuditioningRef.current = true;
      needsResumeFromSnapshotRef.current = Boolean(preAuditionSnapshotRef.current);
      setIsAuditioning(true);
      const ok = NativeMediaTts.auditionWordAudio(wordOrFileName);
      if (!ok) {
        isAuditioningRef.current = false;
        setIsAuditioning(false);
        showToast("未找到该词条音频");
      }
    },
    [capturePreAuditionSnapshotIfNeeded, showToast]
  );

  const regenerateWordAudio = useCallback(
    async (word: string, promptText: string): Promise<boolean> => {
      try {
        const entry = await NativeMediaTts.regenerateWordAudio(word, promptText);
        refreshWordAudioCache();
        showToast(`已重录「${entry.word}」（${Math.round(entry.durationMs)}ms）`);
        return true;
      } catch (e) {
        showToast(`重录失败：${String(e)}`);
        return false;
      }
    },
    [refreshWordAudioCache, showToast]
  );

  const deleteWordAudio = useCallback(
    (wordOrFileName: string) => {
      NativeMediaTts.deleteWordAudio(wordOrFileName);
      refreshWordAudioCache();
      showToast("已删除该词音缓存");
    },
    [refreshWordAudioCache, showToast]
  );

  const clearWordAudioCache = useCallback(() => {
    const removed = NativeMediaTts.clearWordAudioCache();
    refreshWordAudioCache();
    showToast(`已清空 ${removed} 条英文词音缓存`);
  }, [refreshWordAudioCache, showToast]);

  const syncCustomRulesToNative = useCallback((rules: CustomPronunciationItem[]) => {
    NativeMediaTts.setCustomPronunciations(
      rules
        .filter((r) => r.enabled)
        .map((r) => ({
          pattern: r.pattern,
          replacement: r.replacement,
          caseSensitive: r.caseSensitive
        }))
    );
  }, []);

  const saveCustomPronunciation = useCallback(
    async (input: {
      id?: string;
      pattern: string;
      replacement: string;
      caseSensitive: boolean;
      enabled?: boolean;
    }) => {
      const pattern = input.pattern.trim();
      const replacement = input.replacement.trim();
      if (!pattern || !replacement) return false;
      const item: CustomPronunciationItem = {
        id: input.id || `pron:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
        pattern,
        replacement,
        caseSensitive: input.caseSensitive,
        enabled: input.enabled ?? true,
        updatedAt: Date.now()
      };
      await upsertCustomPronunciation(item);
      setCustomPronunciations((prev) => {
        const next = [item, ...prev.filter((r) => r.id !== item.id)];
        syncCustomRulesToNative(next);
        return next;
      });
      showToast(`已保存发音规则：${pattern} → ${replacement}`);
      return true;
    },
    [showToast, syncCustomRulesToNative]
  );

  const toggleCustomPronunciation = useCallback(
    async (id: string, enabled: boolean) => {
      setCustomPronunciations((prev) => {
        const next = prev.map((r) =>
          r.id === id ? { ...r, enabled, updatedAt: Date.now() } : r
        );
        const updated = next.find((r) => r.id === id);
        if (updated) void upsertCustomPronunciation(updated);
        syncCustomRulesToNative(next);
        return next;
      });
    },
    [syncCustomRulesToNative]
  );

  const removeCustomPronunciation = useCallback(
    async (id: string) => {
      await deleteCustomPronunciation(id);
      setCustomPronunciations((prev) => {
        const next = prev.filter((r) => r.id !== id);
        syncCustomRulesToNative(next);
        return next;
      });
      showToast("已删除发音规则");
    },
    [showToast, syncCustomRulesToNative]
  );

  const previewSanitizedText = useCallback((text: string): string => {
    try {
      return NativeMediaTts.previewSanitizedText(text);
    } catch {
      return text;
    }
  }, []);

  const clearEphemeralCache = useCallback(() => {
    NativeMediaTts.clearCache();
    showToast("已清空临时语音缓存");
  }, [showToast]);

  const fixWordPronunciation = useCallback(
    async (word: string, spokenPrompt: string, replayCurrentSegment = true): Promise<boolean> => {
      const cleanWord = word.trim();
      const cleanPrompt = spokenPrompt.trim() || cleanWord;
      if (!cleanWord) return false;

      // 1. Upsert custom pronunciation rule so local fallback & text sanitizer stay in sync
      const existing = customPronunciations.find(
        (r) => r.pattern.toLowerCase() === cleanWord.toLowerCase()
      );
      if (cleanPrompt !== cleanWord) {
        await saveCustomPronunciation({
          id: existing?.id,
          pattern: cleanWord,
          replacement: cleanPrompt,
          caseSensitive: existing?.caseSensitive ?? false,
          enabled: true
        });
      }

      // 2. If word audio cache with DeepSeek key is active, immediately re-record crisp word WAV
      let rerecordOk = true;
      const canRerecordWordAudio = Boolean(settings.wordAudioEnabled && telemetry?.wordAudioHasKey);
      if (canRerecordWordAudio) {
        rerecordOk = await regenerateWordAudio(cleanWord, cleanPrompt);
      } else if (cleanPrompt === cleanWord) {
        showToast("请修改期望读法，或在设置中开启英文词音库并配置 API Key 后重录");
        return false;
      }

      // 3. Replay current segment from fresh synthesis if currently listening to a doc
      const saved = preAuditionSnapshotRef.current;
      const activeId = activePlaybackItemIdRef.current;
      const replaySegIdx =
        (isAuditioningRef.current || needsResumeFromSnapshotRef.current) &&
        saved &&
        saved.itemId === activeId
          ? saved.segmentIndex
          : telemetry?.currentSegmentIndex ?? 0;

      if (
        replayCurrentSegment &&
        activeId &&
        activePlaybackKindRef.current === "markdown" &&
        telemetry
      ) {
        NativeMediaTts.clearCache();
        void playMarkdownFromSegment(activeId, replaySegIdx);
      }

      return rerecordOk;
    },
    [
      customPronunciations,
      playMarkdownFromSegment,
      regenerateWordAudio,
      saveCustomPronunciation,
      settings.wordAudioEnabled,
      showToast,
      telemetry
    ]
  );

  const runSelfCheck = useCallback(async () => {
    try {
      const ttsPing = NativeMediaTts.ping();
      const safPing = NativeSafFs.ping();
      const wal = await getJournalMode();
      const msg = `${ttsPing} | ${safPing} | SQLite:${wal.toUpperCase()}`;
      setSelfCheckText(msg);
      showToast("原生引擎与 SQLite WAL 自检全部通过");
    } catch (e) {
      setSelfCheckText(`自检异常: ${String(e)}`);
    }
  }, [showToast]);

  // Standby item for "听" (Pure Listen) when engine is IDLE / cold start / stopped
  const standbyListenItem = useMemo<MobileReaderItem | null>(() => {
    if (items.length === 0) return null;
    if (activePlaybackItemId) {
      const active = items.find((i) => i.id === activePlaybackItemId);
      if (active) return active;
    }
    if (lastListenItemId) {
      const last = items.find((i) => i.id === lastListenItemId);
      if (last) return last;
    }
    const listened = items
      .filter((i) => (i.lastListenedAt ?? 0) > 0 || (i.lastSegmentIndex ?? 0) > 0 || (i.lastAudioPositionMs ?? 0) > 0)
      .sort((a, b) => (b.lastListenedAt ?? b.lastOpenedAt ?? 0) - (a.lastListenedAt ?? a.lastOpenedAt ?? 0));
    if (listened[0]) return listened[0];

    const opened = items
      .filter((i) => (i.lastOpenedAt ?? 0) > 0)
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
    if (opened[0]) return opened[0];

    return items[0] ?? null;
  }, [items, activePlaybackItemId, lastListenItemId]);

  // Standby markdown item for "读" (Document Workspace) when tapping bottom "读" tab directly
  const standbyReadItem = useMemo<MobileReaderItem | null>(() => {
    const docs = items.filter((i) => i.kind === "markdown");
    if (docs.length === 0) return null;
    if (lastReadItemId) {
      const last = docs.find((d) => d.id === lastReadItemId);
      if (last) return last;
    }
    if (activePlaybackItemId) {
      const active = docs.find((d) => d.id === activePlaybackItemId);
      if (active) return active;
    }
    const interacted = docs
      .filter((d) => (d.lastOpenedAt ?? 0) > 0 || (d.lastListenedAt ?? 0) > 0)
      .sort(
        (a, b) =>
          Math.max(b.lastOpenedAt ?? 0, b.lastListenedAt ?? 0) -
          Math.max(a.lastOpenedAt ?? 0, a.lastListenedAt ?? 0)
      );
    if (interacted[0]) return interacted[0];

    return docs[0] ?? null;
  }, [items, lastReadItemId, activePlaybackItemId]);

  return {
    booted,
    settings,
    telemetry,
    voiceModels,
    items,
    folders,
    rootFolderPath,
    safTreeUri,
    safRootName,
    safScan,
    safScanning,
    safPermissionLost,
    playback,
    auditioningVoiceId,
    effectiveCurrentSegmentText,
    standbyListenItem,
    standbyReadItem,
    librarySubTab,
    setLibrarySubTab,
    customPronunciations,
    wordAudioEntries,
    toastMessage,
    selfCheckText,
    showToast,
    getSpeechDocument,
    pickDefaultDirectory,
    refreshSafDirectory,
    ensureDocumentLoaded,
    markOpened,
    updateReadProgress,
    togglePinItems,
    saveDocument,
    createDocumentFromText,
    createFolder,
    togglePinFolder,
    renameFolder,
    deleteFolder,
    moveItemsToFolder,
    renameItem,
    deleteItem,
    deleteItems,
    readClipboardText,
    copyToClipboard,
    importAudioFile,
    playMarkdownFromSegment,
    playExternalAudio,
    togglePlayPause,
    stopPlayback,
    stepSegment,
    jumpToSegment,
    seekExternalAudio,
    seekByDeltaMs,
    setPlaybackSpeed,
    setReadingTheme,
    setTypography,
    updatePolicy,
    selectModel,
    selectVoice,
    setSleepTimer,
    togglePureListenSubtitle,
    previewVoice,
    saveCustomPronunciation,
    toggleCustomPronunciation,
    removeCustomPronunciation,
    previewSanitizedText,
    updateWordAudioConfig,
    refreshWordAudioCache,
    auditionWordAudio,
    regenerateWordAudio,
    deleteWordAudio,
    clearWordAudioCache,
    clearEphemeralCache,
    fixWordPronunciation,
    runSelfCheck
  };
}
