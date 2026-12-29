const CLOSING = { "/*": "*/", "<!--": "-->" } as const;
const WINDOW = 1_000; // how far back we look on a line; longer lines are minified code

/**
 * Returns a function that tells whether a position is inside a comment. Ask for positions in increasing order.
 *
 * It asks for clear proof next to each position instead of parsing the file, so text that looks
 * like a comment cannot hide the code after it. When in doubt the answer is no: showing an extra
 * variable is better than hiding a real one.
 */
export function commentFinder(source: string): (at: number) => boolean {
  const blocks = blockComments(source);
  let next = 0;
  return (at) => {
    if (/\$?\{\s*$/.test(source.slice(Math.max(0, at - 10), at))) return false; // `${here}` or <p>{here}</p>
    while (next < blocks.length && blocks[next]![1] <= at) next++;
    return (next < blocks.length && blocks[next]![0] < at) || inLineComment(source, at);
  };
}

function inLineComment(source: string, at: number): boolean {
  const line = lineBefore(source, at);
  if (line === undefined) return false;
  for (let start = line.indexOf("//"); start !== -1; start = line.indexOf("//", start + 2)) {
    if (canOpen(line.slice(0, start)) && !line.includes("${", start)) return true;
  }
  return false;
}

/** The start and end of every block comment we are sure about. */
function blockComments(source: string): [start: number, end: number][] {
  const openers: { at: number; close: number; alone: boolean }[] = [];
  const next = { "/*": 0, "<!--": 0 }; // the last closing mark found, to search the file only once
  for (const match of source.matchAll(/\/\*|<!--/g)) {
    const kind = match[0] as keyof typeof CLOSING;
    const inside = match.index + kind.length;
    if (next[kind] !== -1 && next[kind] < inside) next[kind] = source.indexOf(CLOSING[kind], inside);
    if (next[kind] === -1) continue; // never closed: it is text

    const line = lineBefore(source, match.index);
    if (line !== undefined && canOpen(line)) openers.push({ at: match.index, close: next[kind], alone: line.trim() === "" });
  }
  return openers
    .filter(({ at, close, alone }, i) => {
      const following = openers[i + 1];
      if (following && following.at < close) return false; // the closing mark belongs to the other one
      return alone || !source.slice(at, Math.min(close, at + WINDOW)).includes("\n");
    })
    .map(({ at, close }) => [at, close]);
}

/** What the line has before a position, or undefined if it is too long. */
function lineBefore(source: string, at: number): string | undefined {
  const text = source.slice(Math.max(0, at - WINDOW), at);
  const lineStart = text.lastIndexOf("\n") + 1;
  return lineStart === 0 && at > WINDOW ? undefined : text.slice(lineStart);
}

/** Whether a comment can start after this text: not in a word, a string, a regular expression or next to a tag. */
function canOpen(line: string): boolean {
  if (!/(?:^|[\s;,(){}])$/.test(line)) return false;
  // Next to a tag it may be text, except in JSX's {/* comment */}. In Map<string> the < follows a word.
  if (/(?<![\w$])<(?:\/?[A-Za-z][^>]*)?>/.test(line) && !/(?:^|[^$])\{$/.test(line)) return false;
  return ["'", '"', "`"].every((quote) => line.split(quote).length % 2 === 1);
}
