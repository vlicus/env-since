# env-since

See which environment variables your code started or stopped using since a branch, a version or your last `git pull`.

```
$ npx env-since main

Environment variables since main (e754aaa)

apps/web
  + STRIPE_KEY   apps/web/src/pay.ts:12  missing in apps/web/.env
  - OLD_API_URL  was in apps/web/src/api.ts:3  still in .env.example

1 added, 1 removed, 1 missing in your .env
```

Other tools check your variables as they are today. `env-since` tells you what **changed**.

## Usage

| Command | When | Compares with |
|---|---|---|
| `npx env-since main` | Reviewing a branch | Where your branch left `main` |
| `npx env-since last-version` | Before a deploy | The latest version tag, such as `v1.2.0` or `web@1.2.0` |
| `npx env-since last-pull` | After a `git pull` | Your code before the pull |
| `npx env-since v1.2.0` | Any time | Any branch, tag or commit |

Changes you have not committed yet count too. If you have just tagged a version, `last-version` compares with the one before.

Add `--md` to get Markdown for a pull request:

```
npx env-since main --md
```

It needs Git and Node.js 22.13 or later, and installs no other packages. It works on your machine, changes no files and never prints the values in your `.env`.

## Monorepos

- Results are grouped by the closest `package.json`. A variable that `apps/api` already used is still new for `apps/web`.
- Run it inside a folder to check only that folder.
- It reads only the files that changed, then does a single `git grep` for the names it found. On a generated repository with 50,000 files it took about 2 seconds.

## What it finds

- `process.env.KEY`, `process.env["KEY"]` and `const { KEY } = process.env`
- The same with `import.meta.env`
- Keys in `.env.example`, `.env.sample` and `.env.template`, and variations like `.env.local.example`

It reads JavaScript, TypeScript, Vue, Svelte and Astro files. Variables set by your tools, such as `NODE_ENV` and Vite's `MODE`, are left out.

If you pass the whole `process.env` to a library such as Zod, or use another language, new names come from `.env.example`. Keep it up to date and they will show up.

If you stop reading a variable directly but its name is still in the app's code, it is listed as removed with a `may still be used` note. Check it before you delete the variable.

"Missing" looks at `.env`, `.env.local`, `.env.development` and `.env.development.local` in the closest folder that has any of them.

## Limits

- Comments are ignored when they are clearly comments. In doubt, the variable is shown.
- Indirect reads are not followed: `const env = process.env; env.KEY`, `import { env } from "node:process"` or `"KEY" in process.env`.
- Names built at runtime, like `process.env[name]`, are not found.
- SvelteKit's `$env` modules are not supported yet.
- If an app loads both its own `.env` and the one at the root, variables set only at the root are reported as missing.
- In a sparse checkout, unchanged files that are not on disk are not searched.
- In CI, fetch the full Git history. With `actions/checkout`, set `fetch-depth: 0`.

## Development

```
npm install
npm test
```

## License

MIT
