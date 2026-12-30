// myst-mermaid as a MyST JavaScript plugin: the same transform as plugin.py, run inside
// the MyST process.
//
// Why there are two. MyST starts an executable plugin (plugin.py) once for every page, and
// starts them all together. On a site of a few hundred pages that is hundreds of Python
// processes, each loading PyYAML and the Mermaid schema, to change the few pages that have
// a diagram. A JavaScript plugin is loaded once and its transform is a function call.
//
// This file is the source. `plugin.mjs` next to this folder is what a site loads: this
// file bundled with its one dependency (the `yaml` package), because MyST loads a plugin
// as a single .mjs file and cannot install packages for it. Rebuild with `just
// build-mermaid-plugin` after any change here; CI fails if the two are out of step.
//
// The output is the same as plugin.py's, node for node. The tests in tests/ run every case
// against both. One thing plugin.py does that this does not: it checks the merged config
// against Mermaid's JSON schema and prints a warning. It never stopped a build.
//
// License: MIT (matches the parent myst-docs-toolkit repo).
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { parse as parseYaml, stringify } from 'yaml';

// YAML 1.1, as PyYAML reads it for plugin.py: `yes`, `no`, `on` and `off` are booleans.
const parse = (text) => parseYaml(text, { version: '1.1' });

const PLUGIN_NAME = 'myst-mermaid';
const TRANSFORM_NAME = 'mermaid-dual';
const CONFIG_FILENAME = 'myst-mermaid.yml';
const PLUGIN_LEVEL_KEYS = ['dual_render', 'config_file', 'plugin'];
const HOISTED = ['identifier', 'label', 'html_id'];

const log = (message) => console.error(`[${PLUGIN_NAME}] ${message}`);
const isMap = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

// ── Config ──────────────────────────────────────────────────────────────────

// The nearest myst-mermaid.yml, looking in `startDir` and then in each folder above it.
function findConfig(startDir) {
  let current = path.resolve(startDir ?? process.cwd());
  for (;;) {
    const candidate = path.join(current, CONFIG_FILENAME);
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

// myst-mermaid.yml as one object, with the file named by `config_file` merged in below it.
export function loadConfig(startDir) {
  const configPath = findConfig(startDir);
  if (!configPath) return {};
  let config;
  try {
    config = parse(readFileSync(configPath, 'utf8')) ?? {};
  } catch (error) {
    log(`WARNING: failed to parse ${configPath}: ${error.message}`);
    return {};
  }
  log(`loaded config from ${configPath}`);
  const external = config.config_file;
  if (external) {
    const externalPath = path.join(path.dirname(configPath), external);
    if (existsSync(externalPath)) {
      try {
        const base = parse(readFileSync(externalPath, 'utf8')) ?? {};
        config = deepMerge(base, copy(config));
        log(`merged mermaid config from ${externalPath}`);
      } catch (error) {
        log(`WARNING: failed to load config_file ${externalPath}: ${error.message}`);
      }
    } else {
      log(`WARNING: config_file not found at ${externalPath}`);
    }
  }
  return config;
}

// Fills `destination` with what it lacks from `source`. Keys already there win.
function deepMerge(source, destination) {
  for (const [key, value] of Object.entries(source)) {
    if (isMap(value)) {
      if (!(key in destination)) destination[key] = {};
      deepMerge(value, destination[key]);
    } else if (!(key in destination)) {
      destination[key] = value;
    }
  }
  return destination;
}

// ── Transform ───────────────────────────────────────────────────────────────

function isMermaidNode(node) {
  const type = node.type ?? '';
  if (type === 'mermaid') return true;
  if (type === 'code' && (node.lang ?? '').trim().toLowerCase() === 'mermaid') return true;
  return type === 'mystDirective' && (node.name ?? '').trim().toLowerCase() === 'mermaid';
}

// A mermaid node carrying `mermaidConfig` as its frontmatter, in a div of class
// `wrapperClass` if one is given. Config written in the diagram itself wins.
function buildMermaidNode(original, mermaidConfig, wrapperClass) {
  const body = original.value ?? '';
  let inlineConfig = {};
  let diagramCode = body;

  if (body.trim().startsWith('---')) {
    const first = body.indexOf('---');
    const second = body.indexOf('---', first + 3);
    if (second !== -1) {
      try {
        const parsed = parse(body.slice(first + 3, second)) ?? {};
        if (isMap(parsed) && 'config' in parsed) {
          inlineConfig = parsed.config;
          diagramCode = body.slice(second + 3);
        }
      } catch {
        // Frontmatter that is not YAML: the body is left as it is.
      }
    }
  }

  const merged = copy(inlineConfig);
  deepMerge(mermaidConfig, merged);
  for (const key of PLUGIN_LEVEL_KEYS) delete merged[key];

  const yml = stringify(merged, { sortMapEntries: true, lineWidth: 0 }).trimEnd();
  const indented = yml
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n');
  const node = copy(original);
  node.type = 'mermaid';
  node.value = `---\nconfig:\n${indented}\n---\n${diagramCode.trim()}`;

  if (!wrapperClass) return node;
  return { type: 'container', kind: 'div', class: wrapperClass, children: [node] };
}

function transformNode(node, mermaidConfig, dualRender) {
  if (isMermaidNode(node)) {
    const source =
      node.type === 'mystDirective' ? { type: 'mermaid', value: node.value ?? '' } : node;
    if (!dualRender) return [buildMermaidNode(source, copy(mermaidConfig), null)];

    const light = buildMermaidNode(source, copy(mermaidConfig), 'mermaid-light');
    const dark = buildMermaidNode(source, { ...copy(mermaidConfig), theme: 'dark' }, 'mermaid-dark');
    // The label and ids move to the outer div, so a cross-reference still finds one target.
    for (const variant of [light, dark]) {
      for (const key of HOISTED) delete variant.children[0][key];
    }
    const wrapper = {
      type: 'container',
      kind: 'div',
      class: 'mermaid-dual-container',
      children: [light, dark],
    };
    for (const key of HOISTED) if (source[key]) wrapper[key] = source[key];
    return [wrapper];
  }
  if (Array.isArray(node.children)) {
    node.children = node.children.flatMap((child) => transformNode(child, mermaidConfig, dualRender));
  }
  return [node];
}

// Changes `tree` in place and returns it. `config` is myst-mermaid.yml as an object.
export function runTransform(tree, config) {
  const pluginSettings = {};
  const mermaidConfig = {};
  for (const [key, value] of Object.entries(config ?? {})) {
    (PLUGIN_LEVEL_KEYS.includes(key) ? pluginSettings : mermaidConfig)[key] = value;
  }
  const dualRender = pluginSettings.dual_render ?? true;
  if (Array.isArray(tree.children)) {
    tree.children = tree.children.flatMap((child) => transformNode(child, mermaidConfig, dualRender));
  }
  return tree;
}

// Whether a tree has any mermaid block, without building anything.
function hasMermaid(node) {
  if (isMermaidNode(node)) return true;
  return Array.isArray(node.children) && node.children.some(hasMermaid);
}

// ── MyST plugin ─────────────────────────────────────────────────────────────

let siteConfig;
const mermaidDual = {
  name: TRANSFORM_NAME,
  stage: 'document',
  plugin: () => (tree) => {
    if (!hasMermaid(tree)) return;
    // Read once for the whole build, on the first page that has a diagram.
    siteConfig ??= loadConfig();
    runTransform(tree, siteConfig);
  },
};

export default { name: PLUGIN_NAME, transforms: [mermaidDual] };

// ── Command line ────────────────────────────────────────────────────────────
// `node plugin.mjs --transform mermaid-dual [--config-dir DIR]` reads a page tree on
// stdin and writes the result on stdout, as plugin.py does. The tests use it; MyST does not.

function main(args) {
  const valueOf = (flag) => {
    const at = args.indexOf(flag);
    return at === -1 ? undefined : args[at + 1];
  };
  const transform = valueOf('--transform');
  if (!transform) {
    const spec = { name: PLUGIN_NAME, directives: [], transforms: [{ name: TRANSFORM_NAME, stage: 'document' }] };
    process.stdout.write(`${JSON.stringify(spec)}\n`);
    return;
  }
  const raw = readFileSync(0, 'utf8');
  if (transform !== TRANSFORM_NAME) {
    process.stdout.write(raw);
    return;
  }
  const config = loadConfig(valueOf('--config-dir'));
  if (!raw.trim()) return;
  try {
    process.stdout.write(JSON.stringify(runTransform(JSON.parse(raw), config)));
  } catch (error) {
    log(`ERROR during transform: ${error.message}`);
    process.exitCode = 1;
  }
}

function runAsCommand() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (runAsCommand()) main(process.argv.slice(2));
