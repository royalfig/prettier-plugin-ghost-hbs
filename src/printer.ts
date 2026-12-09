import { doc, type AstPath, type Doc, type Options, type ParserOptions, type Printer } from "prettier";
import type { Embed, Node, Root, Tag } from "./lines.js";

// literalline, unlike hardline, doesn't make Prettier trim trailing whitespace,
// which may sit inside a multi-line string or attribute value.
const { align, group, indent, join, line, literalline, softline } = doc.builders;
const { replaceEndOfLine } = doc.utils;

type AnyNode = Root | Node;

const indentation = (depth: number, options: Options) =>
  (options.useTabs ? "\t" : " ".repeat(options.tabWidth ?? 2)).repeat(depth);

/** Prints `content` at `depth`, with any line breaks inside it indented to match. */
const atDepth = (depth: number, options: Options, content: Doc): Doc => {
  const prefix = indentation(depth, options);
  return prefix ? [prefix, align(prefix, content)] : content;
};

function printTag(node: Tag, options: ParserOptions<AnyNode>): Doc {
  const { name, units, selfClosing } = node;
  if (units.length === 0) return `<${name}${selfClosing ? " />" : ">"}`;

  // A unit with a line break (a multi-line srcset, say) keeps it as written.
  const attributes = units.map((unit) => (unit.includes("\n") ? replaceEndOfLine(unit, literalline) : unit));
  const close = selfClosing
    ? options.bracketSameLine ? " />" : [line, "/>"]
    : options.bracketSameLine ? ">" : [softline, ">"];

  return group([`<${name}`, indent([line, join(line, attributes)]), close]);
}

function print(path: AstPath<AnyNode>, options: ParserOptions<AnyNode>, print: (path: AstPath<AnyNode>) => Doc): Doc {
  const node = path.node;
  switch (node.type) {
    case "root": {
      if (node.children.length === 0) return "";
      return [join(literalline, (path as AstPath<Root>).map(print as never, "children")), literalline];
    }
    case "line": {
      if (node.verbatim) return node.text;
      const content = node.keepTrailing ? node.text.trimStart() : node.text.trim();
      return content && indentation(node.depth, options) + content;
    }
    case "tag":
      return [atDepth(node.depth, options, printTag(node, options)), node.trailing];
    case "embed":
      // Embedded formatting is off or failed: keep the contents as written.
      return join(literalline, node.original);
  }
}

const embed: Printer<AnyNode>["embed"] = (path) => {
  const node = path.node;
  if (node.type !== "embed") return null;
  return async (textToDoc, _print, _path, options) => {
    const formatted = await textToDoc((node as Embed).content, { parser: node.parser });
    return [
      atDepth(node.depth + 1, options, formatted),
      literalline,
      indentation(node.depth, options) + node.closer,
    ];
  };
};

export const printer: Printer<AnyNode> = {
  print,
  embed,
  getVisitorKeys: (node) => (node.type === "root" ? ["children"] : []),
};
