import assert from "node:assert/strict";
import { test } from "node:test";
import { detectEnv } from "../src/detect.ts";

const cases: [string, string, string[]][] = [
  ["dot access", "process.env.API_KEY", ["API_KEY"]],
  ["Vite", "import.meta.env.VITE_URL", ["VITE_URL"]],
  ["brackets", `process.env["A"] + process.env['B'] + process.env[\`C\`]`, ["A", "B", "C"]],
  ["optional chaining", `process?.env?.A; process.env?.["B"]`, ["A", "B"]],
  ["split over lines", "process.env\n  .API_KEY", ["API_KEY"]],
  ["globalThis", "globalThis.process.env.A", ["A"]],
  ["repeated use", "process.env.A || process.env.A", ["A"]],
  ["destructuring", "const { A, B } = process.env", ["A", "B"]],
  ["renames, defaults and rest", `const { A: a, B = "x", "C": c = 1, ...rest } = process.env`, ["A", "B", "C"]],
  ["defaults with commas and braces", `const { A = "x,y,z", B = f({ k: 1, j }), C } = process.env`, ["A", "B", "C"]],
  ["multiline with comments", "const {\n  A, // B, C\n  /* D, */ E,\n} = process.env;", ["A", "E"]],
  ["defaults with URLs", 'const { A = f("http://x"), B } = process.env; const { C = d ?? "http://x/*", D } = process.env', ["A", "B", "C", "D"]],
  ["comments with quotes in destructuring", "const {\n  A, // don't, X\n  /* it's, Y */ B,\n} = process.env", ["A", "B"]],
  ["comments after generics and in JSX", "const m: Map<string, string> = y // process.env.A\n<p>{/* process.env.B */}</p>\n<p>{process.env.C}</p>", ["C"]],
  ["typed destructuring", "const { A }: Env = process.env as Env", ["A"]],
  ["Vite destructuring", "const { VITE_A, MODE } = import.meta.env", ["VITE_A"]],
  ["comparison is a read", "process.env.A === 'x'; process.env.B == 1", ["A", "B"]],
  ["fallback assignment is a read", "process.env.A ??= 'x'", ["A"]],
  ["plain assignment is not a read", "process.env.A = 'x'; process.env['B'] = 'y'", []],
  ["TypeScript casts", "(process.env as any).A; (process.env as Record<string, string>)['B']; process.env!.C; (process.env).D", ["A", "B", "C", "D"]],
  ["destructuring a cast", "const { A } = (process.env as Env)", ["A"]],
  ["a call with a cast is not a cast", "load(process.env as Env).A", []],
  ["comments", "// process.env.A\n/* process.env.B\n process.env.C */ process.env.D // process.env.E", ["D"]],
  ["prose", "'Read from process.env. The app needs it'", []],
  ["object methods", "process.env.hasOwnProperty('A'); process.env.toString()", []],
  ["// inside strings", "f('//', process.env.A, \"/*\", process.env.B, `//${process.env.C}`)", ["A", "B", "C"]],
  ["URLs in text", "<a>http://x.com/{process.env.A}</a>", ["A"]],
  ["apostrophes in JSX", "<p>don't</p>\n{process.env.A} // it's process.env.B", ["A"]],
  ["regular expressions", "x.replace(/\\/*$/, process.env.A); y = /[/*]/; z = /'/; process.env.B", ["A", "B"]],
  ["nested templates", "t = `a${x ? `b\"${{ k: '}' }}` : \"\"}c'`; u = \"//\" + process.env.A", ["A"]],
  ["minified code is not one long comment", "a=b)/'/;c='//'+process.env.A;" + "d();".repeat(500), ["A"]],
  ["divisions", "a = b / 2; c = process.env.A / 1; // process.env.B", ["A"]],
  ["an unfinished comment is text", "process.env.A /* process.env.B", ["A", "B"]],
  ["globs in JSX text", "<p>Files in src/** are read</p>\n{process.env.A}\n/** Docs */", ["A"]],
  ["globs in Vue text", "<p>image/* only</p>\n<p>and /* too</p>\n{{ process.env.A }}\n/* x */", ["A"]],
  ["a glob alone on its line", "`\n/*\n!/keep`;\nprocess.env.A;\n/**\n * process.env.B\n */", ["A"]],
  ["slashes in JSX text", "<p>// {process.env.A}</p>\n<p>see // {f(process.env.B)}</p>", ["A", "B"]],
  ["a regular expression after )", "if (x) /[/*]/.test(y); process.env.A; /* z */", ["A"]],
  ["a loose backtick in text", "<p>a ` b</p>;\nx = `// ${process.env.A} ${f(process.env.B)}`", ["A", "B"]],
  ["a banner", "banner = `/*!\n * v${process.env.A}\n */`; other = `\n/* ${process.env.B} */`", ["A", "B"]],
  ["HTML comments", "<!-- process.env.A -->\n<!--\n  process.env.B\n-->\n{{ process.env.C }}", ["C"]],
  ["commented code", "a(); // if (x) { y = process.env.A }\n{/* process.env.B */}\nf(/* process.env.C */ 1)", []],
  ["names built in a template", "`Missing process.env.${key}`; `process.env.A_${key}`", []],
  ["globalThis destructuring", "const { A } = globalThis.process.env; const{B:b}=l.process.env", ["A", "B"]],
  ["more casts", "(process.env as { A?: string }).A; (<any>process.env).B; (globalThis.process.env as any).C", ["A", "B", "C"]],
  ["dynamic names", "process.env[name]; process.env[`A_${x}`]", []],
  ["built-ins", "process.env.NODE_ENV; import.meta.env.DEV", []],
  ["lookalikes", "myprocess.env.A; process.environment.B; process.env_C", []],
  ["the whole object", "run({ env: process.env }); const all = process.env", []],
];

for (const [title, source, expected] of cases) {
  test(title, () => assert.deepEqual(detectEnv(source).map((use) => use.name), expected));
}

test("reports the line of the first use", () => {
  assert.deepEqual(detectEnv("\n\nprocess.env.A\r\nprocess.env.B\nprocess.env.A"), [
    { name: "A", line: 3 },
    { name: "B", line: 4 },
  ]);
});

for (const [title, source] of [
  ["minified code", "a=process.env.A||1;".repeat(500_000)],
  ["many comments", "/* process.env.A */\n".repeat(50_000)],
  ["many unfinished comments", "\n/* process.env.A".repeat(100_000)],
] as const) {
  test(`stays fast with ${title}`, { timeout: 5_000 }, () => {
    const started = performance.now();
    detectEnv(source);
    assert.ok(performance.now() - started < 3_000);
  });
}
