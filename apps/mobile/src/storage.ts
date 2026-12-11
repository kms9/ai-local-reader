import * as SQLite from "expo-sqlite";
import type { WorkspaceMode } from "@local-ai-reader/domain";
import { DEFAULT_SETTINGS, type MobileSettings } from "./types";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync("local_ai_md_reader.db");
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS kv_store (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS item_progress (
          item_id TEXT PRIMARY KEY NOT NULL,
          last_read_seg INTEGER DEFAULT 0,
          last_listen_seg INTEGER DEFAULT 0,
          total_segments INTEGER DEFAULT 0,
          last_audio_pos_ms INTEGER DEFAULT 0,
          audio_duration_ms INTEGER DEFAULT 0,
          last_mode TEXT DEFAULT 'read',
          last_opened_at INTEGER DEFAULT 0,
          last_listened_at INTEGER DEFAULT 0,
          is_pinned INTEGER DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS local_docs (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          file_name TEXT NOT NULL,
          folder_path TEXT NOT NULL,
          content TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS imported_audios (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL,
          file_name TEXT NOT NULL,
          uri TEXT NOT NULL,
          folder_path TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          audio_format TEXT NOT NULL,
          duration_ms INTEGER DEFAULT 0,
          updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS custom_pronunciations (
          id TEXT PRIMARY KEY NOT NULL,
          pattern TEXT NOT NULL,
          replacement TEXT NOT NULL,
          case_sensitive INTEGER NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL
        );
      `);
      // Safe non-destructive schema migration for existing installs
      const cols = await db.getAllAsync<{ name: string }>("PRAGMA table_info(item_progress);");
      const colNames = new Set(cols.map((c) => c.name));
      if (!colNames.has("last_listened_at")) {
        await db.execAsync("ALTER TABLE item_progress ADD COLUMN last_listened_at INTEGER DEFAULT 0;");
      }
      if (!colNames.has("is_pinned")) {
        await db.execAsync("ALTER TABLE item_progress ADD COLUMN is_pinned INTEGER DEFAULT 0;");
      }
      return db;
    })();
  }
  return dbPromise;
}

export async function getJournalMode(): Promise<string> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ journal_mode: string }>("PRAGMA journal_mode;");
  return row?.journal_mode ?? "unknown";
}

export async function kvGet(key: string): Promise<string | null> {
  const db = await getDb();
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM kv_store WHERE key = ?;",
    [key]
  );
  return row?.value ?? null;
}

export async function kvSet(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at;",
    [key, value, Date.now()]
  );
}

export async function loadSettings(): Promise<MobileSettings> {
  const raw = await kvGet("reader.settings.v1");
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as Partial<MobileSettings>;
    const migratedLimit =
      !parsed.ephemeralLimitMb || parsed.ephemeralLimitMb <= 150
        ? DEFAULT_SETTINGS.ephemeralLimitMb
        : parsed.ephemeralLimitMb;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      ephemeralLimitMb: migratedLimit,
      policy: {
        ...DEFAULT_SETTINGS.policy,
        ...(parsed.policy ?? {})
      }
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSettings(settings: MobileSettings): Promise<void> {
  await kvSet("reader.settings.v1", JSON.stringify(settings));
}

export interface PersistedProgressRow {
  itemId: string;
  lastReadSegmentIndex: number;
  lastSegmentIndex: number;
  totalSegments: number;
  lastAudioPositionMs: number;
  audioDurationMs: number;
  lastMode: WorkspaceMode;
  lastOpenedAt: number;
  lastListenedAt: number;
  isPinned: boolean;
}

export async function loadAllProgress(): Promise<Record<string, PersistedProgressRow>> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    item_id: string;
    last_read_seg: number;
    last_listen_seg: number;
    total_segments: number;
    last_audio_pos_ms: number;
    audio_duration_ms: number;
    last_mode: string;
    last_opened_at: number;
    last_listened_at?: number;
    is_pinned?: number;
  }>("SELECT * FROM item_progress;");

  const map: Record<string, PersistedProgressRow> = {};
  for (const r of rows) {
    map[r.item_id] = {
      itemId: r.item_id,
      lastReadSegmentIndex: r.last_read_seg ?? 0,
      lastSegmentIndex: r.last_listen_seg ?? 0,
      totalSegments: r.total_segments ?? 0,
      lastAudioPositionMs: r.last_audio_pos_ms ?? 0,
      audioDurationMs: r.audio_duration_ms ?? 0,
      lastMode: (r.last_mode as WorkspaceMode) || "read",
      lastOpenedAt: r.last_opened_at ?? 0,
      lastListenedAt: r.last_listened_at ?? 0,
      isPinned: Boolean(r.is_pinned)
    };
  }
  return map;
}

export async function upsertProgress(row: PersistedProgressRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO item_progress (
      item_id, last_read_seg, last_listen_seg, total_segments,
      last_audio_pos_ms, audio_duration_ms, last_mode, last_opened_at,
      last_listened_at, is_pinned
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(item_id) DO UPDATE SET
      last_read_seg = excluded.last_read_seg,
      last_listen_seg = excluded.last_listen_seg,
      total_segments = excluded.total_segments,
      last_audio_pos_ms = excluded.last_audio_pos_ms,
      audio_duration_ms = excluded.audio_duration_ms,
      last_mode = excluded.last_mode,
      last_opened_at = excluded.last_opened_at,
      last_listened_at = excluded.last_listened_at,
      is_pinned = excluded.is_pinned;`,
    [
      row.itemId,
      row.lastReadSegmentIndex,
      row.lastSegmentIndex,
      row.totalSegments,
      row.lastAudioPositionMs,
      row.audioDurationMs,
      row.lastMode,
      row.lastOpenedAt,
      row.lastListenedAt ?? 0,
      row.isPinned ? 1 : 0
    ]
  );
}

export interface LocalDocRow {
  id: string;
  title: string;
  fileName: string;
  folderPath: string;
  content: string;
  sizeBytes: number;
  updatedAt: number;
}

export async function loadLocalDocs(): Promise<LocalDocRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    title: string;
    file_name: string;
    folder_path: string;
    content: string;
    size_bytes: number;
    updated_at: number;
  }>("SELECT * FROM local_docs ORDER BY updated_at DESC;");

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    fileName: r.file_name,
    folderPath: r.folder_path,
    content: r.content,
    sizeBytes: r.size_bytes,
    updatedAt: r.updated_at
  }));
}

export async function upsertLocalDoc(doc: LocalDocRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO local_docs (id, title, file_name, folder_path, content, size_bytes, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       file_name = excluded.file_name,
       folder_path = excluded.folder_path,
       content = excluded.content,
       size_bytes = excluded.size_bytes,
       updated_at = excluded.updated_at;`,
    [doc.id, doc.title, doc.fileName, doc.folderPath, doc.content, doc.sizeBytes, doc.updatedAt]
  );
}

export async function deleteLocalDoc(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM local_docs WHERE id = ?;", [id]);
}

export async function updateLocalDocFolder(id: string, folderPath: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("UPDATE local_docs SET folder_path = ? WHERE id = ?;", [folderPath, id]);
}

export async function migrateProgressId(oldItemId: string, newItemId: string): Promise<void> {
  if (!oldItemId || !newItemId || oldItemId === newItemId) return;
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO item_progress (
      item_id, last_read_seg, last_listen_seg, total_segments,
      last_audio_pos_ms, audio_duration_ms, last_mode, last_opened_at,
      last_listened_at, is_pinned
    )
    SELECT ?, last_read_seg, last_listen_seg, total_segments,
      last_audio_pos_ms, audio_duration_ms, last_mode, last_opened_at,
      last_listened_at, is_pinned
    FROM item_progress WHERE item_id = ?;`,
    [newItemId, oldItemId]
  );
  await db.runAsync("DELETE FROM item_progress WHERE item_id = ?;", [oldItemId]);
}

export interface ImportedAudioRow {
  id: string;
  title: string;
  fileName: string;
  uri: string;
  folderPath: string;
  sizeBytes: number;
  audioFormat: "MP3" | "M4A" | "WAV";
  durationMs: number;
  updatedAt: number;
}

export async function loadImportedAudios(): Promise<ImportedAudioRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    title: string;
    file_name: string;
    uri: string;
    folder_path: string;
    size_bytes: number;
    audio_format: string;
    duration_ms: number;
    updated_at: number;
  }>("SELECT * FROM imported_audios ORDER BY updated_at DESC;");

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    fileName: r.file_name,
    uri: r.uri,
    folderPath: r.folder_path,
    sizeBytes: r.size_bytes,
    audioFormat: (r.audio_format as "MP3" | "M4A" | "WAV") || "MP3",
    durationMs: r.duration_ms ?? 0,
    updatedAt: r.updated_at
  }));
}

export async function upsertImportedAudio(audio: ImportedAudioRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO imported_audios (id, title, file_name, uri, folder_path, size_bytes, audio_format, duration_ms, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       title = excluded.title,
       file_name = excluded.file_name,
       uri = excluded.uri,
       folder_path = excluded.folder_path,
       size_bytes = excluded.size_bytes,
       audio_format = excluded.audio_format,
       duration_ms = excluded.duration_ms,
       updated_at = excluded.updated_at;`,
    [
      audio.id,
      audio.title,
      audio.fileName,
      audio.uri,
      audio.folderPath,
      audio.sizeBytes,
      audio.audioFormat,
      audio.durationMs,
      audio.updatedAt
    ]
  );
}

export async function deleteImportedAudio(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM imported_audios WHERE id = ?;", [id]);
}

export async function updateImportedAudioFolder(id: string, folderPath: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("UPDATE imported_audios SET folder_path = ? WHERE id = ?;", [folderPath, id]);
}

export interface CustomPronunciationRow {
  id: string;
  pattern: string;
  replacement: string;
  caseSensitive: boolean;
  enabled: boolean;
  updatedAt: number;
}

export async function loadCustomPronunciations(): Promise<CustomPronunciationRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    id: string;
    pattern: string;
    replacement: string;
    case_sensitive: number;
    enabled: number;
    updated_at: number;
  }>("SELECT * FROM custom_pronunciations ORDER BY updated_at DESC;");

  return rows.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    replacement: r.replacement,
    caseSensitive: r.case_sensitive !== 0,
    enabled: r.enabled !== 0,
    updatedAt: r.updated_at
  }));
}

export async function upsertCustomPronunciation(row: CustomPronunciationRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT INTO custom_pronunciations (id, pattern, replacement, case_sensitive, enabled, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       pattern = excluded.pattern,
       replacement = excluded.replacement,
       case_sensitive = excluded.case_sensitive,
       enabled = excluded.enabled,
       updated_at = excluded.updated_at;`,
    [
      row.id,
      row.pattern,
      row.replacement,
      row.caseSensitive ? 1 : 0,
      row.enabled ? 1 : 0,
      row.updatedAt
    ]
  );
}

export async function deleteCustomPronunciation(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM custom_pronunciations WHERE id = ?;", [id]);
}
