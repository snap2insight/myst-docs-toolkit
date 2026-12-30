# myst-mermaid

A generic MyST plugin that pre-processes Mermaid diagrams in
the AST, optionally rendering each diagram twice (once with the
configured light theme, once forced to `theme: dark`) so the site looks
right in both light and dark mode. CSS shipped in the parent toolkit's
`css/site.css` hides the variant that doesn't match the active color
scheme.

No company branding, no organization-specific knobs — pure MyST + Mermaid.

## Install

The plugin comes in two forms that give the same result. Use one.

**`plugin.mjs` (recommended).** A MyST JavaScript plugin: MyST loads it
once and runs it inside its own process. Nothing to install.

```yaml
project:
  plugins:
    - _toolkit/plugins/myst-mermaid/plugin.mjs
```

**`plugin.py`.** A MyST executable plugin, for a site that already uses
it or wants to read and change the plugin as one Python file.

```yaml
project:
  plugins:
    - type: executable
      path: _toolkit/plugins/myst-mermaid/plugin.py
```

```bash
pip install pyyaml jsonschema
```

`jsonschema` is optional; if missing, schema validation is silently
skipped.

(If your project doesn't symlink the toolkit at `_toolkit/`, point at
wherever you've placed the `myst-mermaid/` folder.)

### Which one

MyST starts an executable plugin once for **every page** of the site, and
starts them all at the same time, whether or not the page has a diagram.
For a small site that goes unnoticed. For a site of several hundred pages
it is several hundred Python processes at once, each loading PyYAML and
the Mermaid schema. On a site of about 750 pages that was measured at
close to a minute of processor time and more than 10 GB of memory at the
peak. `plugin.mjs` has neither cost, so it is the one to use unless you
have a reason not to.

The two differ in one thing: `plugin.py` checks the merged config against
Mermaid's JSON schema and prints a warning when it does not fit (it never
stops the build). `plugin.mjs` does not check.

To move a site from `plugin.py` to `plugin.mjs`, change the entry in
`myst.yml`. `myst-mermaid.yml`, the CSS and the pages stay as they are.

## Configure

Drop a `myst-mermaid.yml` at your project root. Every key in this file
is passed to mermaid.js as a config value, EXCEPT for these two reserved
plugin-level keys:

| Key | Type | Default | Purpose |
|---|---|---|---|
| `dual_render` | bool | `true` | When true, emits light + dark variants per diagram. When false, single render. |
| `config_file` | string | — | Path to an external YAML file with mermaid config. Inline keys override file keys. |

See [`examples/myst-mermaid.example.yml`](examples/myst-mermaid.example.yml)
for a starter config.

The plugin walks parent directories from the current working directory
to find `myst-mermaid.yml`, so a config at your monorepo root applies to
nested docs sites too.

## Use

Standard MyST Mermaid syntax — both fenced code blocks and `{mermaid}`
directives are recognized:

````markdown
```mermaid
graph LR
  A --> B
  B --> C
```
````

Per-diagram overrides go in a frontmatter block at the top of the body:

````markdown
```{mermaid}
---
config:
  theme: forest
---
graph LR
  A --> B
```
````

## What gets emitted

For `dual_render: true`, each mermaid block becomes:

```html
<div class="mermaid-dual-container">
  <div class="mermaid-light"> <!-- mermaid block with light-theme config --> </div>
  <div class="mermaid-dark">  <!-- mermaid block with theme: dark forced --> </div>
</div>
```

The toolkit's `site.css` shows `.mermaid-light` and hides `.mermaid-dark`
by default, then flips them based on `html.dark` / `prefers-color-scheme:
dark`. Labels and IDs from the original mermaid node are hoisted onto
the container so cross-references still resolve.

For `dual_render: false`, you just get one mermaid block with the merged
config applied.

## CSS

Dual-render visibility, the Architects Daughter font import, light/dark
color-palette CSS variables, and a `.mermaid text` font override live at
[`css/mermaid.css`](css/mermaid.css). This file is **also mirrored into
the toolkit's `css/site.css`**, so consumers who use the toolkit's
generic stylesheet get the mermaid styling for free.

Mermaid sizes each box from the font in its **config**, then the CSS
override draws the text: name the same font in `myst-mermaid.yml`
(`fontFamily`, `themeVariables.fontFamily`, and the three
`sequence.*FontFamily` keys), or labels outgrow their boxes and are cut
off. The CSS also loads that font with the page, so the first diagram is
not measured with a fallback.

Wide diagrams: by default Mermaid shrinks each diagram to the column, so a
wide one's text becomes unreadable. Set `useMaxWidth: false` under each
diagram type you use (`flowchart`, `sequence`, `er`, `state`, `class`,
`mindmap`, …) to draw them at natural size; the CSS puts each in a box
that scrolls sideways when it is wider than the column. A `gantt` chart
takes the width it is drawn in (the window), so also pin it with
`gantt.useWidth` (the column's width).

If your site only wants the mermaid plugin's CSS (without the toolkit's
generic block-kind / button / footer rules), point your
`shared-theme.yml` at this file instead of `css/site.css`:

```yaml
site:
  options:
    style: _toolkit/plugins/myst-mermaid/css/mermaid.css
```

The dual mirroring exists because MyST's `site.options.style` only
accepts a single CSS path — a future change can replace this with an
array reference if MyST gains support.

## Files

```
myst-mermaid/
├── plugin.mjs                         — the plugin as a MyST JavaScript plugin
│                                        (generated: do not edit)
├── src/plugin.mjs                     — its source
├── build.mjs, package.json,
│   package-lock.json                  — build src/plugin.mjs into plugin.mjs
│                                        (`just build-mermaid-plugin`)
├── plugin.py                          — the plugin as a MyST executable plugin
│                                        (single Python file)
├── mermaid.schema.json                — cached Mermaid config schema
├── css/
│   └── mermaid.css                    — companion CSS (also in toolkit's site.css)
├── examples/
│   └── myst-mermaid.example.yml       — starter config to copy
└── README.md                          — this file
```

## License

MIT — matches the parent `myst-docs-toolkit` repo.
