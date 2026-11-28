import { useEffect, useState, type ReactNode } from "react";
import {
  detectLanguageFromPath,
  highlightLine,
  type HighlightLanguage,
} from "../domain/syntaxHighlight";

export interface DiffLineReference {
  readonly file: string;
  readonly line: number;
  readonly content: string;
}

interface DiffViewerProps {
  readonly diff: string;
  readonly filePath?: string;
  readonly truncated?: boolean;
  readonly emptyMessage?: string;
  readonly allowSplitToggle?: boolean;
  readonly onCommentLine?: (ref: DiffLineReference) => void;
}

type DiffLayoutMode = "unified" | "split";

const diffWrapStorageKey = "home-cockpit-diff-wrap";

function readInitialDiffWrap(): boolean {
  try {
    return window.localStorage.getItem(diffWrapStorageKey) === "1";
  } catch {
    return false;
  }
}

function writeDiffWrap(enabled: boolean): void {
  try {
    window.localStorage.setItem(diffWrapStorageKey, enabled ? "1" : "0");
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

interface ParsedDiffRow {
  readonly kind: "meta" | "hunk" | "add" | "del" | "ctx";
  readonly text: string;
  readonly file: string;
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly language: HighlightLanguage;
}

interface DiffFileSection {
  readonly id: string;
  readonly file: string;
  readonly additions: number;
  readonly deletions: number;
  readonly rows: readonly ParsedDiffRow[];
}

interface SplitDiffPair {
  readonly left: ParsedDiffRow | null;
  readonly right: ParsedDiffRow | null;
}

function diffLineClass(kind: ParsedDiffRow["kind"]): string {
  switch (kind) {
    case "meta":
      return "diff-line diff-line-meta";
    case "hunk":
      return "diff-line diff-line-hunk";
    case "add":
      return "diff-line diff-line-add";
    case "del":
      return "diff-line diff-line-del";
    default:
      return "diff-line diff-line-ctx";
  }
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

function parseHunkStarts(line: string): { readonly oldStart: number; readonly newStart: number } | null {
  const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return {
    oldStart: Number(match[1]),
    newStart: Number(match[2]),
  };
}

function parseUnifiedDiff(rawLines: readonly string[], initialFilePath?: string): readonly ParsedDiffRow[] {
  let activeFile = initialFilePath ?? "";
  let activeLanguage: HighlightLanguage = initialFilePath
    ? detectLanguageFromPath(initialFilePath)
    : "plain";
  let oldLineCursor = 0;
  let newLineCursor = 0;
  const rows: ParsedDiffRow[] = [];

  for (const line of rawLines) {
    const headerPath = extractDiffHeaderPath(line);
    if (headerPath) {
      activeFile = headerPath;
      activeLanguage = detectLanguageFromPath(headerPath);
    }

    if (
      line.startsWith("diff --git ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      rows.push({
        kind: "meta",
        text: line,
        file: activeFile,
        oldLine: null,
        newLine: null,
        language: activeLanguage,
      });
      continue;
    }

    if (line.startsWith("@@ ")) {
      const starts = parseHunkStarts(line);
      if (starts) {
        oldLineCursor = starts.oldStart;
        newLineCursor = starts.newStart;
      }
      rows.push({
        kind: "hunk",
        text: line,
        file: activeFile,
        oldLine: null,
        newLine: null,
        language: activeLanguage,
      });
      continue;
    }

    if (line.startsWith("+")) {
      const currentNew = newLineCursor > 0 ? newLineCursor : null;
      if (newLineCursor > 0) {
        newLineCursor += 1;
      }
      rows.push({
        kind: "add",
        text: line,
        file: activeFile,
        oldLine: null,
        newLine: currentNew,
        language: activeLanguage,
      });
      continue;
    }

    if (line.startsWith("-")) {
      const currentOld = oldLineCursor > 0 ? oldLineCursor : null;
      if (oldLineCursor > 0) {
        oldLineCursor += 1;
      }
      rows.push({
        kind: "del",
        text: line,
        file: activeFile,
        oldLine: currentOld,
        newLine: null,
        language: activeLanguage,
      });
      continue;
    }

    const currentOld = oldLineCursor > 0 ? oldLineCursor : null;
    const currentNew = newLineCursor > 0 ? newLineCursor : null;
    if (oldLineCursor > 0) {
      oldLineCursor += 1;
    }
    if (newLineCursor > 0) {
      newLineCursor += 1;
    }
    rows.push({
      kind: "ctx",
      text: line,
      file: activeFile,
      oldLine: currentOld,
      newLine: currentNew,
      language: activeLanguage,
    });
  }

  return rows;
}

function groupRowsByFile(rows: readonly ParsedDiffRow[]): readonly DiffFileSection[] {
  const buckets: {
    id: string;
    file: string;
    additions: number;
    deletions: number;
    rows: ParsedDiffRow[];
  }[] = [];

  for (const row of rows) {
    const startsNewSection =
      buckets.length === 0 || (row.kind === "meta" && row.text.startsWith("diff --git "));
    if (startsNewSection) {
      const sectionIndex = buckets.length;
      const sectionPath = row.file || `section-${sectionIndex}`;
      buckets.push({
        id: `${sectionIndex}:${sectionPath}`,
        file: row.file,
        additions: 0,
        deletions: 0,
        rows: [],
      });
    }

    const activeBucket = buckets[buckets.length - 1];
    if (!activeBucket) {
      continue;
    }
    if (!activeBucket.file && row.file) {
      activeBucket.file = row.file;
    }
    if (row.kind === "add") {
      activeBucket.additions += 1;
    } else if (row.kind === "del") {
      activeBucket.deletions += 1;
    }
    activeBucket.rows.push(row);
  }

  return buckets;
}

function buildSplitPairs(rows: readonly ParsedDiffRow[]): readonly SplitDiffPair[] {
  const pairs: SplitDiffPair[] = [];
  let pendingDels: ParsedDiffRow[] = [];
  let pendingAdds: ParsedDiffRow[] = [];

  const flushChanges = (): void => {
    const count = Math.max(pendingDels.length, pendingAdds.length);
    for (let i = 0; i < count; i++) {
      pairs.push({
        left: pendingDels[i] ?? null,
        right: pendingAdds[i] ?? null,
      });
    }
    pendingDels = [];
    pendingAdds = [];
  };

  for (const row of rows) {
    if (row.kind === "del") {
      pendingDels.push(row);
      continue;
    }
    if (row.kind === "add") {
      pendingAdds.push(row);
      continue;
    }
    flushChanges();
    pairs.push({ left: row, right: row });
  }
  flushChanges();

  return pairs;
}

function renderHighlightedDiffLine(row: ParsedDiffRow, keyPrefix: string): ReactNode {
  if (row.language === "plain" || row.kind === "meta" || row.kind === "hunk") {
    return row.text === "" ? " " : row.text;
  }

  const marker =
    row.text.startsWith("+") || row.text.startsWith("-") || row.text.startsWith(" ")
      ? row.text[0] ?? ""
      : "";
  const codeBody = marker ? row.text.slice(1) : row.text;
  if (codeBody === "") {
    return marker || " ";
  }

  const tokens = highlightLine(codeBody, row.language);
  return (
    <>
      {marker}
      {tokens.map((token, tokenIndex) =>
        token.kind === "plain" ? (
          token.text
        ) : (
          <span key={`${keyPrefix}-t-${tokenIndex}`} className={`tok-${token.kind}`}>
            {token.text}
          </span>
        ),
      )}
    </>
  );
}

function renderGutterControl(
  row: ParsedDiffRow,
  lineNumber: number | null,
  onCommentLine?: (ref: DiffLineReference) => void,
): ReactNode {
  if (lineNumber === null) {
    return <span className="diff-gutter" aria-hidden="true" />;
  }
  if (!onCommentLine || row.file === "" || row.kind === "meta" || row.kind === "hunk") {
    return (
      <span className="diff-gutter" aria-hidden="true">
        {lineNumber}
      </span>
    );
  }
  const lineTag =
    row.kind === "del" ? `removed ${row.file}:${lineNumber}` : `${row.file}:${lineNumber}`;
  return (
    <button
      type="button"
      className="diff-gutter diff-gutter-btn"
      title={`Steer agent on ${row.file}:${lineNumber}`}
      aria-label={`Comment on ${lineTag}`}
      onClick={() =>
        onCommentLine({
          file: row.file,
          line: lineNumber,
          content: row.text,
        })
      }
    >
      {lineNumber}
    </button>
  );
}

function renderDiffSectionBody(
  sectionRows: readonly ParsedDiffRow[],
  layoutMode: DiffLayoutMode,
  sectionKeyPrefix: string,
  onCommentLine?: (ref: DiffLineReference) => void,
): ReactNode {
  if (layoutMode === "split") {
    const splitPairs = buildSplitPairs(sectionRows);
    return (
      <div className="diff-split-table" role="table" aria-label="Side-by-side diff">
        {splitPairs.map((pair, pairIndex) => {
          const isSharedBanner =
            pair.left !== null &&
            pair.right !== null &&
            pair.left === pair.right &&
            (pair.left.kind === "meta" || pair.left.kind === "hunk");

          if (isSharedBanner && pair.left) {
            return (
              <div key={`${sectionKeyPrefix}-sp-${pairIndex}`} className="diff-split-banner" role="row">
                <span className={diffLineClass(pair.left.kind)}>
                  {renderHighlightedDiffLine(pair.left, `${sectionKeyPrefix}-sp-${pairIndex}`)}
                </span>
              </div>
            );
          }

          return (
            <div key={`${sectionKeyPrefix}-sp-${pairIndex}`} className="diff-split-row" role="row">
              <div className="diff-split-cell" role="cell">
                {pair.left ? (
                  <>
                    {renderGutterControl(pair.left, pair.left.oldLine, onCommentLine)}
                    <span className={diffLineClass(pair.left.kind)}>
                      {renderHighlightedDiffLine(
                        pair.left,
                        `${sectionKeyPrefix}-spl-${pairIndex}`,
                      )}
                    </span>
                  </>
                ) : (
                  <span className="diff-line diff-line-empty" />
                )}
              </div>
              <div className="diff-split-cell" role="cell">
                {pair.right ? (
                  <>
                    {renderGutterControl(pair.right, pair.right.newLine, onCommentLine)}
                    <span className={diffLineClass(pair.right.kind)}>
                      {renderHighlightedDiffLine(
                        pair.right,
                        `${sectionKeyPrefix}-spr-${pairIndex}`,
                      )}
                    </span>
                  </>
                ) : (
                  <span className="diff-line diff-line-empty" />
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <pre className="diff-pre">
      <code>
        {sectionRows.map((row, rowIndex) => (
          <span key={`${sectionKeyPrefix}-dl-${rowIndex}`} className="diff-row">
            {onCommentLine || row.newLine !== null || row.oldLine !== null
              ? renderGutterControl(row, row.newLine ?? row.oldLine, onCommentLine)
              : null}
            <span className={diffLineClass(row.kind)}>
              {renderHighlightedDiffLine(row, `${sectionKeyPrefix}-dl-${rowIndex}`)}
              {"\n"}
            </span>
          </span>
        ))}
      </code>
    </pre>
  );
}

export function DiffViewer({
  diff,
  filePath,
  truncated = false,
  emptyMessage = "Working tree is clean — no uncommitted diff.",
  allowSplitToggle = true,
  onCommentLine,
}: DiffViewerProps): ReactNode {
  const [layoutMode, setLayoutMode] = useState<DiffLayoutMode>("unified");
  const [wrapLines, setWrapLines] = useState<boolean>(readInitialDiffWrap);
  const [collapsedFiles, setCollapsedFiles] = useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => {
    setCollapsedFiles(new Set());
  }, [diff, filePath]);

  const normalized = diff.replace(/\r\n/g, "\n");
  if (normalized.trim() === "") {
    return <p className="ledger-row-note">{emptyMessage}</p>;
  }

  const rawLines = normalized.split("\n");
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }

  const rows = parseUnifiedDiff(rawLines, filePath);
  const sections = groupRowsByFile(rows);
  const isMultiFile = sections.length > 1;
  const allCollapsed =
    isMultiFile && sections.every((section) => collapsedFiles.has(section.id));

  const toggleWrapLines = (): void => {
    setWrapLines((current) => {
      const next = !current;
      writeDiffWrap(next);
      return next;
    });
  };

  const toggleFileCollapsed = (sectionId: string): void => {
    setCollapsedFiles((previous) => {
      const next = new Set(previous);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  };

  const toggleAllSections = (): void => {
    if (allCollapsed) {
      setCollapsedFiles(new Set());
      return;
    }
    setCollapsedFiles(new Set(sections.map((section) => section.id)));
  };

  return (
    <div>
      <div className="diff-toolbar">
        <span className="ledger-row-note" style={{ margin: 0, fontSize: "0.74rem" }}>
          {onCommentLine ? "Click a line number to reference it in an agent prompt" : "Diff view"}
        </span>
        <div className="diff-toolbar-actions">
          {isMultiFile ? (
            <button
              type="button"
              className="btn diff-toolbar-btn"
              onClick={toggleAllSections}
            >
              {allCollapsed ? `Expand all (${sections.length})` : `Collapse all (${sections.length})`}
            </button>
          ) : null}
          <button
            type="button"
            aria-pressed={wrapLines}
            className={
              wrapLines ? "btn btn-choice-active diff-toolbar-btn" : "btn diff-toolbar-btn"
            }
            onClick={toggleWrapLines}
          >
            Wrap
          </button>
          {allowSplitToggle ? (
            <select
              aria-label="Diff layout"
              className="input-control select-control-compact"
              value={layoutMode}
              onChange={(event) =>
                setLayoutMode(event.target.value === "split" ? "split" : "unified")
              }
            >
              <option value="unified">Unified</option>
              <option value="split">Split</option>
            </select>
          ) : null}
        </div>
      </div>

      <div className={wrapLines ? "diff-viewer diff-viewer-wrap" : "diff-viewer"}>
        {isMultiFile ? (
          sections.map((section) => {
            const isCollapsed = collapsedFiles.has(section.id);
            return (
              <div key={section.id} className="diff-file-section">
                <button
                  type="button"
                  className="diff-file-header"
                  aria-expanded={!isCollapsed}
                  onClick={() => toggleFileCollapsed(section.id)}
                >
                  <span className="diff-file-header-main">
                    <span className="diff-file-chevron" aria-hidden="true">
                      {isCollapsed ? "▸" : "▾"}
                    </span>
                    <span className="diff-file-header-path">
                      {section.file || "Diff section"}
                    </span>
                  </span>
                  <span className="commit-stat-counts">
                    {section.additions > 0 ? (
                      <span className="commit-stat-add">+{section.additions}</span>
                    ) : null}
                    {section.deletions > 0 ? (
                      <span className="commit-stat-del">-{section.deletions}</span>
                    ) : null}
                  </span>
                </button>
                {!isCollapsed ? (
                  <div className="diff-file-body">
                    {renderDiffSectionBody(section.rows, layoutMode, section.id, onCommentLine)}
                  </div>
                ) : null}
              </div>
            );
          })
        ) : (
          <div className="diff-file-body">
            {renderDiffSectionBody(rows, layoutMode, "single", onCommentLine)}
          </div>
        )}
      </div>
      {truncated ? (
        <p className="notice-banner">Diff output truncated for browser responsiveness.</p>
      ) : null}
    </div>
  );
}
