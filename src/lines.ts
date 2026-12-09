/**
 * Turns tokens into a flat list of nodes, one per source line or group of
 * lines, each with an indent depth:
 *
 * - `tag`: an opening tag alone on its line(s), which the printer lays out on
 *   one line or one attribute per line (see tag.ts)
 * - `embed`: the contents of a <style> or <script>, formatted as CSS/JS/JSON
 *   when Prettier's embedded formatting is on
 * - `line`: everything else, re-indented and otherwise kept as written
 *
 * Depth comes from a stack that tracks HTML elements and Handlebars blocks
 * together:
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

import { GTB_CRITICAL_TAG, splitTag } from "./tag.js";
import { tokenize, type Range, type Token } from "./tokenizer.js";

export interface Line {
  type: "line";
  /** Source text of the line, without the newline. */
  text: string;
  depth: number;
  /** Print exactly as written. */
  verbatim: boolean;
  /** Trailing whitespace is inside a protected range; keep it. */
  keepTrailing: boolean;
}

export interface Tag {
  type: "tag";
  depth: number;
  name: string;
  /** Attributes (and in-tag blocks), each printed as written. */
  units: string[];
  selfClosing: boolean;
  /** Whitespace after the tag that belongs to a <pre>/<textarea>. */
  trailing: string;
}

export interface Embed {
  type: "embed";
  /** Depth of the closing tag; the contents sit one level deeper. */
  depth: number;
  parser: "css" | "babel" | "json";
  content: string;
  /** The closing tag's line, trimmed. */
  closer: string;
  /** The contents and closing line as written, printed when not formatted. */
  original: string[];
}

export type Node = Line | Tag | Embed;

export interface Root {
  type: "root";
  start: number;
  end: number;
  children: Node[];
}

const SCRIPT_PARSERS: Record<string, Embed["parser"]> = {
  "": "babel",
  "text/javascript": "babel",
  "application/javascript": "babel",
  module: "babel",
  "application/json": "json",
  "application/ld+json": "json",
};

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

  // ---- nodes ----------------------------------------------------------------
  /** The newline at `offset` is inside `r`. */
  const newlineInside = (offset: number, r: Range) => r.start <= offset && offset < r.end;
  const keepTrailing = (l: number) => protectedRanges.some((r) => newlineInside(lineEnd(l), r));
  const ignored = (from: number, to: number) => verbatim.slice(from, to + 1).some(Boolean);

  const lineNode = (l: number): Line => {
    const s = lineStart(l);
    return {
      type: "line",
      text: text.slice(s, lineEnd(l)),
      depth: depth[l] ?? 0,
      verbatim: verbatim[l]! || (l > 0 && protectedRanges.some((r) => newlineInside(s - 1, r))),
      keepTrailing: keepTrailing(l),
    };
  };

  /** Nodes that replace a run of lines, keyed by their first line. */
  const spans = new Map<number, { node: Node; lastLine: number }>();

  tokens.forEach((t, index) => {
    if (t.type !== "tag-open") return;
    const startLine = lineOf(t.start);
    const endLine = lineOf(t.end - 1);
    const after = text.slice(t.end, lineEnd(endLine));

    // An opening tag that has its line(s) to itself.
    const source = text.slice(t.start, t.end);
    if (
      firstNonWs[startLine] === t.start &&
      !after.trim() &&
      !ignored(startLine, endLine) &&
      !GTB_CRITICAL_TAG.test(source)
    ) {
      const parts = splitTag(source);
      if (parts) {
        spans.set(startLine, {
          node: {
            type: "tag",
            depth: depth[startLine] ?? 0,
            ...parts,
            trailing: keepTrailing(endLine) ? after : "",
          },
          lastLine: endLine,
        });
      }
    }

    // <style>/<script> contents on their own lines, without Handlebars in them.
    const raw = tokens[index + 1];
    if ((t.name !== "style" && t.name !== "script") || raw?.type !== "raw" || after.trim()) return;
    const closeLine = lineOf(raw.end);
    if (firstNonWs[closeLine] !== raw.end || closeLine <= endLine + 1) return;
    if (ignored(startLine, closeLine)) return;

    const content = text.slice(lineStart(endLine + 1), lineStart(closeLine) - 1);
    if (!content.trim() || content.includes("{{")) return;

    const type = typeAttribute(source);
    if (type === null) return;
    const parser = t.name === "style" ? (type === "" || type === "text/css" ? "css" : undefined) : SCRIPT_PARSERS[type];
    if (!parser) return;

    const original: string[] = [];
    for (let l = endLine + 1; l <= closeLine; l++) original.push(text.slice(lineStart(l), lineEnd(l)));
    spans.set(endLine + 1, {
      node: {
        type: "embed",
        depth: depth[closeLine] ?? 0,
        parser,
        content,
        closer: original.at(-1)!.trim(),
        original,
      },
      lastLine: closeLine,
    });
  });

  const children: Node[] = [];
  const isBlank = (n: Node | undefined) => n?.type === "line" && !n.verbatim && !n.text.trim();
  for (let l = 0; l < lineCount; l++) {
    const span = spans.get(l);
    if (span) {
      children.push(span.node);
      l = span.lastLine;
      continue;
    }
    const node = lineNode(l);
    // Drop leading blank lines and collapse runs of them to one.
    if (isBlank(node) && (children.length === 0 || isBlank(children.at(-1)))) continue;
    children.push(node);
  }
  while (isBlank(children.at(-1))) children.pop();

  return { type: "root", start: 0, end: text.length, children };
}

/**
 * The lowercased `type` of a <script>/<style> tag, "" when it has none, or null
 * when it can't be told for sure (unsplittable tag, or `type` inside a block).
 */
function typeAttribute(source: string): string | null {
  const units = splitTag(source)?.units;
  if (!units) return null;
  const k = units.findIndex((u) => /^type(?:=|$)/i.test(u));
  if (k === -1) return units.some((u) => u.includes("{{") && /\btype\b/i.test(u)) ? null : "";
  const value = /^type\s*=\s*(["']?)([^"'\s>]+)\1/i.exec(units.slice(k).join(" "))?.[2];
  return value?.toLowerCase() ?? null;
}
