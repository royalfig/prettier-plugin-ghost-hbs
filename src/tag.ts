/**
 * Splits an opening tag into its name and attribute "units" so the printer can
 * lay it out on one line or one attribute per line.
 *
 * A unit is a run of text between whitespace that is outside quotes,
 * mustaches and in-tag blocks. A block keeps everything inside it together:
 *
 *   <video {{#if active}}autoplay preload="auto"{{else}}preload="none"{{/if}} muted>
 *          └──────────────────────── one unit ────────────────────────────┘ └unit┘
 *
 * Splitting and joining only ever happens at that whitespace, so the
 * formatted tag differs from the original in whitespace alone. When a tag
 * can't be split safely, this returns null and the tag is left as written.
 */

import { classifyMustache, scanMustache } from "./tokenizer.js";

export interface TagParts {
  name: string;
  units: string[];
  selfClosing: boolean;
}

/**
 * gtb inlines critical CSS/JS only when these tags match exactly, so they're
 * never re-laid-out. https://github.com/royalfig/ghost-theme-dev
 */
export const GTB_CRITICAL_TAG = /\{\{asset\s+["']built\/(?:css|js)\/critical\//;

export function splitTag(source: string): TagParts | null {
  const nameMatch = /^<([a-zA-Z][\w:-]*)/.exec(source);
  if (!nameMatch || !source.endsWith(">")) return null;

  const body = source.slice(nameMatch[0].length, -1);
  // A name that runs into a mustache (`<h{{level}}>`) can't be split from it.
  if (body && !/^[ \t\n\r\f/]/.test(body)) return null;
  const units: string[] = [];
  let unitStart = -1;
  let blockDepth = 0;

  const flush = (end: number) => {
    if (unitStart !== -1) units.push(body.slice(unitStart, end));
    unitStart = -1;
  };

  try {
    let i = 0;
    while (i < body.length) {
      const c = body[i]!;
      // HTML separates attributes on ASCII whitespace only, not NBSP etc.
      if (/[ \t\n\r\f]/.test(c) && blockDepth === 0) {
        flush(i);
        i++;
        continue;
      }
      if (unitStart === -1) unitStart = i;

      if (body.startsWith("{{", i)) {
        const end = scanMustache(body, i);
        const kind = classifyMustache(body.slice(i, end));
        if (kind === "block-open") blockDepth++;
        else if (kind === "block-close") blockDepth--;
        i = end;
      } else if (c === '"' || c === "'") {
        // Attribute value: mustaches inside may contain the same quote character.
        let j = i + 1;
        while (j < body.length && body[j] !== c) {
          j = body.startsWith("{{", j) ? scanMustache(body, j) : j + 1;
        }
        if (j >= body.length) return null;
        i = j + 1;
      } else {
        i++;
      }
    }
  } catch {
    return null;
  }
  flush(body.length);
  if (blockDepth !== 0) return null;

  // `/>`: separate (`a="b" />`) or attached to a quoted value (`a="b"/>`).
  // Attached to anything else (`href=/x/>`, `{{attrs}}/>`) the slash may be
  // part of a value, so leave the tag alone.
  let selfClosing = false;
  const last = units.at(-1);
  if (last === "/") {
    units.pop();
    selfClosing = true;
  } else if (last?.endsWith("/")) {
    if (!/["']\/$/.test(last)) return null;
    units[units.length - 1] = last.slice(0, -1);
    selfClosing = true;
  }

  return { name: nameMatch[1]!, units, selfClosing };
}
