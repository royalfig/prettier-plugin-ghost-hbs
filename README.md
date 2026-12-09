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

## What it does

- **Indents** by HTML element and Handlebars block nesting, with `{{else}}` lined
  up with its `{{#if}}`. Your line breaks are kept.
- **Lays out opening tags** that sit on their own line(s): on one line when it fits
  `printWidth`, otherwise one attribute per line. In-tag blocks such as
  `{{#if active}}autoplay{{/if}}` stay together.
- **Formats `<style>` and `<script>` contents** with Prettier's CSS, JavaScript and
  JSON printers, when they contain no Handlebars.
- Strips trailing whitespace, collapses runs of blank lines, ends with one newline.

It leaves alone anything where whitespace matters or a change could alter output:
string literals, attribute values, comments, `<pre>` and `<textarea>` contents,
scripts and styles that contain `{{…}}` or have an unknown `type`, and tags whose
last attribute ends in an unquoted `/`. It also never re-lays-out the exact tags
[gtb](https://github.com/royalfig/ghost-theme-dev) looks for when it inlines
critical assets (`{{asset "built/css/critical/…"}}`).

It doesn't yet wrap tags that share a line with other content
(`<a href="…">{{title}}</a>`), long mustaches, or text.

**Guarantee:** outside `<style>`/`<script>` contents, the output differs from the
input only in whitespace. This is checked against every template in Ghost's Casper
and Source themes. Set `embeddedLanguageFormatting: "off"` to apply the guarantee
everywhere.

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

Respects Prettier's `printWidth`, `tabWidth`, `useTabs`, `bracketSameLine` and
`embeddedLanguageFormatting` options.

## Usage

Format every template in a theme:

```sh
npx prettier --write "**/*.hbs"
```

Check formatting without writing (for CI):

```sh
npx prettier --check "**/*.hbs"
```

Or add scripts to your theme's `package.json`:

```json
{
  "scripts": {
    "format": "prettier --write \"**/*.hbs\"",
    "format:check": "prettier --check \"**/*.hbs\""
  }
}
```

Add a `.prettierignore` for anything you don't want touched, such as built assets:

```
assets/built
node_modules
```

### Editors

Editor integrations that use your project's local Prettier pick the plugin up
from `.prettierrc`. In VS Code, install the
[Prettier extension](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)
and make sure it formats Handlebars:

```json
// .vscode/settings.json
{
  "[handlebars]": { "editor.defaultFormatter": "esbenp.prettier-vscode" },
  "prettier.documentSelectors": ["**/*.hbs"]
}
```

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
  blocks, and groups lines into nodes (lines, tags, embedded CSS/JS). Where
  `{{#if}}` and `{{else}}` open different elements, the branches are reconciled.
  If the branches can't be reconciled, the depth after the block is left
  unchanged instead of guessed.
- `src/tag.ts`: splits an opening tag into attributes at whitespace outside
  quotes, mustaches and in-tag blocks.
- `src/printer.ts`: prints the nodes, and hands `<style>`/`<script>` contents to
  Prettier's own printers.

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

## Releasing

Publishing runs from GitHub Actions with
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm
token is stored anywhere.

### First release (one time)

A trusted publisher can only be added to a package that already exists, so the
first version is published by hand:

1. `npm login`
2. `pnpm publish` (runs `prepublishOnly`: typecheck, test, build)
3. On npmjs.com, open the package's **Settings → Trusted publishing**, choose
   **GitHub Actions**, and enter:
   - Organization or user: `royalfig`
   - Repository: `prettier-plugin-ghost-hbs`
   - Workflow filename: `publish.yml`
   - Allowed actions: allow `npm publish`
4. Optional: under **Publishing access**, require 2FA and disallow tokens.

### Later releases

1. Bump `version` in `package.json` (e.g. `npm version patch --no-git-tag-version`)
   and commit.
2. `git tag -a v<version> -m v<version> && git push --follow-tags`

`publish.yml` checks the tag matches `package.json`, then typechecks, tests,
builds and publishes with provenance.

## License

MIT
