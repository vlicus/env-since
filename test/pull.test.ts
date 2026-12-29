import assert from "node:assert/strict";
import { test } from "node:test";
import { env, repo } from "./repo.ts";

for (const mode of ["--ff-only", "--no-rebase", "--rebase"]) {
  test(`last-pull with git pull ${mode}`, () => {
    const remote = repo({ "a.ts": env("A") });
    const local = repo({});
    local.git("clone", "-q", remote.cwd, ".");
    assert.throws(() => local.since("last-pull"), /No `git pull`/);

    remote.commit({ "a.ts": env("A", "FIRST") });
    local.git("pull", "-q", mode);
    assert.deepEqual(local.since("last-pull"), { added: ["FIRST"], removed: [] });

    if (mode !== "--ff-only") local.commit({ "mine.ts": env("MINE") });
    remote.commit({ "a.ts": env("A", "FIRST", "SECOND") });
    local.git("pull", "-q", "--no-edit", mode);
    assert.deepEqual(local.since("last-pull"), { added: ["SECOND"], removed: [] });
  });
}
