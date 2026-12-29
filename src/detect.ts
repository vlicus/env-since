import { commentFinder } from "./comments.ts";

export type EnvUse = { name: string; line: number };

// Set by Node tooling or Vite itself, so nobody has to configure them.
export const BUILT_IN = {
  process: new Set(["NODE_ENV"]),
  import: new Set(["MODE", "BASE_URL", "PROD", "DEV", "SSR"]),
};

const ENV_OBJECT = /(?<![\w$])(process|import\s*\.\s*meta)\s*\??\.\s*env(?![\w$])/g;
const PROPERTY = /\s*(?:\??\.([A-Za-z_]\w*)(?![\w$])|(?:\?\.\s*)?\[\s*(['"`])([^'"`$\\\]]+)\2\s*\])/y;
const ASSIGNMENT = /\s*=(?![=>])/y;
const DESTRUCTURED = /\}\s*(?::[^=;{}]+)?=\s*\(?\s*(?:[\w$]+\s*\.\s*)?$/;
// TypeScript's "process.env!", "(process.env as any)" and "(<any>process.env)", but not "f(process.env as any)".
const NON_NULL = /!/y;
const OPEN_PAREN = /(?:^|[^\w$)\]])\(\s*(?:<[\w$.<>,|[\]"'{}?:;\s]+>\s*)?(?:[\w$]+\s*\.\s*)?$/;
const CAST = /(?:\s+as\s+[\w$.<>,|[\]"'{}?:;\s]{1,200}?)?\s*\)/y;

const STRING_OR_COMMENT = /(['"`])(?:\\[^]|(?!\1)[^\\])*\1|\/\/.*|\/\*[^]*?\*\//g;

// shortcut: longest `const { ... } = process.env` we read, raise it if a real one is longer
const MAX_DESTRUCTURING = 10_000;

/**
 * Finds the environment variables a source file reads, with the line of the first use.
 * shortcut: plain text matching, so it does not follow `const env = process.env`. Use a parser if that is needed.
 */
export function detectEnv(source: string): EnvUse[] {
  if (source.search(ENV_OBJECT) === -1) return [];
  const inComment = commentFinder(source);
  const found = new Map<string, number>();
  let line = 1;
  let newline = source.indexOf("\n");

  for (const match of source.matchAll(ENV_OBJECT)) {
    const end = match.index + match[0].length;
    while (newline !== -1 && newline < match.index) {
      line++;
      newline = source.indexOf("\n", newline + 1);
    }

    const builtIn = match[1] === "process" ? BUILT_IN.process : BUILT_IN.import;
    for (const name of namesAt(source, match.index, end)) {
      if (!builtIn.has(name) && !found.has(name) && !inComment(match.index)) found.set(name, line);
    }
  }
  return Array.from(found, ([name, line]) => ({ name, line }));
}

function namesAt(source: string, start: number, end: number): string[] {
  const wrapper = OPEN_PAREN.test(source.slice(Math.max(0, start - 200), start)) ? CAST : NON_NULL;
  wrapper.lastIndex = end;
  PROPERTY.lastIndex = wrapper.test(source) ? wrapper.lastIndex : end;
  const property = PROPERTY.exec(source);
  if (!property) return destructuredNames(source, start);

  ASSIGNMENT.lastIndex = PROPERTY.lastIndex;
  if (ASSIGNMENT.test(source)) return []; // `process.env.X = 1` sets it, does not need it
  const name = (property[1] ?? property[3])!;
  return name in Object.prototype ? [] : [name]; // process.env.hasOwnProperty("X")
}

/** Reads the names in `{ A, B: b, C = "x" } = process.env`, given where `process.env` starts. */
function destructuredNames(source: string, start: number): string[] {
  const tail = DESTRUCTURED.exec(source.slice(Math.max(0, start - 200), start));
  if (!tail) return [];

  const close = start - tail[0].length;
  const limit = Math.max(0, close - MAX_DESTRUCTURING);
  let open = close;
  for (let depth = 1; depth > 0; ) {
    if (--open < limit) return [];
    if (source[open] === "}") depth++;
    else if (source[open] === "{") depth--;
  }

  // Strings and comments together, so "http://x" is not a comment. Only strings that can be a key matter.
  const body = source
    .slice(open + 1, close)
    .replace(STRING_OR_COMMENT, (text, quote) => (!quote ? " " : /^.[\w$]+.$/.test(text) ? text : '""'));

  const names: string[] = [];
  let depth = 0;
  let part = "";
  for (const char of body + ",") {
    if (char === "," && depth === 0) {
      const name = /^\s*(['"]?)([A-Za-z_$][\w$]*)\1\s*(?:[:=]|$)/.exec(part)?.[2];
      if (name) names.push(name);
      part = "";
      continue;
    }
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) depth--;
    part += char;
  }
  return names;
}
