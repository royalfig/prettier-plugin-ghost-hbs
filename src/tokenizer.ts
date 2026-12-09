/**
 * Splits a Ghost Handlebars template into HTML and Handlebars tokens in one pass.
 *
 * The rule that makes this work where HTML parsers and Glimmer fail: a mustache
 * is always read as one opaque token, wherever it appears — in text, between
 * attributes, or inside a quoted attribute value. So:
 *
 *   href="{{asset "built/x.css"}}"          inner quotes don't end the attribute
 *   <article {{#unless a}}hidden{{/unless}}>  a block inside a tag is part of the tag
 *   {{> "sidebar"}}                         a partial is just another mustache
 *
 * The tokenizer also records "protected" ranges (string literals, attribute
 * values, comments, <pre>/<script>/<style>/<textarea> bodies) where whitespace
 * is significant and the formatter must not touch it.
 */

export interface Range {
  start: number;
  /** Exclusive. */
  end: number;
}

export type MustacheKind =
  | "comment" //     {{! … }}  {{!-- … --}}
  | "layout" //      {{!< default}}
  | "partial" //     {{> "name" key=value}}
  | "block-open" //  {{#if}} {{#> partial}} {{^inverse}} {{{{raw}}}}
  | "else" //        {{else}} {{else match …}} {{^}}
  | "block-close" // {{/if}}
  | "expr"; //       {{title}} {{{body}}}

export type Token =
  | (Range & { type: "doctype" | "html-comment" | "text" | "raw" })
  | (Range & { type: "mustache"; kind: MustacheKind })
  | (Range & { type: "tag-open"; name: string; selfClosing: boolean })
  | (Range & { type: "tag-close"; name: string });

export interface TokenizeResult {
  tokens: Token[];
  protectedRanges: Range[];
}

/** Elements whose contents are kept exactly as written. */
export const RAW_ELEMENTS = new Set(["script", "style", "pre", "textarea"]);

/** Prettier prints `loc` as a code frame, so errors point at the problem. */
export class GhostHbsSyntaxError extends SyntaxError {
  loc: { start: { line: number; column: number } };

  constructor(message: string, text: string, index: number) {
    const before = text.slice(0, index);
    const line = before.split("\n").length;
    const column = index - before.lastIndexOf("\n");
    super(`${message} (${line}:${column})`);
    this.loc = { start: { line, column } };
  }
}

export function classifyMustache(src: string): MustacheKind {
  // {{{{raw}}}} … {{{{/raw}}}}: Handlebars raw blocks
  if (src.startsWith("{{{{")) return src.startsWith("{{{{/") ? "block-close" : "block-open";

  const body = src.replace(/^\{+~?\s*/, "");
  if (body.startsWith("!<")) return "layout";
  if (body.startsWith("!")) return "comment";
  if (body.startsWith(">")) return "partial";
  if (/^else\b/.test(body) || /^\^\s*~?\}/.test(body)) return "else";
  if (/^[#^]/.test(body)) return "block-open";
  if (body.startsWith("/")) return "block-close";
  return "expr";
}

/**
 * Index just past the mustache that starts at `at`. String literals inside it
 * (and whole comments) are appended to `protectedRanges` when given.
 * Throws GhostHbsSyntaxError if the mustache is unclosed.
 */
export function scanMustache(text: string, at: number, protectedRanges?: Range[]): number {
  let open = 0;
  while (text[at + open] === "{") open++;
  const inner = at + open + (text[at + open] === "~" ? 1 : 0);

  // Comments end at the first closer; their contents may hold quotes or braces.
  if (text[inner] === "!") {
    const closer = text.startsWith("!--", inner) ? /--~?\}\}/g : /\}\}/g;
    closer.lastIndex = inner;
    const match = closer.exec(text);
    if (!match) throw new GhostHbsSyntaxError("Unclosed Handlebars comment", text, at);
    const end = match.index + match[0].length;
    protectedRanges?.push({ start: at, end });
    return end;
  }

  const close = "}".repeat(open);
  let i = at + open;
  while (i < text.length) {
    if (text.startsWith(close, i)) return i + close.length;
    const c = text[i];
    if (c === '"' || c === "'") {
      const endQuote = text.indexOf(c, i + 1);
      if (endQuote === -1) throw new GhostHbsSyntaxError("Unclosed string in Handlebars expression", text, i);
      protectedRanges?.push({ start: i + 1, end: endQuote });
      i = endQuote + 1;
      continue;
    }
    i++;
  }
  throw new GhostHbsSyntaxError("Unclosed Handlebars expression", text, at);
}

const TAG_NAME = /[a-zA-Z][\w:-]*/y;

export function tokenize(text: string): TokenizeResult {
  const tokens: Token[] = [];
  const protectedRanges: Range[] = [];
  const fail = (message: string, index: number): never => {
    throw new GhostHbsSyntaxError(message, text, index);
  };

  const tagName = (at: number): string => {
    TAG_NAME.lastIndex = at;
    return (TAG_NAME.exec(text)?.[0] ?? "").toLowerCase();
  };

  const readMustache = (at: number): number => scanMustache(text, at, protectedRanges);

  /** Index just past the `<tag …>` that starts at `at`. Quotes and mustaches inside are opaque. */
  const readTag = (at: number): number => {
    let i = at + 1;
    let quote: string | null = null;
    let quoteStart = 0;
    while (i < text.length) {
      if (text.startsWith("{{", i)) {
        i = readMustache(i);
        continue;
      }
      const c = text[i];
      if (quote) {
        if (c === quote) {
          protectedRanges.push({ start: quoteStart, end: i });
          quote = null;
        }
      } else if (c === '"' || c === "'") {
        quote = c;
        quoteStart = i + 1;
      } else if (c === ">") {
        return i + 1;
      }
      i++;
    }
    return fail(`Unclosed <${tagName(at + 1)}> tag`, at);
  };

  let i = 0;
  while (i < text.length) {
    const start = i;

    if (text.startsWith("{{", i)) {
      i = readMustache(i);
      tokens.push({ type: "mustache", kind: classifyMustache(text.slice(start, i)), start, end: i });
    } else if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      if (close === -1) fail("Unclosed HTML comment", i);
      i = close + 3;
      tokens.push({ type: "html-comment", start, end: i });
      protectedRanges.push({ start, end: i });
    } else if (/^<!doctype/i.test(text.slice(i, i + 9))) {
      i = readTag(i);
      tokens.push({ type: "doctype", start, end: i });
    } else if (/^<\/[a-zA-Z]/.test(text.slice(i, i + 3))) {
      i = readTag(i);
      tokens.push({ type: "tag-close", name: tagName(start + 2), start, end: i });
    } else if (/^<[a-zA-Z]/.test(text.slice(i, i + 2))) {
      i = readTag(i);
      const name = tagName(start + 1);
      tokens.push({ type: "tag-open", name, selfClosing: text[i - 2] === "/", start, end: i });

      if (RAW_ELEMENTS.has(name) && text[i - 2] !== "/") {
        const close = text.toLowerCase().indexOf(`</${name}`, i);
        if (close === -1) fail(`Unclosed <${name}> element`, start);
        if (close > i) {
          tokens.push({ type: "raw", start: i, end: close });
          protectedRanges.push({ start: i, end: close });
        }
        i = close;
      }
    } else {
      // Text runs until the next tag, comment, doctype or mustache.
      i++;
      while (i < text.length && !/^(?:<[a-zA-Z/!]|\{\{)/.test(text.slice(i, i + 2))) i++;
      tokens.push({ type: "text", start, end: i });
    }
  }

  return { tokens, protectedRanges };
}
