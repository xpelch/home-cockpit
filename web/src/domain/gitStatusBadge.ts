import type { StampTone } from "./types";

export interface GitStatusBadgeInfo {
  readonly letter: string;
  readonly tone: StampTone;
  readonly label: string;
}

export function gitStatusBadge(kind: string): GitStatusBadgeInfo {
  switch (kind.trim().toLowerCase()) {
    case "modified":
      return { letter: "M", tone: "new", label: "Modified" };
    case "added":
      return { letter: "A", tone: "ok", label: "Added" };
    case "deleted":
      return { letter: "D", tone: "hold", label: "Deleted" };
    case "renamed":
      return { letter: "R", tone: "other", label: "Renamed" };
    case "untracked":
      return { letter: "?", tone: "ok", label: "Untracked" };
    default:
      return { letter: "•", tone: "other", label: kind || "Changed" };
  }
}

export function splitFilePath(fullPath: string): {
  readonly basename: string;
  readonly directory: string;
} {
  const clean = fullPath.replace(/\/+$/, "");
  const trailingSlash = fullPath.endsWith("/") ? "/" : "";
  const slashIdx = clean.lastIndexOf("/");
  if (slashIdx < 0) {
    return { basename: fullPath, directory: "" };
  }
  return {
    basename: clean.slice(slashIdx + 1) + trailingSlash,
    directory: clean.slice(0, slashIdx),
  };
}
