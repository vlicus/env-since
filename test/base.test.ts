import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { envSince } from "../src/compare.ts";
import { env, repo, root } from "./repo.ts";

test("last-version uses the latest tag", () => {
  const r = repo({ "a.ts": env("A") });
  assert.throws(() => r.since("last-version"), /no Git tags/);
  r.git("tag", "v1");
  r.commit({ "a.ts": env("A", "B") });
  r.git("tag", "-a", "v2", "-m", "v2");
  r.commit({ "a.ts": env("A", "B", "C") });
  assert.deepEqual(r.since("last-version"), { added: ["C"], removed: [] });
  assert.deepEqual(r.since("v1"), { added: ["B", "C"], removed: [] });
  assert.equal(envSince("last-version", r.cwd).base.label, "v2");
});

test("last-version skips other tags, and the version you just tagged", () => {
  const r = repo({ "a.ts": env("A") });
  r.git("tag", "backup/before-x");
  assert.throws(() => r.since("last-version"), /no Git tags like/);
  r.git("tag", "web@1.0.0");
  assert.deepEqual(r.since("last-version"), { added: [], removed: [] });
  r.commit({ "a.ts": env("A", "B") });
  r.git("tag", "backup/2026-01-02");
  r.git("tag", "backup/before-v1.5.0");
  r.git("tag", "web-v3.0.0");
  r.git("tag", "v2");
  assert.deepEqual(r.since("last-version"), { added: ["B"], removed: [] });
  assert.equal(envSince("last-version", r.cwd).base.label, "web@1.0.0");
});

test("falls back to origin/main when there is no local main", () => {
  const remote = repo({ "a.ts": env("A") });
  const local = repo({});
  local.git("clone", "-q", remote.cwd, ".");
  local.git("switch", "-qc", "feature");
  local.git("branch", "-qD", "main");
  local.write({ "a.ts": env("A", "B") });
  assert.deepEqual(local.since("main"), { added: ["B"], removed: [] });
});

test("explains missing shared history", () => {
  const remote = repo({ "a.ts": env("A") });
  remote.git("tag", "v1");
  remote.commit({ "a.ts": env("B") });
  remote.git("switch", "-q", "--orphan", "other");
  remote.commit({ "b.ts": env("C") });
  assert.throws(() => remote.since("main"), /shares no history with your branch\. Pick a branch/);

  const shallow = repo({});
  const url = `file://${remote.cwd.replaceAll("\\", "/")}`;
  shallow.git("clone", "-q", "--depth=1", "--branch=main", url, ".");
  shallow.git("fetch", "-q", "--depth=1", "origin", "tag", "v1");
  assert.throws(() => shallow.since("v1"), /git fetch --unshallow/);
});

test("explains what is wrong", () => {
  const r = repo({ "a.ts": "" });
  assert.throws(() => r.since("nope"), /"nope" is not a branch, tag or commit/);
  assert.throws(() => r.since("--output=x"), /is not a branch/);
  const plain = join(root, "plain");
  mkdirSync(plain);
  assert.throws(() => envSince("main", plain), /not a Git repository/);
});
