import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { envSince } from "../src/compare.ts";
import { env, repo } from "./repo.ts";

const summary = (target: string, cwd: string) =>
  envSince(target, cwd).apps.map(({ app, added, removed, missing }) => ({
    app,
    added: added.map((v) => v.name),
    removed: removed.map((v) => v.name),
    missing: missing && `${missing.file}: ${missing.names}`,
  }));

const monorepo = { "package.json": "{}", "apps/api/package.json": "{}", "apps/web/package.json": "{}" };

test("a variable another app already used is new for this one", () => {
  const r = repo({ ...monorepo, "apps/api/a.ts": env("KEY"), "apps/web/a.ts": env("WEB") });
  r.write({ "apps/web/src/deep/b.ts": env("KEY"), "tool.ts": env("KEY") });
  assert.deepEqual(summary("main", r.cwd), [
    { app: ".", added: ["KEY"], removed: [], missing: undefined },
    { app: "apps/web", added: ["KEY"], removed: [], missing: undefined },
  ]);
});

test("moving code between apps changes both", () => {
  const r = repo({ ...monorepo, "apps/api/a.ts": env("KEY") });
  r.write({ "apps/api/a.ts": null, "apps/web/a.ts": env("KEY") });
  assert.deepEqual(summary("main", r.cwd), [
    { app: "apps/api", added: [], removed: ["KEY"], missing: undefined },
    { app: "apps/web", added: ["KEY"], removed: [], missing: undefined },
  ]);
});

test("a deleted app keeps its own group", () => {
  const r = repo({ ...monorepo, "apps/api/a.ts": env("KEY") });
  r.write({ "apps/api/a.ts": null, "apps/api/package.json": null });
  assert.deepEqual(summary("main", r.cwd), [{ app: "apps/api", added: [], removed: ["KEY"], missing: undefined }]);
});

test("adding a package.json does not make old variables new", () => {
  const r = repo({ "package.json": "{}", "lib/a.ts": env("KEY") });
  r.write({ "lib/package.json": "{}", "lib/a.ts": env("KEY") + "//" });
  assert.deepEqual(summary("main", r.cwd), []);
});

test("checks the closest .env", () => {
  const r = repo({ ...monorepo, ".gitignore": ".env*" });
  r.write({
    ".env": "ROOT=1\nA=1",
    "apps/web/.env": "A=1",
    "apps/web/.env.local": "# mine\nexport B=1",
    "apps/web/a.ts": env("A", "B", "ROOT"),
    "apps/api/a.ts": env("A", "C"),
  });
  const web = { added: ["A", "B", "ROOT"], removed: [] };
  assert.deepEqual(summary("main", r.cwd), [
    { app: "apps/api", added: ["A", "C"], removed: [], missing: ".env: C" },
    { app: "apps/web", ...web, missing: "apps/web/.env: ROOT" },
  ]);
  assert.deepEqual(summary("main", join(r.cwd, "apps/web")), [{ app: ".", ...web, missing: ".env: ROOT" }]);
  assert.equal(summary("main", join(r.cwd, "apps/api"))[0]!.missing, "../../.env: C");
});

test("a shared .env.example is reported in the app that uses it", () => {
  const r = repo({ ...monorepo, ".env.example": "A=\nOLD=", "apps/web/a.ts": env("OLD") });
  r.write({ ".env.example": "A=\nOLD=\nNEW=\nUNUSED=", "apps/web/a.ts": env("NEW") });
  const { apps } = envSince("main", r.cwd);
  assert.deepEqual(summary("main", r.cwd), [
    { app: ".", added: ["UNUSED"], removed: [], missing: undefined },
    { app: "apps/web", added: ["NEW"], removed: ["OLD"], missing: undefined },
  ]);
  assert.equal(apps[1]!.added[0]!.example, ".env.example");
  assert.equal(apps[1]!.removed[0]!.example, ".env.example");
});
