import type { ReactNode } from "react";
import {
  detectLanguageFromPath,
  highlightLine,
  type HighlightLanguage,
} from "../domain/syntaxHighlight";

interface DiffViewerProps {
  readonly diff: string;
  readonly filePath?: string;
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

function extractDiffHeaderPath(line: string): string | null {
  const gitMatch = /^diff --git a\/.+ b\/(.+)$/.exec(line);
  if (gitMatch?.[1]) {
    return gitMatch[1];
  }
  if (line.startsWith("+++ b/")) {
    return line.slice("+++ b/".length).trim();
  }
  return null;
}

function renderHighlightedDiffLine(
  line: string,
  language: HighlightLanguage,
  keyPrefix: string,
): ReactNode {
  if (
    language === "plain" ||
    line.startsWith("diff --git ") ||
    line.startsWith("index ") ||
    line.startsWith("--- ") ||
    line.startsWith("+++ ") ||
    line.startsWith("@@ ")
  ) {
    return line === "" ? " " : line;
  }

  const marker = line.startsWith("+") || line.startsWith("-") || line.startsWith(" ") ? line[0] ?? "" : "";
  const codeBody = marker ? line.slice(1) : line;
  if (codeBody === "") {
    return marker || " ";
  }

  const tokens = highlightLine(codeBody, language);
  return (
    <>
      {marker}
      {tokens.map((token, tokenIdx) =>
        token.kind === "plain" ? (
          token.text
        ) : (
          <span key={`${keyPrefix}-t-${tokenIdx}`} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}

export function DiffViewer({
  diff,
  filePath,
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

  let activeLanguage: HighlightLanguage = filePath ? detectLanguageFromPath(filePath) : "plain";
  const renderedLines = rawLines.map((line, index) => {
    const headerPath = extractDiffHeaderPath(line);
    if (headerPath) {
      activeLanguage = detectLanguageFromPath(headerPath);
    }
    return (
      <span key={`dl-${index}`} className={diffLineClass(line)}>
        {renderHighlightedDiffLine(line, activeLanguage, `dl-${index}`)}
        {"\n"}
      </span>
    );
  });

  return (
    <div>
      <div className="diff-viewer">
        <pre className="diff-pre">
          <code>{renderedLines}</code>
        </pre>
      </div>
      {truncated ? (
        <p className="notice-banner">Diff output truncated for browser responsiveness.</p>
      ) : null}
    </div>
  );
}
