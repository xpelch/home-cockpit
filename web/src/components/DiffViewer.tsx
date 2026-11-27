import type { ReactNode } from "react";

interface DiffViewerProps {
  readonly diff: string;
  readonly truncated?: boolean;
  readonly emptyMessage?: string;
}

function diffLineClass(line: string): string {
  if (
    line.startsWith("diff --git ") ||
    line.startsWith("index ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ")
  ) {
    return "diff-line diff-line-meta";
  }
  if (line.startsWith("@@ ")) {
    return "diff-line diff-line-hunk";
  }
  if (line.startsWith("+")) {
    return "diff-line diff-line-add";
  }
  if (line.startsWith("-")) {
    return "diff-line diff-line-del";
  }
  return "diff-line diff-line-ctx";
}

export function DiffViewer({
  diff,
  truncated = false,
  emptyMessage = "Working tree is clean — no uncommitted diff.",
}: DiffViewerProps): ReactNode {
  const normalized = diff.replace(/\r\n/g, "\n");
  if (normalized.trim() === "") {
    return <p className="ledger-row-note">{emptyMessage}</p>;
  }

  const rawLines = normalized.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  return (
    <div>
      <div className="diff-viewer">
        <pre className="diff-pre">
          <code>
            {rawLines.map((line, index) => (
              <span key={`dl-${index}`} className={diffLineClass(line)}>
                {line === "" ? " " : line}
                {"\n"}
              </span>
            ))}
          </code>
        </pre>
      </div>
      {truncated ? (
        <p className="notice-banner">Diff output truncated for browser responsiveness.</p>
      ) : null}
    </div>
  );
}
