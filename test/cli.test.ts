import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { toMarkdown, toText } from "../src/render.ts";
import { env, repo } from "./repo.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const run = (cwd: string, ...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: undefined } });
  return { status, stdout: stdout.replace(/\([0-9a-f]{7}\)/, "(commit)"), stderr };
};

test("prints a report", () => {
  const r = repo({ "a.ts": env("OLD_URL"), ".env.example": "OLD_URL=" });
  r.write({ "a.ts": env("KEY", "SET"), ".env": "SET=super-secret" });

  assert.deepEqual(run(r.cwd, "main"), {
    status: 0,
    stderr: "",
    stdout: `Environment variables since main (commit)

  + KEY      a.ts:1  missing in .env
  + SET      a.ts:2
  - OLD_URL  was in a.ts:1  still in .env.example

2 added, 1 removed, 1 missing in your .env
`,
  });
  assert.equal(
    run(r.cwd, "main", "--md").stdout,
    `### Environment variables since \`main\`

- Added \`KEY\` in \`a.ts:1\`
- Added \`SET\` in \`a.ts:2\`
- Removed \`OLD_URL\`, was in \`a.ts:1\` (still in \`.env.example\`)
`,
  );
});

test("warns before you delete a variable that code still names", () => {
  const r = repo({ "a.ts": env("SECRET"), ".env.example": "SECRET=" });
  r.write({ "a.ts": "Schema.parse(process.env).SECRET" });
  assert.match(run(r.cwd, "main").stdout, /- SECRET  was in a\.ts:1  may still be used: named in a\.ts:1, still in \.env\.example\n/);
  assert.match(run(r.cwd, "main", "--md").stdout, /was in `a\.ts:1` \(may still be used: named in `a\.ts:1`, still in `\.env\.example`\)/);
});

test("says so when nothing changed", () => {
  const r = repo({ "a.ts": env("A") });
  assert.equal(run(r.cwd, "main").stdout, "No environment variables added or removed since main.\n");
});

test("explains mistakes without a stack trace", () => {
  const r = repo({ "a.ts": env("A") });
  for (const [args, message] of [
    [[], /Say what to compare with/],
    [["main", "apps/web"], /only one thing.*run env-since inside it/],
    [["nope"], /^"nope" is not a branch, tag or commit in this repository\.\n$/],
    [["--nope"], /Unknown option/],
  ] as const) {
    const { status, stdout, stderr } = run(r.cwd, ...args);
    assert.deepEqual([status, stdout], [1, ""]);
    assert.match(stderr, message);
    assert.doesNotMatch(stderr, /\n\s+at /);
  }
});

test("help and version", () => {
  assert.match(run(".", "--help").stdout, /env-since last-pull/);
  assert.match(run(".", "-v").stdout, /^\d+\.\d+\.\d+\n$/);
});

test("groups by app and hides control codes", () => {
  const added = [{ name: "A\x1b[31m", file: "apps/web/a.ts", line: 1, example: undefined }];
  const diff = { base: { label: "main", commit: "0123456789" }, apps: [{ app: "apps/web", added, removed: [] }] };
  const plain = toText(diff, (_, text) => text);
  assert.match(plain, /\n\napps\/web\n  \+ A\?\[31m  apps\/web\/a\.ts:1\n/);
  assert.match(toMarkdown(diff), /\*\*`apps\/web`\*\*\n\n- Added `A\?\[31m`/);
});
