export type HighlightLanguage =
  | "go"
  | "typescript"
  | "python"
  | "c"
  | "json"
  | "shell"
  | "yaml"
  | "css"
  | "sql"
  | "plain";

export type HighlightTokenKind =
  | "plain"
  | "comment"
  | "string"
  | "keyword"
  | "type"
  | "number"
  | "fn";

export interface HighlightToken {
  readonly kind: HighlightTokenKind;
  readonly text: string;
}

const extensionLanguageMap: Readonly<Record<string, HighlightLanguage>> = {
  go: "go",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "typescript",
  jsx: "typescript",
  mjs: "typescript",
  cjs: "typescript",
  py: "python",
  c: "c",
  h: "c",
  cpp: "c",
  hpp: "c",
  cc: "c",
  cs: "c",
  rs: "c",
  java: "c",
  json: "json",
  jsonc: "json",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  ps1: "shell",
  psm1: "shell",
  yml: "yaml",
  yaml: "yaml",
  toml: "yaml",
  css: "css",
  scss: "css",
  sql: "sql",
};

const aliasLanguageMap: Readonly<Record<string, HighlightLanguage>> = {
  ...extensionLanguageMap,
  golang: "go",
  typescript: "typescript",
  javascript: "typescript",
  python: "python",
  csharp: "c",
  cpp: "c",
  rust: "c",
  shell: "shell",
  powershell: "shell",
  pwsh: "shell",
  yaml: "yaml",
};

const languageKeywords: Readonly<Record<HighlightLanguage, ReadonlySet<string>>> = {
  go: new Set([
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "for", "func", "go", "goto", "if", "import", "interface",
    "map", "package", "range", "return", "select", "struct", "switch", "type", "var",
  ]),
  typescript: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
    "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally",
    "for", "from", "function", "if", "implements", "import", "in", "instanceof",
    "interface", "let", "new", "null", "of", "private", "protected", "public",
    "readonly", "return", "satisfies", "static", "switch", "this", "throw", "true",
    "try", "type", "typeof", "undefined", "var", "void", "while", "yield",
  ]),
  python: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
    "raise", "return", "True", "try", "while", "with", "yield",
  ]),
  c: new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
    "define", "do", "else", "enum", "export", "false", "finally", "fn", "for", "if",
    "impl", "import", "include", "interface", "internal", "let", "match", "mut",
    "namespace", "new", "null", "nullptr", "override", "private", "protected", "pub",
    "public", "readonly", "record", "return", "sealed", "static", "struct", "switch",
    "this", "throw", "true", "try", "typedef", "using", "var", "virtual", "void", "while",
  ]),
  json: new Set(["true", "false", "null"]),
  shell: new Set([
    "break", "case", "continue", "do", "done", "elif", "else", "esac", "exit",
    "export", "fi", "for", "function", "if", "in", "local", "param", "return",
    "set", "switch", "then", "try", "catch", "finally", "while",
  ]),
  yaml: new Set(["true", "false", "null", "yes", "no"]),
  css: new Set(["important", "from", "to", "media", "supports", "keyframes"]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "ON", "GROUP", "BY",
    "ORDER", "ASC", "DESC", "LIMIT", "INSERT", "INTO", "VALUES", "UPDATE", "SET",
    "DELETE", "CREATE", "TABLE", "ALTER", "DROP", "AS", "AND", "OR", "NOT", "NULL",
    "select", "from", "where", "join", "left", "right", "inner", "on", "group", "by",
    "order", "asc", "desc", "limit", "insert", "into", "values", "update", "set",
    "delete", "create", "table", "alter", "drop", "as", "and", "or", "not", "null",
  ]),
  plain: new Set(),
};

const languageTypes: Readonly<Record<HighlightLanguage, ReadonlySet<string>>> = {
  go: new Set([
    "any", "bool", "byte", "comparable", "error", "false", "float32", "float64",
    "int", "int8", "int16", "int32", "int64", "nil", "rune", "string", "true",
    "uint", "uint8", "uint16", "uint32", "uint64", "uintptr",
  ]),
  typescript: new Set([
    "Array", "boolean", "Map", "never", "number", "object", "Promise",
    "Readonly", "ReadonlyArray", "Record", "Set", "string", "unknown",
  ]),
  python: new Set(["bool", "bytes", "dict", "float", "int", "list", "set", "str", "tuple"]),
  c: new Set([
    "bool", "char", "double", "float", "int", "int8_t", "int16_t", "int32_t",
    "int64_t", "long", "size_t", "string", "u8", "u16", "u32", "u64",
    "uint8_t", "uint16_t", "uint32_t", "uint64_t", "usize", "vec",
  ]),
  json: new Set(),
  shell: new Set(["echo", "printf", "grep", "git", "go", "npm", "npx"]),
  yaml: new Set(),
  css: new Set(),
  sql: new Set(["INT", "INTEGER", "TEXT", "VARCHAR", "BOOLEAN", "TIMESTAMP", "UUID"]),
  plain: new Set(),
};

export function detectLanguageFromPath(filePath: string): HighlightLanguage {
  const cleaned = filePath.trim().split(/[?#]/)[0] ?? "";
  const dotIndex = cleaned.lastIndexOf(".");
  if (dotIndex < 0 || dotIndex === cleaned.length - 1) {
    return "plain";
  }
  const ext = cleaned.slice(dotIndex + 1).toLowerCase();
  return extensionLanguageMap[ext] ?? "plain";
}

export function normalizeLanguage(rawLang: string | undefined): HighlightLanguage {
  if (!rawLang) {
    return "plain";
  }
  const cleaned = rawLang.replace(/^language-/, "").trim().toLowerCase();
  return aliasLanguageMap[cleaned] ?? "plain";
}

function isWordStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isWordChar(ch: string): boolean {
  return isWordStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function pushToken(tokens: HighlightToken[], kind: HighlightTokenKind, text: string): void {
  if (text === "") {
    return;
  }
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    tokens[tokens.length - 1] = { kind, text: prev.text + text };
    return;
  }
  tokens.push({ kind, text });
}

export function highlightLine(line: string, language: HighlightLanguage): readonly HighlightToken[] {
  if (language === "plain" || line === "") {
    return [{ kind: "plain", text: line }];
  }

  const tokens: HighlightToken[] = [];
  const keywords = languageKeywords[language];
  const types = languageTypes[language];
  const usesHashComment = language === "python" || language === "shell" || language === "yaml";
  const usesDashComment = language === "sql";
  let cursor = 0;

  while (cursor < line.length) {
    const ch = line[cursor] ?? "";
    const next = line[cursor + 1] ?? "";

    // Line comments
    if (
      (ch === "/" && next === "/" && language !== "python" && language !== "yaml") ||
      (usesHashComment && ch === "#") ||
      (usesDashComment && ch === "-" && next === "-")
    ) {
      pushToken(tokens, "comment", line.slice(cursor));
      break;
    }

    // Block comment inline (/* ... */)
    if (ch === "/" && next === "*") {
      const endIndex = line.indexOf("*/", cursor + 2);
      if (endIndex >= 0) {
        pushToken(tokens, "comment", line.slice(cursor, endIndex + 2));
        cursor = endIndex + 2;
      } else {
        pushToken(tokens, "comment", line.slice(cursor));
        break;
      }
      continue;
    }

    // Quoted strings (single, double, backtick)
    if (ch === `"` || ch === "'" || ch === "`") {
      let end = cursor + 1;
      while (end < line.length) {
        const currChar = line[end] ?? "";
        if (currChar === "\\" && ch !== "`") {
          end += 2;
          continue;
        }
        if (currChar === ch) {
          end++;
          break;
        }
        end++;
      }
      pushToken(tokens, "string", line.slice(cursor, end));
      cursor = end;
      continue;
    }

    // Numbers
    if (isDigit(ch)) {
      let end = cursor + 1;
      while (end < line.length) {
        const numChar = line[end] ?? "";
        if (
          isDigit(numChar) ||
          numChar === "." ||
          numChar === "_" ||
          numChar === "x" ||
          numChar === "X" ||
          (numChar >= "a" && numChar <= "f") ||
          (numChar >= "A" && numChar <= "F")
        ) {
          end++;
        } else {
          break;
        }
      }
      pushToken(tokens, "number", line.slice(cursor, end));
      cursor = end;
      continue;
    }

    // Identifiers, keywords, types, and function calls
    if (isWordStart(ch)) {
      let end = cursor + 1;
      while (end < line.length && isWordChar(line[end] ?? "")) {
        end++;
      }
      const word = line.slice(cursor, end);
      if (keywords.has(word)) {
        pushToken(tokens, "keyword", word);
      } else if (types.has(word)) {
        pushToken(tokens, "type", word);
      } else if (line[end] === "(") {
        pushToken(tokens, "fn", word);
      } else {
        pushToken(tokens, "plain", word);
      }
      cursor = end;
      continue;
    }

    pushToken(tokens, "plain", ch);
    cursor++;
  }

  return tokens;
}
