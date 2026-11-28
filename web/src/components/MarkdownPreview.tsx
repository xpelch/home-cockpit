import { isValidElement, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { highlightLine, normalizeLanguage } from "../domain/syntaxHighlight";

interface MarkdownPreviewProps {
  readonly content: string;
  readonly stripLeadingHeading?: string;
}

function normalizeHeadingText(text: string): string {
  return text
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function stripDuplicateLeadingHeading(content: string, title?: string): string {
  const normalizedTitle = title ? normalizeHeadingText(title) : "";
  if (!normalizedTitle) {
    return content;
  }

  const lines = content.split(/\r?\n/);
  const firstNonEmptyIdx = lines.findIndex((line) => line.trim() !== "");
  if (firstNonEmptyIdx < 0) {
    return content;
  }

  const firstLine = lines[firstNonEmptyIdx] ?? "";
  const match = /^#\s+(.+?)\s*#*$/.exec(firstLine.trim());
  if (!match) {
    return content;
  }

  const headingText = normalizeHeadingText(match[1] ?? "");
  if (headingText !== normalizedTitle) {
    return content;
  }

  let nextIdx = firstNonEmptyIdx + 1;
  while (nextIdx < lines.length && (lines[nextIdx] ?? "").trim() === "") {
    nextIdx++;
  }
  return [...lines.slice(0, firstNonEmptyIdx), ...lines.slice(nextIdx)].join("\n");
}

const gfmPlugins = [remarkGfm];

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function safeMarkdownUrl(url: string): string {
  const trimmed = url.trim();
  if (
    /^https?:\/\//i.test(trimmed) ||
    /^mailto:/i.test(trimmed) ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  return "";
}

function renderEmphasis(text: string, keyPrefix: string): ReactNode[] {
  const segments = text.split(/(~~[^~]+~~|\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return segments.map((part, index) => {
    if (part.startsWith("~~") && part.endsWith("~~") && part.length >= 4) {
      return <del key={`${keyPrefix}-del-${index}`}>{part.slice(2, -2)}</del>;
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return <strong key={`${keyPrefix}-bold-${index}`}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 3) {
      return <em key={`${keyPrefix}-italic-${index}`}>{part.slice(1, -1)}</em>;
    }
    return part;
  });
}

function sanitizeTruncatedSnippet(raw: string): string {
  let cleaned = raw;
  const boldCount = (cleaned.match(/\*\*/g) ?? []).length;
  if (boldCount % 2 === 1) {
    cleaned = cleaned.replace(/\*\*([^*]*)$/, "$1");
  }
  const strikeCount = (cleaned.match(/~~/g) ?? []).length;
  if (strikeCount % 2 === 1) {
    cleaned = cleaned.replace(/~~([^~]*)$/, "$1");
  }
  const tickCount = (cleaned.match(/`/g) ?? []).length;
  if (tickCount % 2 === 1) {
    cleaned = cleaned.replace(/`([^`]*)$/, "$1");
  }
  return cleaned;
}

function renderInlineSpans(line: string, keyPrefix: string): ReactNode[] {
  const tokenRegex = /(`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const parts = line.split(tokenRegex);

  return parts.map((segment, index) => {
    if (segment.startsWith("`") && segment.endsWith("`") && segment.length >= 2) {
      return (
        <code key={`${keyPrefix}-code-${index}`} className="code-chip">
          {segment.slice(1, -1)}
        </code>
      );
    }

    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(segment);
    if (linkMatch) {
      const label = linkMatch[1] ?? "";
      const href = linkMatch[2] ?? "";
      if (isSafeHttpUrl(href)) {
        return (
          <a
            key={`${keyPrefix}-link-${index}`}
            href={href}
            target="_blank"
            rel="noreferrer"
          >
            {label}
          </a>
        );
      }
      return label;
    }

    return renderEmphasis(segment, `${keyPrefix}-text-${index}`);
  });
}

const markdownComponents: Components = {
  table({ children }) {
    return (
      <div className="markdown-table-wrap">
        <table>{children}</table>
      </div>
    );
  },
  a({ href, children }) {
    if (!href) {
      return <span>{children}</span>;
    }
    if (href.startsWith("#")) {
      return <a href={href}>{children}</a>;
    }
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  pre({ children }) {
    if (
      isValidElement<{ className?: string; children?: ReactNode }>(children) &&
      typeof children.props.children === "string"
    ) {
      const language = normalizeLanguage(children.props.className);
      if (language !== "plain") {
        const lines = children.props.children.replace(/\n$/, "").split("\n");
        return (
          <pre className="code-preview">
            <code className={children.props.className}>
              {lines.map((line, lineIdx) => (
                <span key={`cb-${lineIdx}`}>
                  {highlightLine(line, language).map((token, tokIdx) =>
                    token.kind === "plain" ? (
                      token.text
                    ) : (
                      <span key={`cb-${lineIdx}-${tokIdx}`} className={`tok-${token.kind}`}>
                        {token.text}
                      </span>
                    ),
                  )}
                  {lineIdx < lines.length - 1 ? "\n" : ""}
                </span>
              ))}
            </code>
          </pre>
        );
      }
    }
    return <pre className="code-preview">{children}</pre>;
  },
  input({ type, checked }) {
    if (type !== "checkbox") {
      return null;
    }
    return (
      <input
        type="checkbox"
        checked={Boolean(checked)}
        readOnly
        disabled
        className="markdown-task-checkbox"
      />
    );
  },
  img({ src, alt }) {
    if (src && isSafeHttpUrl(src)) {
      return (
        <img
          src={src}
          alt={alt ?? ""}
          loading="lazy"
          className="markdown-image"
        />
      );
    }
    return <span>{alt ?? ""}</span>;
  },
};

export function InlineMarkdown({ text }: { readonly text: string }): ReactNode {
  return <>{renderInlineSpans(sanitizeTruncatedSnippet(text), "inline")}</>;
}

export function MarkdownPreview({ content, stripLeadingHeading }: MarkdownPreviewProps): ReactNode {
  const renderedContent = stripDuplicateLeadingHeading(content, stripLeadingHeading);
  return (
    <div className="markdown-preview">
      <ReactMarkdown
        remarkPlugins={gfmPlugins}
        urlTransform={safeMarkdownUrl}
        components={markdownComponents}
      >
        {renderedContent}
      </ReactMarkdown>
    </div>
  );
}
