import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { env, only, repo } from "./repo.ts";

test("a branch: committed, uncommitted and untracked changes", () => {
  const r = repo({ "a.ts": env("OLD", "SAME"), "b.ts": env("GONE") });
  r.git("switch", "-qc", "feature");
  r.commit({ "a.ts": env("SAME", "COMMITTED"), "b.ts": null });
  r.write({ "a.ts": env("SAME", "COMMITTED", "UNCOMMITTED"), "sub/ñ new.ts": env("UNTRACKED") });
  assert.deepEqual(r.since("main"), { added: ["COMMITTED", "UNCOMMITTED", "UNTRACKED"], removed: ["GONE", "OLD"] });
});

test("ignores what others added to main after you branched", () => {
  const r = repo({ "a.ts": env("A") });
  r.git("switch", "-qc", "feature");
  r.commit({ "b.ts": env("MINE") });
  r.git("switch", "-q", "main");
  r.commit({ "c.ts": env("THEIRS") });
  r.git("switch", "-q", "feature");
  assert.deepEqual(r.since("main"), { added: ["MINE"], removed: [] });
});

test("moving code is not a change", () => {
  const r = repo({ "a.ts": env("MOVED", "A"), "same.ts": env("SHARED") });
  r.write({ "a.ts": env("A", "SHARED"), "b.ts": env("MOVED") });
  assert.deepEqual(r.since("main"), { added: [], removed: [] });
  r.write({ "a.ts": env("A"), "b.ts": env("MOVED") });
  assert.deepEqual(r.since("main"), { added: [], removed: [] });
});

test("a mention that is not a read does not count as use", () => {
  const r = repo({ "a.ts": env("A"), "text.ts": 'const A = "B";' });
  r.write({ "a.ts": env("B") });
  assert.deepEqual(r.since("main"), { added: ["B"], removed: ["A"] });
});

test(".env.example alone reveals variables the code reads indirectly", () => {
  const r = repo({ "a.py": "x", ".env.example": "A=1\nGONE=\n" });
  r.write({ ".env.example": "# note\nA=2\nexport STRIPE_KEY=\n" });
  const { added, removed } = only("main", r.cwd);
  assert.deepEqual(added, [{ name: "STRIPE_KEY", file: ".env.example", line: 3, example: ".env.example" }]);
  assert.deepEqual(removed, [{ name: "GONE", file: ".env.example", line: 2, example: undefined }]);
});

test("code and .env.example together", () => {
  const r = repo({ "a.ts": env("LEFTOVER", "KEPT"), ".env.example": "LEFTOVER=\nKEPT=\nDOCUMENTED=\n" });
  r.write({ "a.ts": env("KEPT", "DOCUMENTED", "NEW") });
  const { added, removed } = only("main", r.cwd);
  assert.deepEqual(added, [{ name: "NEW", file: "a.ts", line: 3, example: undefined }]);
  assert.deepEqual(removed, [{ name: "LEFTOVER", file: "a.ts", line: 1, example: ".env.example" }]);
});

test("inside a folder, only that folder counts", () => {
  const r = repo({ "apps/api/a.ts": env("KEY"), "apps/web/a.ts": env("WEB") });
  r.write({ "apps/web/a.ts": env("WEB", "KEY"), "apps/api/b.ts": env("API") });
  assert.deepEqual(r.since("main", "apps/web"), { added: ["KEY"], removed: [] });
  assert.equal(only("main", join(r.cwd, "apps/web")).added[0]!.file, "a.ts");
  assert.deepEqual(r.since("main"), { added: ["API"], removed: [] });
});

test("warns when code still names a removed variable, as with Zod", () => {
  const r = repo({ "a.ts": env("SECRET", "GONE", "MOVED"), "other.ts": "MY_SECRET; GONE_TOO;", ".env.example": "SECRET=\nGONE=" });
  r.write({ "a.ts": "\nSchema.parse(process.env).SECRET", "new.ts": "z.object({ MOVED: z.string() })" });
  assert.deepEqual(
    only("main", r.cwd).removed.map(({ name, example, mention }) => ({ name, example, mention })),
    [
      { name: "GONE", example: ".env.example", mention: undefined },
      { name: "MOVED", example: undefined, mention: { file: "new.ts", line: 1 } },
      { name: "SECRET", example: ".env.example", mention: { file: "a.ts", line: 2 } },
    ],
  );
});

test("inside a folder, sees the .env.example above it", () => {
  const r = repo({ "src/deep/a.ts": env("A", "B"), ".env.example": "A=" });
  r.write({ "src/deep/a.ts": "" });
  assert.deepEqual(only("main", join(r.cwd, "src/deep")).removed.map((v) => [v.name, v.example]), [["A", "../../.env.example"], ["B", undefined]]);
});

test("a mention in the app's code comes before one in its tests", () => {
  const r = repo({ "a.ts": env("SECRET"), "a.test.ts": "stub('SECRET')", "z.ts": "parse(process.env).SECRET" });
  r.write({ "a.ts": "" });
  assert.equal(only("main", r.cwd).removed[0]!.mention!.file, "z.ts");
});

test("a name left only in a comment is not a mention", () => {
  const r = repo({ "a.ts": env("SECRET") });
  r.write({ "a.ts": "// SECRET used to live here" });
  assert.equal(only("main", r.cwd).removed[0]!.mention, undefined);
});

test("reads .env.local.example and ignores NODE_ENV in it", () => {
  const r = repo({ "web/a.ts": env("A") });
  r.write({ "web/.env.local.example": "NODE_ENV=\nNEW=", ".env.production.sample": "A=", ".env.d/notes.example": "NO=1" });
  assert.deepEqual(r.since("main"), { added: ["NEW"], removed: [] });
  r.commit({ "web/a.ts": env("OTHER"), "web/.env.local.example": "A=" });
  r.write({ "web/a.ts": "" });
  assert.equal(only("HEAD~1", join(r.cwd, "web")).removed[0]!.example, ".env.local.example");
});

test("a sparse checkout does not remove what it leaves out", () => {
  const r = repo({ "package.json": "{}", "here/a.ts": env("A"), "away/package.json": "{}", "away/b.ts": env("B", "OLD") });
  r.git("switch", "-qc", "feature");
  r.commit({ "away/b.ts": env("B", "NEW") });
  r.git("sparse-checkout", "set", "here");
  assert.deepEqual(r.since("main"), { added: ["NEW"], removed: ["OLD"] });
  assert.equal(only("main", r.cwd).app, "away");
});

test("ignored files do not count", () => {
  const r = repo({ ".gitignore": "dist", "a.ts": env("A") });
  r.write({ "dist/a.js": env("BUILT") });
  assert.deepEqual(r.since("main"), { added: [], removed: [] });
});
