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
    expect(withoutWhitespace(out)).toBe(withoutWhitespace(source));
    expect(await format(out)).toBe(out);
  });
});

test("errors point at the problem", async () => {
  await expect(format('<div class="a">\n  {{#if x}\n</div>\n')).rejects.toThrow(/Unclosed Handlebars expression \(2:3\)/);
});

test("tabs", async () => {
  expect(await format("<ul>\n<li>a</li>\n</ul>\n", { useTabs: true })).toBe("<ul>\n\t<li>a</li>\n</ul>\n");
});
