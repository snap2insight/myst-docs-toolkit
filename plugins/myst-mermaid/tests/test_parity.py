"""
plugin.mjs must give what plugin.py gives.

Each case here is a page tree and a myst-mermaid.yml. Both forms of the plugin
transform it, and the two results must be the same tree.

"The same" allows one thing: the YAML frontmatter the plugin writes into a
diagram may be laid out differently (PyYAML and the JavaScript `yaml` package
quote and wrap in their own ways). So a diagram's text is compared as what it
means: the frontmatter parsed, plus the diagram code.

Run:
  pytest plugins/myst-mermaid/tests/test_parity.py
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

from implementations import JAVASCRIPT, PYTHON

pytestmark = pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")

DIAGRAM = "graph LR\n  A[Start] --> B{Choice}\n  B -->|yes| C[Done]"

# A config with the kinds of value a real site has: nested maps, a quoted font
# list, numbers, booleans in YAML 1.1 spelling, a list.
RICH_CONFIG = """\
dual_render: true
theme: neutral
fontFamily: "'Example Hand', cursive"
themeVariables:
  fontFamily: "'Example Hand', cursive"
  fontSize: "14px"
  primaryColor: '#1f2937'
flowchart:
  useMaxWidth: false
  curve: basis
sequence:
  useMaxWidth: no
  mirrorActors: yes
  actorMargin: 50
gantt:
  useWidth: 690
  leftPadding: 150
logLevel: fatal
darkMode: false
markdownAutoWrap: true
secure: [secure, securityLevel]
"""

INLINE = """\
---
config:
  theme: forest
  flowchart:
    curve: linear
---
""" + DIAGRAM

INLINE_WITH_TITLE = """\
---
title: A titled diagram
config:
  look: handDrawn
---
""" + DIAGRAM


def code(value, **extra):
    return {"type": "code", "lang": "mermaid", "value": value, **extra}


def root(*children):
    return {"type": "root", "children": list(children)}


TREES = {
    "code block": root(code(DIAGRAM)),
    "mermaid node": root({"type": "mermaid", "value": DIAGRAM}),
    "directive": root({"type": "mystDirective", "name": "mermaid", "value": DIAGRAM, "args": "x"}),
    "language in capitals": root({"type": "code", "lang": " Mermaid ", "value": DIAGRAM}),
    "labelled": root(code(DIAGRAM, identifier="fig-flow", label="fig-flow", html_id="fig-flow")),
    "extra attributes kept": root(code(DIAGRAM, position={"start": {"line": 3}}, key="abc", meta=None)),
    "inline config": root(code(INLINE)),
    "inline config with a title": root(code(INLINE_WITH_TITLE)),
    "frontmatter that is not config": root(code("---\ntitle: Only a title\n---\n" + DIAGRAM)),
    "frontmatter that is not YAML": root(code("---\n: : [\n---\n" + DIAGRAM)),
    "one dash line only": root(code("---\n" + DIAGRAM)),
    "space around the code": root(code("\n\n" + DIAGRAM + "\n\n")),
    "empty diagram": root(code("")),
    "plugin key written in a diagram": root(code("---\nconfig:\n  dual_render: false\n  theme: base\n---\n" + DIAGRAM)),
    "nested": root(
        {"type": "section", "children": [
            {"type": "heading", "children": [{"type": "text", "value": "Title"}]},
            {"type": "list", "children": [{"type": "listItem", "children": [code(DIAGRAM)]}]},
            code(INLINE),
        ]},
    ),
    "several, with other content": root(
        {"type": "paragraph", "children": [{"type": "text", "value": "mermaid is mentioned here"}]},
        code(DIAGRAM),
        {"type": "code", "lang": "python", "value": "print('mermaid')"},
        {"type": "mermaid", "value": "sequenceDiagram\n  A->>B: hello"},
    ),
    "no diagram": root({"type": "paragraph", "children": [{"type": "text", "value": "Nothing here"}]}),
    "no children": {"type": "root"},
}

CONFIGS = {
    "no config file": None,
    "empty config file": "",
    "rich config": RICH_CONFIG,
    "single render": "dual_render: false\ntheme: forest\n",
    "light theme set to dark": "theme: dark\n",
    "plugin keys only": "dual_render: true\nplugin:\n  future: 1\n",
}


def run(command, tree, config_dir):
    proc = subprocess.run(
        [*command, "--transform", "mermaid-dual", "--config-dir", str(config_dir)],
        input=json.dumps(tree),
        capture_output=True,
        text=True,
        cwd=str(config_dir),
    )
    assert proc.returncode == 0, proc.stderr
    return json.loads(proc.stdout)


def meaning(node):
    """The tree with each diagram's text replaced by what it means."""
    if isinstance(node, list):
        return [meaning(item) for item in node]
    if not isinstance(node, dict):
        return node
    out = {key: meaning(value) for key, value in node.items()}
    if node.get("type") == "mermaid":
        value = node["value"]
        assert value.startswith("---\nconfig:\n"), value
        _, front, diagram = value.split("---", 2)
        out["value"] = {"frontmatter": yaml.safe_load(front), "diagram": diagram}
    return out


@pytest.mark.parametrize("config_name", CONFIGS)
@pytest.mark.parametrize("tree_name", TREES)
def test_same_result(tree_name, config_name, tmp_path):
    config = CONFIGS[config_name]
    if config is not None:
        (tmp_path / "myst-mermaid.yml").write_text(config)
    tree = TREES[tree_name]
    expected = run(PYTHON, tree, tmp_path)
    actual = run(JAVASCRIPT, tree, tmp_path)
    assert meaning(actual) == meaning(expected)


def test_same_result_with_config_file(tmp_path):
    (tmp_path / "myst-mermaid.yml").write_text("config_file: shared/mermaid.yml\ntheme: forest\n")
    (tmp_path / "shared").mkdir()
    (tmp_path / "shared" / "mermaid.yml").write_text("theme: base\nflowchart:\n  curve: step\n")
    tree = TREES["inline config"]
    expected = run(PYTHON, tree, tmp_path)
    actual = run(JAVASCRIPT, tree, tmp_path)
    assert meaning(actual) == meaning(expected)
    light = meaning(actual)["children"][0]["children"][0]["children"][0]["value"]["frontmatter"]["config"]
    assert light == {"theme": "forest", "flowchart": {"curve": "linear"}}


def test_config_is_found_in_a_folder_above(tmp_path):
    (tmp_path / "myst-mermaid.yml").write_text("theme: forest\n")
    below = tmp_path / "docs" / "site"
    below.mkdir(parents=True)
    tree = TREES["code block"]
    assert meaning(run(JAVASCRIPT, tree, below)) == meaning(run(PYTHON, tree, below))


def test_bundle_is_built_from_the_source(tmp_path):
    """plugin.mjs is generated. This catches a source edit that was not rebuilt."""
    plugin_dir = Path(__file__).resolve().parents[1]
    if not (plugin_dir / "node_modules" / "esbuild").exists():
        pytest.skip("build dependencies not installed (just build-mermaid-plugin installs them)")
    fresh = tmp_path / "plugin.mjs"
    subprocess.run(["node", "build.mjs", str(fresh)], cwd=plugin_dir, check=True)
    assert fresh.read_text() == (plugin_dir / "plugin.mjs").read_text(), (
        "plugin.mjs is out of date: run `just build-mermaid-plugin` and commit the result"
    )
