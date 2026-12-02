/**
 * Turns tokens into lines, each with an indent depth and a verbatim flag.
 *
 * v1 keeps the author's line breaks and only re-indents, so the "AST" is a
 * list of lines. Depth comes from a stack that tracks HTML elements and
 * Handlebars blocks together:
 *
 * - Opening an element or a block adds a level. Void elements, self-closing
 *   tags, partials and expressions don't.
 * - A line that starts with closers (`</div>`, `{{/if}}`, `{{else}}`) sits at
 *   the depth after them, so `{{else}}` lines up with its `{{#if}}`.
 * - Branches are reconciled. Ghost themes often open an element in one branch
 *   and the same element (or a sibling) in the other:
 *
 *       {{#if link}}<a href="…">{{else}}<span>{{/if}}
 *
 *   Each branch is recorded; when they agree on their net effect, the block
 *   leaves that many elements open. When they disagree, the block's lines are
 *   still indented, but the stack is restored to its state before the block,
 *   so a guess never shifts the rest of the file.
 * - Lines whose preceding newline is inside a protected range (string
 *   literal, attribute value, comment, <pre>/<script>/<style>/<textarea>) are
 *   verbatim: adding indentation there would change the template's output.
 */

import { tokenize, type Range, type Token } from "./tokenizer.js";

export interface Line {
  /** Source text of the line, without the newline. */
  text: string;
  depth: number;
  /** Print exactly as written. */
  verbatim: boolean;
  /** Trailing whitespace is inside a protected range; keep it. */
  keepTrailing: boolean;
}

export interface Root {
  type: "root";
  start: number;
  end: number;
  lines: Line[];
}

const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "source", "track", "wbr",
]);

/** Elements whose end tag is optional: a new <li> closes the previous one. */
const IMPLICIT_CLOSE = new Set(["li", "p", "option", "dt", "dd", "tr", "td", "th"]);

interface TagFrame {
  kind: "tag";
  /** More than one name when branches opened different elements. */
  names: Set<string>;
}

interface Branch {
  /** Frames this branch left open above the block. */
  above: Frame[];
  /** Elements opened before the block that this branch closed. */
  closedBelow: number;
}

interface BlockFrame {
  kind: "block";
  branches: Branch[];
  closedBelow: number;
}

type Frame = TagFrame | BlockFrame;

const isCloser = (t: Token): boolean =>
  t.type === "tag-close" ||
  (t.type === "mustache" && (t.kind === "block-close" || t.kind === "else"));

const PRAGMA = /prettier-ignore(-start|-end)?\b/;

export function parse(text: string): Root {
  const { tokens, protectedRanges } = tokenize(text);

  // ---- line geometry -------------------------------------------------------
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  const lineCount = starts.length;
  const lineStart = (l: number) => starts[l]!;
  const lineEnd = (l: number) => (l + 1 < lineCount ? starts[l + 1]! - 1 : text.length);

  const firstNonWs = starts.map((s, l) => {
    const end = lineEnd(l);
    let p = s;
    while (p < end && /[ \t\r]/.test(text[p]!)) p++;
    return p < end ? p : -1;
  });

  const lineOf = (offset: number): number => {
    let lo = 0;
    let hi = lineCount - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  // ---- depth ---------------------------------------------------------------
  const depth: (number | undefined)[] = new Array(lineCount);
  const verbatim: boolean[] = new Array(lineCount).fill(false);
  const markVerbatim = (from: number, to: number) => {
    for (let l = from; l <= to; l++) verbatim[l] = true;
  };

  const stack: Frame[] = [];
  const nearestBlock = (): number => stack.findLastIndex((f) => f.kind === "block");

  /** Leading closers on a line, waiting until we know the line's final depth. */
  let pending: { line: number; depth: number } | null = null;
  const finalize = () => {
    if (pending) depth[pending.line] ??= pending.depth;
    pending = null;
  };

  /** Returns the depth a line starting with this closer should sit at. */
  const closeTag = (name: string): number => {
    const i = stack.findLastIndex((f) => f.kind === "tag" && f.names.has(name));
    if (i === -1) return stack.length; // stray closer: ignore
    const b = nearestBlock();
    if (i > b) stack.length = i;
    else (stack[b] as BlockFrame).closedBelow++; // branch closes an element opened before the block
    return stack.length;
  };

  const elseBranch = (): number => {
    const b = nearestBlock();
    if (b === -1) return stack.length;
    const block = stack[b] as BlockFrame;
    block.branches.push({ above: stack.slice(b + 1), closedBelow: block.closedBelow });
    block.closedBelow = 0;
    stack.length = b + 1;
    return b;
  };

  const closeBlock = (): number => {
    const b = nearestBlock();
    if (b === -1) return stack.length;
    const block = stack[b] as BlockFrame;
    const branches = [...block.branches, { above: stack.slice(b + 1), closedBelow: block.closedBelow }];
    stack.length = b;

    // A block without {{else}} has an implicit empty branch.
    if (branches.length === 1) branches.push({ above: [], closedBelow: 0 });

    const [first, ...rest] = branches as [Branch, ...Branch[]];
    const consistent =
      rest.every((br) => br.above.length === first.above.length && br.closedBelow === first.closedBelow) &&
      branches.every((br) => br.above.every((f) => f.kind === "tag")) &&
      stack.slice(stack.length - first.closedBelow).every((f) => f.kind === "tag");

    if (!consistent) return b; // stack stays as it was before the block

    stack.length -= first.closedBelow;
    first.above.forEach((_, i) => {
      const names = new Set<string>();
      for (const br of branches) for (const n of (br.above[i] as TagFrame).names) names.add(n);
      stack.push({ kind: "tag", names });
    });
    return b;
  };

  for (const t of tokens) {
    if (t.type === "text" && !text.slice(t.start, t.end).trim()) continue;

    const startLine = lineOf(t.start);
    const endLine = lineOf(Math.max(t.start, t.end - 1));
    const leading = firstNonWs[startLine] === t.start;
    const closer = isCloser(t);

    // A new line, or anything that isn't a closer, ends a run of leading closers.
    if (leading || !closer) finalize();

    if (t.type === "tag-open" && IMPLICIT_CLOSE.has(t.name)) {
      const top = stack.at(-1);
      if (top?.kind === "tag" && top.names.has(t.name)) stack.pop();
    }

    if (!closer && leading) depth[startLine] ??= stack.length;

    // Apply the token's effect on the stack.
    let closerDepth: number | undefined;
    if (t.type === "tag-open") {
      if (!VOID_ELEMENTS.has(t.name) && !t.selfClosing) stack.push({ kind: "tag", names: new Set([t.name]) });
    } else if (t.type === "tag-close") {
      closerDepth = closeTag(t.name);
    } else if (t.type === "mustache") {
      if (t.kind === "block-open") stack.push({ kind: "block", branches: [], closedBelow: 0 });
      else if (t.kind === "else") closerDepth = elseBranch();
      else if (t.kind === "block-close") closerDepth = closeBlock();
    }

    if (closer) {
      if (leading) pending = { line: startLine, depth: closerDepth ?? stack.length };
      else if (pending) pending.depth = closerDepth ?? stack.length;
    }

    // Lines that begin inside this token (multi-line tags, mustaches, text).
    if (endLine > startLine) {
      finalize();
      const base = depth[startLine] ?? stack.length;
      for (let l = startLine + 1; l <= endLine; l++) {
        const p = firstNonWs[l]!;
        if (p === -1 || p >= t.end) continue;
        if (t.type === "text") {
          depth[l] ??= stack.length;
        } else {
          // `>`, `/>` and `}}` on their own line close at the opener's depth.
          depth[l] ??= /^(?:\/?>|~?\}\})/.test(text.slice(p, p + 3)) ? base : base + 1;
        }
      }
    }
  }
  finalize();

  // ---- prettier-ignore pragmas ----------------------------------------------
  let ignoreStart: number | null = null;
  for (const t of tokens) {
    const isComment = t.type === "html-comment" || (t.type === "mustache" && t.kind === "comment");
    if (!isComment) continue;
    const match = PRAGMA.exec(text.slice(t.start, t.end));
    if (!match) continue;
    const line = lineOf(t.start);
    if (match[1] === "-start") ignoreStart = line;
    else if (match[1] === "-end" && ignoreStart !== null) {
      markVerbatim(ignoreStart + 1, line - 1);
      ignoreStart = null;
    } else if (!match[1]) {
      // The next non-blank line after the comment.
      let next = lineOf(t.end - 1) + 1;
      while (next < lineCount && firstNonWs[next] === -1) next++;
      if (next < lineCount) verbatim[next] = true;
    }
  }

  // ---- lines ----------------------------------------------------------------
  /** The newline at `offset` is inside `r`. */
  const newlineInside = (offset: number, r: Range) => r.start <= offset && offset < r.end;

  const lines: Line[] = [];
  for (let l = 0; l < lineCount; l++) {
    const s = lineStart(l);
    const e = lineEnd(l);
    lines.push({
      text: text.slice(s, e),
      depth: depth[l] ?? 0,
      verbatim: verbatim[l]! || (l > 0 && protectedRanges.some((r) => newlineInside(s - 1, r))),
      keepTrailing: protectedRanges.some((r) => newlineInside(e, r)),
    });
  }

  return { type: "root", start: 0, end: text.length, lines };
}
