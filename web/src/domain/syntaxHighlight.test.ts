import { describe, expect, it } from "vitest";
import { detectLanguageFromPath, highlightLine, normalizeLanguage } from "./syntaxHighlight";

describe("syntaxHighlight", () => {
  it("detects languages from file extensions and fence aliases", () => {
    expect(detectLanguageFromPath("internal/server/server.go")).toBe("go");
    expect(detectLanguageFromPath("web/src/components/RadarView.tsx")).toBe("typescript");
    expect(detectLanguageFromPath("scripts/install.ps1")).toBe("shell");
    expect(normalizeLanguage("language-ts")).toBe("typescript");
    expect(normalizeLanguage("golang")).toBe("go");
    expect(normalizeLanguage("unknown")).toBe("plain");
  });

  it("tokenizes Go and TypeScript keywords, strings, functions, numbers, and comments", () => {
    const goTokens = highlightLine(`func run(count int) { return formatValue("ok", 42) // done`, "go");

    expect(goTokens).toContainEqual({ kind: "keyword", text: "func" });
    expect(goTokens).toContainEqual({ kind: "fn", text: "run" });
    expect(goTokens).toContainEqual({ kind: "type", text: "int" });
    expect(goTokens).toContainEqual({ kind: "keyword", text: "return" });
    expect(goTokens).toContainEqual({ kind: "fn", text: "formatValue" });
    expect(goTokens).toContainEqual({ kind: "string", text: `"ok"` });
    expect(goTokens).toContainEqual({ kind: "number", text: "42" });
    expect(goTokens).toContainEqual({ kind: "comment", text: "// done" });

    const tsTokens = highlightLine(`const value = 42;`, "typescript");
    expect(tsTokens).toContainEqual({ kind: "keyword", text: "const" });
    expect(tsTokens).toContainEqual({ kind: "number", text: "42" });
  });
});
