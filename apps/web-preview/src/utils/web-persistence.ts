import type { PersistedHostSnapshot, PersistencePort } from "@local-ai-reader/app-host";

const STORAGE_KEY = "local_ai_reader_state_v1";

/**
 * Web preview persistence adapter backed by localStorage.
 * On Android (Route B), this same PersistencePort maps to expo-sqlite (WAL) + native progress journal.
 */
export function createWebPersistencePort(): PersistencePort {
  return {
    load(): PersistedHostSnapshot | null {
      if (typeof window === "undefined") return null;
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as PersistedHostSnapshot;
        if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.items)) return null;
        return parsed;
      } catch {
        return null;
      }
    },
    save(snapshot: PersistedHostSnapshot): void {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      } catch {
        // Ignore storage quota errors (e.g., private browsing or huge pasted docs exceeding 5MB localStorage)
      }
    },
    clear(): void {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  };
}
