import { spawnSync } from "node:child_process";

/** A problem the user can fix, to show without a stack trace. */
export class UserError extends Error {}

function run(cwd: string, args: string[], input?: string) {
  const result = spawnSync("git", args, { cwd, input, maxBuffer: Infinity, windowsHide: true });
  if (result.error) {
    if ("code" in result.error && result.error.code === "ENOENT") throw new UserError("Git is not installed or not in your PATH.");
    throw result.error;
  }
  return result;
}

function git(cwd: string, args: string[], input?: string): Buffer {
  const { status, stdout, stderr } = run(cwd, args, input);
  if (status !== 0) throw new Error(`git ${args[0]} failed: ${stderr.toString().trim()}`);
  return stdout;
}

/** Like `git`, for commands where failing just means "there is none". */
function tryGit(cwd: string, args: string[]): string | undefined {
  const { status, stdout } = run(cwd, args);
  return status === 0 ? stdout.toString().trim() : undefined;
}

const splitNul = (output: Buffer) => output.toString().split("\0").filter(Boolean);

export type Base = { label: string; commit: string };

/** Turns `main`, `last-version`, `last-pull` or any branch, tag or commit into the commit to compare with. */
export function resolveBase(cwd: string, target: string): Base {
  if (tryGit(cwd, ["rev-parse", "--is-inside-work-tree"]) !== "true") throw new UserError("This folder is not a Git repository.");
  if (target === "last-pull") return lastPull(cwd);

  let label = target;
  if (target === "last-version") {
    // Right after tagging, the version before is the useful one.
    const tag = latestVersion(cwd, ["--no-contains", "HEAD"]) ?? latestVersion(cwd, []);
    if (!tag) throw new UserError("No version found: this branch has no Git tags like v1.2.0. You may need `git fetch --tags`.");
    label = tag;
  }

  // CI checkouts often have origin/main but no local main.
  const found = label.startsWith("-")
    ? undefined
    : [label, `origin/${label}`].find((ref) => tryGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]));
  if (!found) throw new UserError(`"${target}" is not a branch, tag or commit in this repository.`);

  const commit = tryGit(cwd, ["merge-base", found, "HEAD"]);
  if (!commit) {
    const shallow = tryGit(cwd, ["rev-parse", "--is-shallow-repository"]) === "true";
    const hint = shallow ? "This clone is missing old commits: run `git fetch --unshallow`." : "Pick a branch, tag or commit your branch comes from.";
    throw new UserError(`"${found}" shares no history with your branch. ${hint}`);
  }
  return { label: found, commit };
}

const NUMBER = String.raw`(?:v\d+(?:\.\d+)*|\d+(?:\.\d+)+)(?:[-+.][\w.+-]+)?$`;
// Best first, so backup/before-v1.5.0 never wins over v1.5.0.
const VERSIONS = [
  new RegExp(`^(?:.+@|(?:releases?|versions?)[/_-])?${NUMBER}`, "i"), // v1, 1.2.0, web@1.2.0, release/v2.0.0-beta.1
  new RegExp(`^(?!.*(?:backup|before)).+[/_-]${NUMBER}`, "i"), // web-v1.2.0, web/v1.2.0
];

function latestVersion(cwd: string, filter: string[]): string | undefined {
  // Git applies the last --sort first: newest, and the highest number when two have the same date.
  const args = ["tag", "--merged", "HEAD", ...filter, "--sort=-version:refname", "--sort=-creatordate", "--format=%(refname:short)"];
  const tags = tryGit(cwd, args)?.split("\n") ?? [];
  return VERSIONS.map((version) => tags.find((tag) => version.test(tag))).find(Boolean);
}

function lastPull(cwd: string): Base {
  const log = (tryGit(cwd, ["log", "-g", "--format=%H %gs", "HEAD", "--"]) ?? "").split("\n");
  const subject = (entry: string) => entry.slice(entry.indexOf(" ") + 1);

  let index = log.findIndex((entry) => subject(entry).startsWith("pull"));
  // A rebasing pull leaves several entries, from "(start)" to "(finish)".
  if (index !== -1 && /^pull.*\((?!start)\w+\)/.test(subject(log[index]!))) {
    index = log.findIndex((entry, i) => i > index && /^pull.*\(start\)/.test(subject(entry)));
  }
  const before = index === -1 ? undefined : log[index + 1];
  if (!before) throw new UserError("No `git pull` that brought changes was found in this clone.");
  return { label: "last pull", commit: before.slice(0, before.indexOf(" ")) };
}

/**
 * `oldBlob` is missing when the file did not exist at the base commit.
 * `newBlob` is there when Git knows the current content, which a sparse checkout may leave out of the disk.
 */
export type ChangedFile = { path: string; oldBlob?: string; newBlob?: string };

/** Files under `cwd` that differ between the commit and the disk, new untracked files included. */
export function changedFiles(cwd: string, commit: string, pathspecs: string[]): ChangedFile[] {
  const files: ChangedFile[] = [];
  const raw = splitNul(git(cwd, ["diff", "--raw", "-z", "--no-abbrev", "--no-renames", "--relative", commit, "--", ...pathspecs]));
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, oldBlob, newBlob] = raw[i]!.slice(1).split(" ") as [string, string, string, string];
    files.push({
      path: raw[i + 1]!,
      oldBlob: oldMode.startsWith("100") ? oldBlob : undefined,
      newBlob: newMode.startsWith("100") && !/^0+$/.test(newBlob) ? newBlob : undefined,
    });
  }
  const untracked = splitNul(git(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...pathspecs]));
  return files.concat(untracked.map((path) => ({ path })));
}

/** Every tracked package.json, on disk or left out by a sparse checkout. */
export const trackedPackages = (cwd: string) => splitNul(git(cwd, ["ls-files", "-z", "--", "*package.json"]));

/** Reads many blobs with one git process, in the same order. */
export function readBlobs(cwd: string, blobs: string[]): string[] {
  if (blobs.length === 0) return [];
  const output = git(cwd, ["cat-file", "--batch"], blobs.join("\n") + "\n");
  let at = 0;
  return blobs.map((blob) => {
    const headerEnd = output.indexOf("\n", at);
    const header = output.toString("utf8", at, headerEnd);
    const size = Number(header.split(" ")[2]);
    if (Number.isNaN(size)) throw new Error(`git could not read ${blob}: ${header}`);
    const start = headerEnd + 1;
    at = start + size + 1;
    return output.toString("utf8", start, start + size);
  });
}

/** Files under `cwd` that contain any of the words, untracked ones included. */
export function filesWithWords(cwd: string, words: string[], pathspecs: string[]): string[] {
  const args = ["-c", "grep.fullName=false", "grep", "--untracked", "--no-color", "-I", "-l", "-z", "-w", "-F", "-f", "-", "--", ...pathspecs];
  const { status, stdout, stderr } = run(cwd, args, words.join("\n") + "\n");
  if (status !== 0 && status !== 1) throw new Error(`git grep failed: ${stderr.toString().trim()}`); // 1 is "no matches"
  return splitNul(stdout);
}
