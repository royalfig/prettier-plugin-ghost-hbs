import type { Parser, Printer, SupportLanguage } from "prettier";
import { parse, type Root } from "./lines.js";
import { printer } from "./printer.js";

export { GhostHbsSyntaxError } from "./tokenizer.js";
export type { Root, Node, Line, Tag, Embed } from "./lines.js";

export const languages: SupportLanguage[] = [
  {
    name: "Ghost Handlebars",
    parsers: ["ghost-hbs"],
    extensions: [".hbs"],
    vscodeLanguageIds: ["handlebars"],
  },
];

export const parsers: Record<string, Parser<Root>> = {
  "ghost-hbs": {
    parse: (text) => parse(text),
    astFormat: "ghost-hbs",
    locStart: (node) => node.start,
    locEnd: (node) => node.end,
  },
};

export const printers: Record<string, Printer> = {
  "ghost-hbs": printer,
};
