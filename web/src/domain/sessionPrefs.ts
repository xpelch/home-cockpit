import type { PermissionMode } from "./types";

export interface SessionPreferences {
  readonly pinnedIds: readonly string[];
  readonly mutedIds: readonly string[];
}

const storageKey = "home-cockpit-session-prefs";
const steerPermissionStorageKey = "home-cockpit-steer-permission-mode";

export const permissionModeOptions: readonly {
  readonly value: PermissionMode;
  readonly label: string;
}[] = [
  { value: "auto", label: "Auto (safe)" },
  { value: "bypass", label: "Bypass all" },
  { value: "acceptEdits", label: "Accept edits" },
  { value: "plan", label: "Plan (read-only)" },
  { value: "default", label: "CLI default" },
];

export function parsePermissionMode(value: string): PermissionMode {
  switch (value) {
    case "bypass":
    case "acceptEdits":
    case "plan":
    case "default":
    case "auto":
      return value;
    default:
      return "auto";
  }
}

export function readSteerPermissionMode(): PermissionMode {
  try {
    const raw = window.localStorage.getItem(steerPermissionStorageKey);
    return raw ? parsePermissionMode(raw) : "auto";
  } catch {
    return "auto";
  }
}

export function writeSteerPermissionMode(mode: PermissionMode): void {
  try {
    window.localStorage.setItem(steerPermissionStorageKey, mode);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

const emptyPrefs: SessionPreferences = {
  pinnedIds: [],
  mutedIds: [],
};

function sanitizeStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const unique: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item !== "" && !unique.includes(item)) {
      unique.push(item);
    }
  }
  return unique;
}

export function readSessionPrefs(): SessionPreferences {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return emptyPrefs;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return emptyPrefs;
    }
    const pinnedRaw = "pinnedIds" in parsed ? parsed.pinnedIds : [];
    const mutedRaw = "mutedIds" in parsed ? parsed.mutedIds : [];
    return {
      pinnedIds: sanitizeStringList(pinnedRaw),
      mutedIds: sanitizeStringList(mutedRaw),
    };
  } catch {
    return emptyPrefs;
  }
}

export function writeSessionPrefs(prefs: SessionPreferences): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export function togglePinnedSession(
  prefs: SessionPreferences,
  sessionId: string,
): SessionPreferences {
  const isPinned = prefs.pinnedIds.includes(sessionId);
  return {
    pinnedIds: isPinned
      ? prefs.pinnedIds.filter((id) => id !== sessionId)
      : [sessionId, ...prefs.pinnedIds],
    mutedIds: prefs.mutedIds.filter((id) => id !== sessionId),
  };
}

export function toggleMutedSession(
  prefs: SessionPreferences,
  sessionId: string,
): SessionPreferences {
  const isMuted = prefs.mutedIds.includes(sessionId);
  return {
    pinnedIds: prefs.pinnedIds.filter((id) => id !== sessionId),
    mutedIds: isMuted
      ? prefs.mutedIds.filter((id) => id !== sessionId)
      : [...prefs.mutedIds, sessionId],
  };
}
