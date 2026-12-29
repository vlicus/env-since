import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { envSince } from "../src/compare.ts";

export const root = mkdtempSync(join(tmpdir(), "env-since-"));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

// Ignore the developer's own git settings.
writeFileSync(join(root, "gitconfig"), "[user]\nname=t\nemail=t@example.com\n[init]\ndefaultBranch=main\n");
process.env.GIT_CONFIG_GLOBAL = join(root, "gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";

type Files = Record<string, string | null>;
let count = 0;

export function repo(files: Files, cwd = join(root, `repo ${++count}`)) {
  mkdirSync(cwd, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
  const write = (files: Files) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) rmSync(join(cwd, path));
      else {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), text);
      }
    }
  };
  const commit = (files: Files) => {
    write(files);
    git("add", "-A");
    git("commit", "-qm", "change");
  };
  if (Object.keys(files).length > 0) {
    git("init", "-q");
    commit(files);
  }
  const since = (target: string, folder = ".") => {
    const { added, removed } = only(target, join(cwd, folder));
    return { added: added.map((v) => v.name), removed: removed.map((v) => v.name) };
  };
  return { cwd, git, write, commit, since };
}

/** The changes in a repository without a package.json, where everything is one group. */
export function only(target: string, cwd: string) {
  const { apps } = envSince(target, cwd);
  return apps[0] ?? { app: ".", added: [], removed: [] };
}

export const env = (...names: string[]) => names.map((name) => `process.env.${name};\n`).join("");
