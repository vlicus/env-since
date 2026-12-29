import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { parseEnv } from "node:util";

/** Returns a function that maps a file to its app: the closest folder with a package.json, or ".". */
export function appFinder(cwd: string, knownApps: Iterable<string>) {
  const cache = new Map([[".", "."], ...Array.from(knownApps, (app) => [app, app] as const)]);
  const appOfFolder = (folder: string): string => {
    let app = cache.get(folder);
    if (app === undefined) {
      app = existsSync(join(cwd, folder, "package.json")) ? folder : appOfFolder(posix.dirname(folder));
      cache.set(folder, app);
    }
    return app;
  };
  return (file: string) => appOfFolder(posix.dirname(file));
}

const keyOf = (text: string) => text.replace(/^\s*(export\s+)?/, "").split("=")[0]!.trim();

/** The variable names in a `.env` style file, with their lines. */
export function envKeys(source: string) {
  const lines = source.split("\n").map(keyOf);
  // parseEnv leaves "export " in the name when the line follows a comment.
  return Object.keys(parseEnv(source)).map(keyOf).map((name) => ({ name, line: lines.indexOf(name) + 1 }));
}

const fromCwd = (cwd: string, file: string) => relative(cwd, file).replaceAll("\\", "/");

/** A folder and the ones above it, up to the repository root. */
function* upFrom(folder: string) {
  for (; ; folder = dirname(folder)) {
    yield folder;
    if (existsSync(join(folder, ".git")) || folder === dirname(folder)) return;
  }
}

/** `.env.example` and variations like `.env.local.example`. */
export const isExample = (path: string) => /\.env(\.[\w-]+)?\.(example|sample|template)$/.test(path);

/** The variables that the `.env.example` files above a folder list, with the closest file. */
export function examplesAbove(cwd: string): Map<string, string> {
  const files = [...upFrom(cwd)].slice(1).flatMap((folder) => readdirSync(folder).filter(isExample).map((name) => join(folder, name)));
  const listed = new Map<string, string>();
  for (const file of files) {
    for (const { name } of envKeys(readFileSync(file, "utf8"))) if (!listed.has(name)) listed.set(name, fromCwd(cwd, file));
  }
  return listed;
}

const LOCAL_ENV = [".env", ".env.local", ".env.development", ".env.development.local"];

/** What the developer has set for an app, from the closest folder with `.env` files up to the repository root. */
export function localEnv(cwd: string, app: string): { file: string; names: Set<string> } | undefined {
  for (const folder of upFrom(join(cwd, app))) {
    const files = LOCAL_ENV.map((name) => join(folder, name)).filter((file) => existsSync(file));
    if (files.length > 0) {
      const names = files.flatMap((file) => envKeys(readFileSync(file, "utf8")).map((key) => key.name));
      return { file: fromCwd(cwd, files[0]!), names: new Set(names) };
    }
  }
  return undefined;
}
