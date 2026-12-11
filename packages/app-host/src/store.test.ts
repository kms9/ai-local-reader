import { describe, expect, it } from "vitest";
import { ReaderAppHost, type PersistedHostSnapshot, type PersistencePort } from "./store";

function createMemoryPersistence(): PersistencePort & { raw: PersistedHostSnapshot | null } {
  const port = {
    raw: null as PersistedHostSnapshot | null,
    load() {
      return port.raw ? (JSON.parse(JSON.stringify(port.raw)) as PersistedHostSnapshot) : null;
    },
    save(snapshot: PersistedHostSnapshot) {
      port.raw = JSON.parse(JSON.stringify(snapshot)) as PersistedHostSnapshot;
    },
    clear() {
      port.raw = null;
    }
  };
  return port;
}

describe("ReaderAppHost breakpoint persistence across process kill & restart", () => {
  it("restores per-document voice & reading breakpoints, external audio position, and pasted docs after restart", () => {
    const persistence = createMemoryPersistence();

    // Session 1: paste a doc, jump to segment 18 on 20k doc, seek external MP3 to 15:00
    const session1 = new ReaderAppHost(null, persistence);
    const pasted = session1.createDocumentFromText("# 粘贴长文测试\n\n第一段。\n\n第二段。");
    session1.playMarkdownFromSegment("doc-long-20k", 18);
    session1.updateReadProgress("doc-agent-runtime", 6, 11);
    session1.setPlaybackSpeed(1.5);
    session1.playExternalAudio("audio-agent-podcast", 15 * 60 * 1000);
    session1.pausePlayback(); // flush timers cleanly before simulated kill

    // Simulate OS killing the app and relaunching a brand new ReaderAppHost instance
    const session2 = new ReaderAppHost(null, persistence);
    const snap = session2.getSnapshot();

    expect(snap.restoredFromDisk).toBe(true);
    // Cold launch restores breakpoint in paused-ready state (does not auto-blast audio)
    expect(snap.playback.isPlaying).toBe(false);
    expect(snap.playback.activeItemId).toBe("audio-agent-podcast");
    expect(snap.playback.audioPositionMs).toBe(15 * 60 * 1000);
    expect(snap.playback.playbackSpeed).toBe(1.5);

    // Pasted document survives restart
    expect(snap.items.some((i) => i.id === pasted.id && i.title === "粘贴长文测试")).toBe(true);

    // Per-document voice breakpoint on 20k doc survived independently
    const longDoc = snap.items.find((i) => i.id === "doc-long-20k");
    expect(longDoc?.lastSegmentIndex).toBe(18);

    // Independent reading breakpoint on another doc survived too
    const runtimeDoc = snap.items.find((i) => i.id === "doc-agent-runtime");
    expect(runtimeDoc?.lastReadSegmentIndex).toBe(6);
  });
});
