import type { SpeechDriver } from "@local-ai-reader/app-host";

/** Browser Web Speech API adapter so users can hear real spoken rhythm immediately in the static HTML preview. */
export function createBrowserSpeechDriver(): SpeechDriver {
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const clearFallback = () => {
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  return {
    speak(text: string, speed: number, onEnd: () => void) {
      clearFallback();
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        fallbackTimer = setTimeout(onEnd, Math.max(1200, Math.round((text.length * 180) / speed)));
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = "zh-CN";
        utter.rate = Math.max(0.5, Math.min(2.0, speed));
        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          clearFallback();
          onEnd();
        };
        utter.onend = done;
        utter.onerror = done;
        window.speechSynthesis.speak(utter);

        // Safety timer in case browser SpeechSynthesis fails to fire onend
        const safetyMs = Math.max(2500, Math.round(((text.length * 360) / speed) + 4000));
        fallbackTimer = setTimeout(done, safetyMs);
      } catch {
        fallbackTimer = setTimeout(onEnd, Math.max(1200, Math.round((text.length * 180) / speed)));
      }
    },
    stop() {
      clearFallback();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    }
  };
}

export function formatDurationMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
