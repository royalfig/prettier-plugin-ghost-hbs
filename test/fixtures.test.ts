/**
 * One fixture per edge case: test/fixtures/<name>.hbs is the input, and the
 * formatted result is snapshotted to test/fixtures/__output__/<name>.hbs.
 * Review new snapshots by eye; update them with `vitest -u`.
 */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { format, withoutWhitespace } from "./helpers.js";

const dir = new URL("./fixtures/", import.meta.url);
const names = readdirSync(dir).filter((f) => f.endsWith(".hbs"));

describe("fixtures", () => {
  test.each(names)("%s", async (name) => {
    const source = readFileSync(new URL(name, dir), "utf8");
    const out = await format(source);
    await expect(out).toMatchFileSnapshot(`./fixtures/__output__/${name}`);
    expect(await format(out)).toBe(out);

    const layoutOnly = await format(source, { embeddedLanguageFormatting: "off" });
    expect(withoutWhitespace(layoutOnly)).toBe(withoutWhitespace(source));
  });
});

test("errors point at the problem", async () => {
  await expect(format('<div class="a">\n  {{#if x}\n</div>\n')).rejects.toThrow(/Unclosed Handlebars expression \(2:3\)/);
});

test("bracketSameLine", async () => {
  const tag = '<div class="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" data-id="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb">\n</div>\n';
  expect(await format(tag, { bracketSameLine: true })).toBe(
    '<div\n  class="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"\n  data-id="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb">\n</div>\n',
  );
});

test("printWidth", async () => {
  const tag = '<a class="btn" href="/">x</a>\n<div class="card" data-id="1">\n</div>\n';
  expect(await format(tag, { printWidth: 20 })).toBe(
    '<a class="btn" href="/">x</a>\n<div\n  class="card"\n  data-id="1"\n>\n</div>\n',
  );
});

test("embedded formatting can be turned off", async () => {
  const source = "<style>\n.a{color:red}\n</style>\n";
  expect(await format(source, { embeddedLanguageFormatting: "off" })).toBe(source);
  expect(await format(source)).toBe("<style>\n  .a {\n    color: red;\n  }\n</style>\n");
});

test("tabs", async () => {
  expect(await format("<ul>\n<li>a</li>\n</ul>\n", { useTabs: true })).toBe("<ul>\n\t<li>a</li>\n</ul>\n");
});
