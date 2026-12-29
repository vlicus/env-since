import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { appFinder, envKeys, examplesAbove, isExample, localEnv } from "./apps.ts";
import { commentFinder } from "./comments.ts";
import { BUILT_IN, detectEnv } from "./detect.ts";
import { changedFiles, filesWithWords, readBlobs, resolveBase, trackedPackages, type Base } from "./git.ts";

export type EnvChange = {
  name: string;
  file: string;
  line: number;
  /** The app's `.env.example` that lists it right now, or one in a folder above it. */
  example: string | undefined;
  /** For removed variables: where the app's code still names it, perhaps to read it through a library. */
  mention?: Place;
};
export type AppDiff = {
  /** Folder of the closest package.json, or ".". */
  app: string;
  added: EnvChange[];
  removed: EnvChange[];
  /** The added variables the developer still has to set, and where. Undefined without a `.env` file. */
  missing?: { file: string; names: string[] };
};
export type EnvDiff = { base: Base; apps: AppDiff[] };

const CODE = ["js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "vue", "svelte", "astro"];
const EXAMPLES = ["example", "sample", "template"].flatMap((end) => [`*.env.${end}`, `*.env.*.${end}`]);
const FILES = [...CODE.map((ext) => `*.${ext}`), ...EXAMPLES];
// Git's patterns are looser than ours: they also match .env.d/notes.example.
const isOurs = (path: string) => isExample(path) || CODE.includes(posix.extname(path).slice(1));
const isPackage = (path: string) => posix.basename(path) === "package.json";

const isTest = (path: string) => /(?:^|\/)(?:tests?|__tests__|__mocks__|e2e)\/|\.(?:test|spec)\.\w+$/.test(path);

const BATCH = 500; // files in memory at once

type Place = { file: string; line: number };
type AppOf = (file: string) => string;

// Every app has its own configuration, so a variable is identified by app and name.
const keyFor = (app: string, name: string) => `${app}\0${name}`;
const split = (key: string) => key.split("\0") as [app: string, name: string];

/** Where each app's variables show up first, in code and in `.env.example` files. */
class Uses {
  code = new Map<string, Place>();
  example = new Map<string, Place>();
  appOf: AppOf;

  constructor(appOf: AppOf) {
    this.appOf = appOf;
  }
  add(file: string, source: string) {
    const [places, uses] = isExample(file)
      ? [this.example, envKeys(source).filter((key) => !BUILT_IN.process.has(key.name))]
      : [this.code, detectEnv(source)];
    for (const { name, line } of uses) {
      const key = keyFor(this.appOf(file), name);
      if (!places.has(key)) places.set(key, { file, line });
    }
  }
  has = (key: string) => this.code.has(key) || this.example.has(key);
  keys = () => new Set([...this.code.keys(), ...this.example.keys()]);
}

/** Compares the variables each app under `cwd` uses now with the ones it used at `target`. */
export function envSince(target: string, cwd: string): EnvDiff {
  const base = resolveBase(cwd, target);
  const everything = changedFiles(cwd, base.commit, [...FILES, "*package.json"]);
  const changed = everything.filter((file) => isOurs(file.path));
  const offDisk = new Set(changed.filter((file) => file.newBlob && !existsSync(join(cwd, file.path))));
  // Includes the package.json files deleted since, so a deleted app still gets its own group.
  const packages = [...everything.map((file) => file.path).filter(isPackage), ...(offDisk.size > 0 ? trackedPackages(cwd) : [])];
  const appOf = appFinder(cwd, packages.filter(isPackage).map((path) => posix.dirname(path)));

  // Only changed files can add or remove a variable, so the rest of the repository is not read.
  const before = new Uses(appOf);
  const now = new Uses(appOf);
  for (let i = 0; i < changed.length; i += BATCH) {
    const files = changed.slice(i, i + BATCH);
    const old = files.filter((file) => file.oldBlob);
    readBlobs(cwd, old.map((file) => file.oldBlob!)).forEach((source, n) => before.add(old[n]!.path, source));
    const sparse = files.filter((file) => offDisk.has(file));
    readBlobs(cwd, sparse.map((file) => file.newBlob!)).forEach((source, n) => now.add(sparse[n]!.path, source));
    for (const file of files) if (!offDisk.has(file)) now.add(file.path, readIfExists(join(cwd, file.path)));
  }

  // A variable may also be used in a file that did not change: then it is neither new nor gone.
  const candidates = [...before.keys().symmetricDifference(now.keys()), ...before.code.keys().filter((key) => !now.code.has(key))].map(split);
  const unchanged = new Uses(appOf);
  let hits: string[] = [];
  if (candidates.length > 0) {
    const changedPaths = new Set(changed.map((file) => file.path));
    const apps = new Set(candidates.map(([app]) => app));
    hits = filesWithWords(cwd, [...new Set(candidates.map(([, name]) => name))], FILES).filter(isOurs);
    for (const path of hits) {
      if (changedPaths.has(path)) continue;
      if (isExample(path) || apps.has(appOf(path))) unchanged.add(path, readIfExists(join(cwd, path)));
    }
  }

  const above = examplesAbove(cwd);
  const exampleOf = (key: string): string | undefined => {
    const place = now.example.get(key) ?? unchanged.example.get(key);
    if (place) return place.file;
    const [app, name] = split(key);
    return app === "." ? above.get(name) : exampleOf(keyFor(posix.dirname(app), name));
  };

  const added = [...now.keys()].filter((key) => !before.has(key) && !unchanged.has(key));
  // Still listed in .env.example but no longer read counts as gone: that is the leftover worth cleaning.
  const removed = [...before.keys()].filter(
    (key) =>
      !now.code.has(key) && !unchanged.code.has(key) && (before.code.has(key) || !(now.example.has(key) || unchanged.example.has(key))),
  );

  const mentions = new Map<string, Place>();
  const removedNames = Map.groupBy(removed.map(split), ([app]) => app);
  const testsLast = hits.toSorted((a, b) => Number(isTest(a)) - Number(isTest(b)));
  for (const file of testsLast) {
    const names = isExample(file) ? undefined : removedNames.get(appOf(file));
    if (!names) continue;
    const source = readIfExists(join(cwd, file));
    for (const [app, name] of names) {
      const line = mentions.has(keyFor(app, name)) ? 0 : lineOfWord(source, name);
      if (line > 0) mentions.set(keyFor(app, name), { file, line });
    }
  }

  const apps = new Map<string, AppDiff>();
  const collect = (kind: "added" | "removed", keys: string[], uses: Uses) => {
    const inCode = keys.filter((key) => uses.code.has(key)).map(split);
    for (const key of keys.sort()) {
      const [app, name] = split(key);
      // A shared .env.example above the app that uses the variable: report it once, in that app.
      const inside = (other: string) => other !== app && (app === "." || other.startsWith(`${app}/`));
      if (!uses.code.has(key) && inCode.some(([other, same]) => same === name && inside(other))) continue;

      const diff = apps.get(app) ?? { app, added: [], removed: [] };
      apps.set(app, diff);
      diff[kind].push({ name, ...(uses.code.get(key) ?? uses.example.get(key))!, example: exampleOf(key), ...(kind === "removed" && mentions.has(key) && { mention: mentions.get(key)! }) });
    }
  };
  collect("added", added, now);
  collect("removed", removed, before);

  for (const diff of apps.values()) {
    const local = localEnv(cwd, diff.app);
    if (local) diff.missing = { file: local.file, names: diff.added.map((v) => v.name).filter((name) => !local.names.has(name)) };
  }
  return { base, apps: [...apps.values()].sort((a, b) => (a.app < b.app ? -1 : 1)) };
}

/** The first line with the word outside comments, or 0. */
function lineOfWord(source: string, word: string): number {
  const escaped = word.replace(/[^\w ]/g, "\\$&");
  const inComment = commentFinder(source);
  for (const { index } of source.matchAll(new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, "g"))) {
    if (!inComment(index)) return source.slice(0, index).split("\n").length;
  }
  return 0;
}

function readIfExists(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    // Deleted files, and links to folders that happen to be called like code.
    if (["ENOENT", "ENOTDIR", "EISDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return "";
    throw error;
  }
}
