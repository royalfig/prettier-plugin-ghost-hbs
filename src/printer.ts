import { doc, type AstPath, type Doc, type ParserOptions, type Printer } from "prettier";
import type { Root } from "./lines.js";

// literalline, unlike hardline, doesn't make Prettier trim trailing whitespace,
// which may sit inside a multi-line string or attribute value.
const { join, literalline } = doc.builders;

function print(path: AstPath<Root>, options: ParserOptions<Root>): Doc {
  const unit = options.useTabs ? "\t" : " ".repeat(options.tabWidth);
  const out: string[] = [];
  let previousBlank = true; // drops blank lines at the start of the file

  for (const line of path.node.lines) {
    if (line.verbatim) {
      out.push(line.text);
      previousBlank = false;
      continue;
    }

    const content = line.keepTrailing ? line.text.trimStart() : line.text.trim();
    if (content === "") {
      // Collapse runs of blank lines to one.
      if (!previousBlank) out.push("");
      previousBlank = true;
      continue;
    }

    out.push(unit.repeat(line.depth) + content);
    previousBlank = false;
  }

  while (out.at(-1) === "") out.pop();
  return out.length === 0 ? "" : [join(literalline, out), literalline];
}

export const printer: Printer<Root> = { print };
