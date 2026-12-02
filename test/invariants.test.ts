/**
 * Runs the formatter over real themes and checks what v1 promises:
 *
 * 1. It never rejects a template Ghost accepts.
 * 2. Formatting is idempotent: format(format(x)) === format(x).
 * 3. Only whitespace changes, so formatting can't change what a template renders.
 *
 * Corpus: Ghost's Casper and Source themes (MIT, vendored in test/corpus), plus
 * any directories listed in GHOST_HBS_CORPUS (colon-separated), e.g.
 *
 *   GHOST_HBS_CORPUS=~/Developer/my-theme npm test
 */
import { readFileSync } from "node:fs";
import { relative } from "node:path";
import { describe, expect, test } from "vitest";
import { format, hbsFiles, withoutWhitespace } from "./helpers.js";

const dirs = [
  new URL("./corpus", import.meta.url).pathname,
  ...(process.env.GHOST_HBS_CORPUS?.split(":").filter(Boolean) ?? []),
];

for (const dir of dirs) {
  describe(dir, () => {
    test.each(hbsFiles(dir).map((f) => [relative(dir, f), f]))("%s", async (_, file) => {
      const source = readFileSync(file, "utf8");
      const once = await format(source);
      expect(withoutWhitespace(once)).toBe(withoutWhitespace(source));
      expect(await format(once)).toBe(once);
    });
  });
}
