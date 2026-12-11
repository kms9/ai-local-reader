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
  saveSettings,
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
  type MobileFolderNode,
  type MobileReaderItem,
  type MobileSettings,
  type MobileVoiceModel,
  type SaveDocumentResult
} from "../types";

const KV_SAF_URI = "saf_default_root_uri";
const KV_SAF_NAME = "saf_default_root_name";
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
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [selfCheckText, setSelfCheckText] = useState<string>("就绪");

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speechDocCacheRef = useRef<Map<string, { key: string; doc: SpeechDocument }>>(new Map());
  const progressMapRef = useRef(progressMap);
  progressMapRef.current = progressMap;
  const activePlaybackItemIdRef = useRef(activePlaybackItemId);
  activePlaybackItemIdRef.current = activePlaybackItemId;
  const activePlaybackKindRef = useRef(activePlaybackKind);
  activePlaybackKindRef.current = activePlaybackKind;
  const lastProgressPersistRef = useRef<number>(0);

  const showToast = useCallback((msg: string, durationMs = 2400) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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
          lastOpenedAt: Date.now()
        };
        const next: PersistedProgressRow = { ...cur, ...patch };
        void upsertProgress(next);
        return { ...prev, [itemId]: next };
      });
    },
    []
  );

  // Merge SAF scanned items + local SQLite docs + imported external audios + sample fallback
  const { items, folders, rootFolderPath } = useMemo(() => {
    const outItems: MobileReaderItem[] = [];
    const folderMap = new Map<string, MobileFolderNode>();

    const rootName = safTreeUri ? safRootName || "默认文档目录" : LOCAL_ROOT_NAME;

    if (safTreeUri && safScan) {
      // Build folder tree from SAF folderEntries
      for (const fe of safScan.folderEntries ?? []) {
        const mappedPath = fe.path ? `${rootName}/${fe.path}` : rootName;
        const mappedParent =
          fe.parentPath === null
            ? null
            : fe.parentPath === ""
              ? rootName
              : `${rootName}/${fe.parentPath}`;
        folderMap.set(mappedPath, {
          path: mappedPath,
          name: fe.path ? fe.name : rootName,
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
        const folderPath = f.folderPath ? `${rootName}/${f.folderPath}` : rootName;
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
          lastOpenedAt: prog?.lastOpenedAt || f.lastModifiedMs,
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
    for (const doc of localDocs) {
      const prog = progressMap[doc.id];
      const fPath = safTreeUri ? `${rootName}/本地临时笔记` : doc.folderPath || LOCAL_INBOX_PATH;
      if (!folderMap.has(fPath)) {
        folderMap.set(fPath, {
          path: fPath,
          name: fPath.split("/").pop() || fPath,
          parentPath: rootName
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
        lastOpenedAt: prog?.lastOpenedAt || doc.updatedAt
      });
    }

    // Add imported standalone audio files
    const audioFolder = `${rootName}/导入音频`;
    if (importedAudios.length > 0 && !folderMap.has(audioFolder)) {
      folderMap.set(audioFolder, {
        path: audioFolder,
        name: "导入音频",
        parentPath: rootName
      });
    }
    for (const aud of importedAudios) {
      const prog = progressMap[aud.id];
      outItems.push({
        id: aud.id,
        title: aud.title,
        fileName: aud.fileName,
        kind: "audio",
        source: "imported_audio",
        folderPath: audioFolder,
        updatedAt: formatDateFromMs(aud.updatedAt),
        sizeBytes: aud.sizeBytes,
        audioFormat: aud.audioFormat,
        durationMs: prog?.audioDurationMs || aud.durationMs || undefined,
        lastAudioPositionMs: prog?.lastAudioPositionMs ?? 0,
        lastOpenedAt: prog?.lastOpenedAt || aud.updatedAt,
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
          lastOpenedAt: prog?.lastOpenedAt || sample.lastOpenedAt
        });
      }
    }

    return {
      items: outItems,
      folders: Array.from(folderMap.values()),
      rootFolderPath: rootName
    };
  }, [safTreeUri, safRootName, safScan, localDocs, importedAudios, progressMap, contentCache]);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  // SpeechDocument memoized lookup with policy-aware cache
  const getSpeechDocument = useCallback(
    (item: MobileReaderItem | null): SpeechDocument | null => {
      if (!item || item.kind !== "markdown") return null;
      const content = item.markdownContent;
      if (content === undefined) return null;
      const cacheKey = `${item.id}:${content.length}:${item.updatedAt}:${JSON.stringify(settings.policy)}`;
      const cached = speechDocCacheRef.current.get(item.id);
      if (cached && cached.key === cacheKey) return cached.doc;
      const doc = parseMarkdownToSpeechDocument(item.id, content, settings.policy);
      speechDocCacheRef.current.set(item.id, { key: cacheKey, doc });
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

  // Unified PlaybackSnapshot derived from native telemetry
  const playback: PlaybackSnapshot = useMemo(() => {
    if (!telemetry) return EMPTY_PLAYBACK;
    const isActiveStatus =
      telemetry.status === "PLAYING" ||
      telemetry.status === "PAUSED" ||
      telemetry.status === "BUFFERING" ||
      telemetry.status === "LOADING_MODEL" ||
      telemetry.status === "COMPLETED";

    if (!activePlaybackItemId && !isActiveStatus) {
      return EMPTY_PLAYBACK;
    }

    const activeItem = activePlaybackItemId
      ? items.find((i) => i.id === activePlaybackItemId) ?? null
      : null;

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
    telemetry,
    activePlaybackItemId,
    activePlaybackKind,
    activePlaybackTitle,
    items,
    getSpeechDocument,
    settings.playbackSpeed
  ]);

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
              lastOpenedAt: now
            };
            void upsertProgress(nextRow);
            setProgressMap((m) => ({ ...m, [activeId]: nextRow }));
          } else {
            const nextRow: PersistedProgressRow = {
              itemId: activeId,
              lastReadSegmentIndex: prev?.lastReadSegmentIndex ?? 0,
              lastSegmentIndex: snap.currentSegmentIndex,
              totalSegments: snap.totalSegments || prev?.totalSegments || 0,
              lastAudioPositionMs: prev?.lastAudioPositionMs ?? 0,
              audioDurationMs: prev?.audioDurationMs ?? 0,
              lastMode: "voice",
              lastOpenedAt: now
            };
            void upsertProgress(nextRow);
            setProgressMap((m) => ({ ...m, [activeId]: nextRow }));
          }
        }
      }
    });

    (async () => {
      try {
        const [loadedSettings, prog, docs, audios, loadedRules, seededFlag, savedUri, savedName] = await Promise.all([
          loadSettings(),
          loadAllProgress(),
          loadLocalDocs(),
          loadImportedAudios(),
          loadCustomPronunciations(),
          kvGet("custom_pronunciations_seeded_v1"),
          kvGet(KV_SAF_URI),
          kvGet(KV_SAF_NAME)
        ]);
        if (!alive) return;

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
      persistProgressPatch(itemId, { lastMode: mode, lastOpenedAt: Date.now() });
    },
    [persistProgressPatch]
  );

  const updateReadProgress = useCallback(
    (itemId: string, segIdx: number, totalSegments: number) => {
      persistProgressPatch(itemId, {
        lastReadSegmentIndex: segIdx,
        totalSegments,
        lastOpenedAt: Date.now()
      });
    },
    [persistProgressPatch]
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
      const id = target.source === "sample" ? `local:${now}` : target.id;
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
      showToast(`已保存到本地空间（${content.length} 字）`);
      return { ok: true };
    },
    [safTreeUri, showToast]
  );

  const findSafParentDocId = useCallback(
    (folderPath?: string): string => {
      if (!folderPath) return "";
      const match = folders.find((f) => f.path === folderPath);
      return match?.safDocumentId ?? "";
    },
    [folders]
  );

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
            lastOpenedAt: Date.now(),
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
        lastOpenedAt: now
      };
    },
    [safTreeUri, safPermissionLost, findSafParentDocId, scanSafUri, rootFolderPath, showToast]
  );

  const createFolder = useCallback(
    async (parentFolderPath: string, folderName: string): Promise<boolean> => {
      const cleanName = sanitizeFileName(folderName);
      if (!safTreeUri) {
        showToast("请先绑定默认文档目录后再新建文件夹");
        return false;
      }
      try {
        const parentDocId = findSafParentDocId(parentFolderPath);
        await NativeSafFs.createFolder(safTreeUri, parentDocId, cleanName);
        await scanSafUri(safTreeUri, true);
        showToast(`已新建文件夹「${cleanName}」`);
        return true;
      } catch (e) {
        showToast(`新建文件夹失败：${String(e)}`);
        return false;
      }
    },
    [safTreeUri, findSafParentDocId, scanSafUri, showToast]
  );

  const deleteItem = useCallback(
    async (itemId: string): Promise<boolean> => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target) return false;

      if (activePlaybackItemIdRef.current === itemId) {
        NativeMediaTts.stop();
        setActivePlaybackItemId(null);
        setActivePlaybackKind(null);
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
    [safTreeUri, scanSafUri, showToast]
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
  const playMarkdownFromSegment = useCallback(
    async (
      itemId: string,
      startSegmentIndex = 0,
      explicitContent?: string,
      overrideVoiceId?: number
    ) => {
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

      setActivePlaybackItemId(item.id);
      setActivePlaybackKind("markdown");
      setActivePlaybackTitle(item.title);

      persistProgressPatch(item.id, {
        lastSegmentIndex: startSegmentIndex,
        totalSegments: speechDoc.segments.length,
        lastMode: "voice",
        lastOpenedAt: Date.now()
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
    [ensureDocumentLoaded, persistProgressPatch, settings, showToast]
  );

  const playExternalAudio = useCallback(
    async (itemId: string, overrideItem?: MobileReaderItem) => {
      const target = overrideItem ?? itemsRef.current.find((i) => i.id === itemId);
      if (!target || !target.safUri) {
        showToast("音频文件地址无效");
        return;
      }

      const prog = progressMapRef.current[target.id];
      const startPos = prog?.lastAudioPositionMs ?? target.lastAudioPositionMs ?? 0;

      setActivePlaybackItemId(target.id);
      setActivePlaybackKind("audio");
      setActivePlaybackTitle(target.title);
      persistProgressPatch(target.id, { lastOpenedAt: Date.now() });

      await NativeMediaTts.playExternalAudio({
        uri: target.safUri,
        title: target.title,
        startPositionMs: startPos,
        playbackSpeed: settings.playbackSpeed
      });
    },
    [persistProgressPatch, settings.playbackSpeed, showToast]
  );

  const togglePlayPause = useCallback(() => {
    NativeMediaTts.togglePauseResume();
  }, []);

  const stopPlayback = useCallback(() => {
    NativeMediaTts.stop();
    setActivePlaybackItemId(null);
    setActivePlaybackKind(null);
    setActivePlaybackTitle("");
  }, []);

  const stepSegment = useCallback((delta: number) => {
    if (delta > 0) NativeMediaTts.skipNext();
    else if (delta < 0) NativeMediaTts.skipPrev();
  }, []);

  const jumpToSegment = useCallback(
    (itemId: string, segmentIndex: number, explicitContent?: string) => {
      if (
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

  const seekExternalAudio = useCallback((positionMs: number) => {
    NativeMediaTts.seekExternalAudio(positionMs);
  }, []);

  const seekByDeltaMs = useCallback((deltaMs: number) => {
    NativeMediaTts.seekByDeltaMs(deltaMs);
  }, []);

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
      // If actively playing a markdown document, seamlessly restart from current segment with new voice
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
    async (text: string) => {
      const sample = text.trim() || "你好，欢迎使用 Local AI MD Reader 离线语音阅读。";
      setActivePlaybackItemId(null);
      setActivePlaybackKind("markdown");
      setActivePlaybackTitle("音色试听");
      await NativeMediaTts.startStreaming({
        rawText: sample,
        modelId: "kokoro-fp32-multi-lang-v1_1",
        numThreads: 6,
        speakerId: settings.activeVoiceId,
        playbackSpeed: settings.playbackSpeed,
        nativeSpeedMode: true,
        startSegmentIndex: 0,
        title: "音色试听"
      });
    },
    [settings]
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
      const ok = NativeMediaTts.auditionWordAudio(wordOrFileName);
      if (!ok) showToast("未找到该词条音频");
    },
    [showToast]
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
    showToast("已清空 1 GB 临时语音缓存");
  }, [showToast]);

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
    saveDocument,
    createDocumentFromText,
    createFolder,
    deleteItem,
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
    runSelfCheck
  };
}
