import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { format as prettierFormat, type Options } from "prettier";
import * as plugin from "../src/index.js";

export function format(source: string, options: Options = {}): Promise<string> {
  return prettierFormat(source, { parser: "ghost-hbs", plugins: [plugin], ...options });
}

/** Every .hbs file under `dir`, skipping node_modules. */
export function hbsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return hbsFiles(path);
    return name.endsWith(".hbs") ? [path] : [];
  });
}

export const withoutWhitespace = (s: string) => s.replace(/\s+/g, "");
