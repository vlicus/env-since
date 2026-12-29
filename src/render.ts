import type { AppDiff, EnvChange, EnvDiff } from "./compare.ts";

export type Paint = (color: "green" | "red" | "yellow" | "bold" | "dim", text: string) => string;

// Names and paths come from the repository: do not let them send control codes to the terminal.
const clean = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, "?");
const place = (at: { file: string; line: number }) => clean(`${at.file}:${at.line}`);
const nothing = (label: string) => `No environment variables added or removed since ${label}.`;

const notes = (v: EnvChange, format = (text: string) => text) =>
  [v.mention && `may still be used: named in ${format(place(v.mention))}`, v.example && `still in ${format(clean(v.example))}`].filter(Boolean).join(", ");

export function toText({ base, apps }: EnvDiff, paint: Paint): string {
  const label = clean(base.label);
  if (apps.length === 0) return nothing(label);

  const nameWidth = Math.max(...apps.flatMap((app) => [...app.added, ...app.removed]).map((change) => clean(change.name).length));
  const row = (sign: string, color: "green" | "red", change: EnvChange, where: string, note?: string) =>
    `  ${paint(color, `${sign} ${clean(change.name).padEnd(nameWidth)}`)}  ${paint("dim", where)}` + (note ? `  ${paint("yellow", note)}` : "");

  const section = ({ app, added, removed, missing }: AppDiff) =>
    [
      ...(apps.length === 1 && app === "." ? [] : [paint("bold", app === "." ? "(root)" : clean(app))]),
      ...added.map((v) => row("+", "green", v, place(v), missing?.names.includes(v.name) ? `missing in ${clean(missing.file)}` : undefined)),
      ...removed.map((v) => row("-", "red", v, `was in ${place(v)}`, notes(v))),
    ].join("\n");

  const total = (count: (app: AppDiff) => number) => apps.reduce((sum, app) => sum + count(app), 0);
  const missing = total((app) => app.missing?.names.length ?? 0);
  const summary = `${total((app) => app.added.length)} added, ${total((app) => app.removed.length)} removed`;
  return [
    `Environment variables since ${paint("bold", label)} ${paint("dim", `(${base.commit.slice(0, 7)})`)}`,
    ...apps.map(section),
    summary + (missing > 0 ? `, ${paint("yellow", `${missing} missing in your .env`)}` : ""),
  ].join("\n\n");
}

/** For pull requests, so it leaves out what is missing on the author's own machine. */
export function toMarkdown({ base, apps }: EnvDiff): string {
  const code = (text: string) => `\`${clean(text).replaceAll("`", "'")}\``;
  if (apps.length === 0) return nothing(code(base.label));

  const section = ({ app, added, removed }: AppDiff) =>
    [
      ...(apps.length === 1 && app === "." ? [] : [`**${app === "." ? "Root" : code(app)}**\n`]),
      ...added.map((v) => `- Added ${code(v.name)} in ${code(place(v))}`),
      ...removed.map((v) => {
        const note = notes(v, code);
        return `- Removed ${code(v.name)}, was in ${code(place(v))}` + (note ? ` (${note})` : "");
      }),
    ].join("\n");
  return [`### Environment variables since ${code(base.label)}`, ...apps.map(section)].join("\n\n");
}
