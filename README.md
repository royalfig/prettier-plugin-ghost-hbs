# prettier-plugin-ghost-hbs

A Prettier plugin for [Ghost](https://ghost.org) theme templates (`.hbs`).

Prettier's built-in Handlebars support uses Glimmer, Ember's stricter dialect,
which rejects or damages ordinary Ghost templates:

| Ghost pattern | Glimmer |
| --- | --- |
| `{{> "partial"}}` | ✘ "Handlebars partials are not supported" |
| `<article {{#unless active}}hidden{{/unless}}>` | ✘ "A block may only be used inside an HTML element" |
| `{{#if url}}<a href="{{url}}">{{else}}<span>{{/if}}` | ✘ "Unclosed element" |
| `<!DOCTYPE html>` | silently removed |
| `href="{{asset "built/x.css"}}"` | rewritten to `'built/x.css'` |

This plugin reads HTML and Handlebars in one pass and treats every mustache as a
single unit, so it handles all of these.

## What it does (v0.1)

It re-indents. It keeps your line breaks and changes nothing but whitespace:

- indents by HTML element and Handlebars block nesting, with `{{else}}` lined up
  with its `{{#if}}`
- strips trailing whitespace, collapses runs of blank lines, ends with one newline
- leaves alone anything where whitespace matters: string literals, attribute
  values, comments, and `<pre>`, `<script>`, `<style>` and `<textarea>` contents

It doesn't wrap long lines, reorder attributes or change quotes. It won't rewrite
the exact tags that build tools such as [gtb](https://github.com/royalfig/ghost-theme-dev)
look for when they inline critical assets.

**Guarantee:** the output differs from the input only in whitespace, outside the
places listed above. This is checked against every template in Ghost's Casper and
Source themes.

## Install

```sh
npm install --save-dev prettier prettier-plugin-ghost-hbs
```

```json
// .prettierrc
{ "plugins": ["prettier-plugin-ghost-hbs"] }
```

`.hbs` files then use the `ghost-hbs` parser automatically. If another plugin also
claims `.hbs`, set it explicitly:

```json
{ "overrides": [{ "files": "*.hbs", "options": { "parser": "ghost-hbs" } }] }
```

Uses Prettier's `tabWidth` and `useTabs`.

## Opting out

```hbs
{{! prettier-ignore }}
<div>   this line is kept as written   </div>

{{! prettier-ignore-start }}
  ...everything here is kept as written...
{{! prettier-ignore-end }}
```

HTML comments (`<!-- prettier-ignore -->`) work too.

## How it works

- `src/tokenizer.ts`: splits the template into HTML and Handlebars tokens, and
  records the ranges where whitespace is significant.
- `src/lines.ts`: computes each line's indent from a stack of open elements and
  blocks. Where `{{#if}}` and `{{else}}` open different elements, the branches are
  reconciled. If the branches can't be reconciled, the depth after the block is
  left unchanged instead of guessed.
- `src/printer.ts`: prints the lines.

## Development

```sh
pnpm install
pnpm test          # fixtures + corpus invariants
pnpm typecheck
pnpm build
```

Fixtures live in `test/fixtures/*.hbs`. Their formatted output is snapshotted to
`test/fixtures/__output__/` (update with `pnpm vitest -u`, then review by eye).

To run the invariants (no errors, idempotent, whitespace-only) over your own
themes:

```sh
GHOST_HBS_CORPUS=~/path/to/theme:~/path/to/other-theme pnpm test
```

`test/corpus/` holds templates from Ghost's
[Casper](https://github.com/TryGhost/Casper) and
[Source](https://github.com/TryGhost/Source) themes, © Ghost Foundation, MIT
licensed. See the `LICENSE` file in each folder.

## License

MIT
