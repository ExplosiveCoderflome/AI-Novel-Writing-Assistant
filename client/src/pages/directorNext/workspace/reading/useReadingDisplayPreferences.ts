import {useCallback, useEffect, useState} from "react";
import {
  loadReadingDisplayPreferences,
  normalizeReadingDisplayPreferences,
  saveReadingDisplayPreferences,
  type ReadingDisplayPreferences,
} from "./displayPreferences";

const preferenceSubscribers = new Set<(next: ReadingDisplayPreferences) => void>();

function browserStorage(): Storage | null {
  try {return typeof window === "undefined" ? null : window.localStorage;} catch {return null;}
}

function broadcastPreferences(next: ReadingDisplayPreferences): void {
  for (const listener of preferenceSubscribers) {
    listener(next);
  }
}

export function useReadingDisplayPreferences() {
  const [preferences, setPreferences] = useState(() => loadReadingDisplayPreferences(browserStorage()));

  useEffect(() => {
    const listener = (next: ReadingDisplayPreferences) => {
      setPreferences((current) => (
        current.font === next.font
        && current.fontSize === next.fontSize
        && current.lineHeight === next.lineHeight
          ? current
          : next
      ));
    };
    preferenceSubscribers.add(listener);
    const onStorage = () => {
      listener(loadReadingDisplayPreferences(browserStorage()));
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", onStorage);
    }
    return () => {
      preferenceSubscribers.delete(listener);
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", onStorage);
      }
    };
  }, []);

  const updatePreferences = useCallback((next: ReadingDisplayPreferences) => {
    const safe = normalizeReadingDisplayPreferences(next);
    saveReadingDisplayPreferences(safe, browserStorage());
    broadcastPreferences(safe);
  }, []);

  return {preferences, updatePreferences};
}
