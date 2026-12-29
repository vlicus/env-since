#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs, styleText } from "node:util";
import { envSince } from "./compare.ts";
import { UserError } from "./git.ts";
import { toMarkdown, toText } from "./render.ts";

const HELP = `Shows which environment variables your code started or stopped using.

Usage: env-since <since> [--md]

  env-since main           since your branch left main
  env-since last-version   since the latest version tag
  env-since last-pull      since before your last git pull
  env-since v1.2.0         since any branch, tag or commit

Run it inside a folder to check only that folder.

Options:
  --md           print Markdown, to paste in a pull request
  -h, --help     show this help
  -v, --version  show the version`;

function main(): string {
  const { values, positionals } = readArgs();
  if (values.help) return HELP;
  if (values.version) return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  if (positionals.length > 1) throw new UserError("Give only one thing to compare with. To check one folder, run env-since inside it.");
  if (positionals.length === 0) throw new UserError(`Say what to compare with, for example: env-since main\n\n${HELP}`);

  const diff = envSince(positionals[0]!, process.cwd());
  return values.md ? toMarkdown(diff) : toText(diff, (color, text) => styleText(color, text, { stream: process.stdout }));
}

function readArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        md: { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
    });
  } catch (error) {
    throw new UserError((error as Error).message);
  }
}

try {
  console.log(main());
} catch (error) {
  if (!(error instanceof UserError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
