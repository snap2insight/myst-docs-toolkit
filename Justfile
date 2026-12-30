# myst-docs-toolkit — task automation.
#
# Same recipes run locally and in CI. Run `just` (no args) to list them.
# Install just: https://github.com/casey/just#installation
# Install uv:   https://docs.astral.sh/uv/getting-started/installation/
#
# Layout assumptions:
#   - Toolkit code at the repo root (templates/, plugins/, css/, parts/, bin/)
#   - Dogfood docs site at docs/  (its own myst.yml + toc.yml + _build/)
#   - Python venv at .venv/       (uv-managed; gitignored)

# ── Vars ──────────────────────────────────────────────────────────────────
root          := justfile_directory()
venv          := root + "/.venv"
venv_bin      := venv + "/bin"
python        := venv_bin + "/python"
pytest        := venv_bin + "/pytest"
requirements  := root + "/requirements.txt"

# ── Default ───────────────────────────────────────────────────────────────

# Show the available recipes.
default:
    @just --list --unsorted

# ── Setup ─────────────────────────────────────────────────────────────────

# Bootstrap: Python venv (uv) + npm-global mystmd. Run once after clone.
setup: venv python-deps node-deps
    @echo ""
    @echo "✅ Setup complete. Try: just docs-dev"

# Create a uv-managed Python virtualenv at .venv/. Idempotent — no-op
# if the venv already exists (other recipes may declare this as a prereq
# multiple times within the same `just` invocation).
venv:
    @command -v uv >/dev/null || { echo "❌ Install uv first: curl -LsSf https://astral.sh/uv/install.sh | sh"; exit 1; }
    @test -d {{venv}} || uv venv {{venv}}

# Install Python dependencies from requirements.txt into the venv.
python-deps: venv
    uv pip install --python {{python}} -r {{requirements}}

# mystmd is pinned, so that a build fails because of a change here and not
# because a new mystmd came out that day. Raise it on purpose; the docs
# workflow's npm cache is keyed on this file, so a new pin is installed fresh.
MYST_VERSION := "1.15.0"

# Install mystmd globally via npm, at the pinned version. On your machine an
# existing install of another version is left alone and only reported: changing
# someone's global tools is not this recipe's call. In CI it is replaced.
node-deps:
    #!/usr/bin/env bash
    set -euo pipefail
    want="{{MYST_VERSION}}"
    if ! command -v myst >/dev/null 2>&1; then
        npm install -g "mystmd@${want}"
    else
        have=$(myst --version 2>/dev/null | head -1 | tr -d 'v ')
        if [ "$have" != "$want" ] && [ -n "${CI:-}" ]; then
            # In CI the install is ours (it can come from an older cache): make it the pin.
            npm install -g "mystmd@${want}"
        elif [ "$have" != "$want" ]; then
            echo "note: myst ${have} is installed; this repo pins ${want} (what CI builds with)."
            echo "      To match exactly:  npm install -g mystmd@${want}"
        fi
    fi

# ── Docs (dogfood site at docs/) ──────────────────────────────────────────

# Build the toolkit's docs site. Reads BASE_URL env (defaults to empty).
docs:
    cd docs && BASE_URL="${BASE_URL:-}" myst build --html
    @echo "✅ Built docs/_build/html/"

# Live dev server for the docs site (hot reload).
docs-dev:
    cd docs && myst start

# Static-serve the built docs at :8000. Matches what GH Pages will serve.
# (Crucial debug tool: `myst start` is a dev-server with different routing.)
docs-preview: docs
    @echo "Serving docs/_build/html at http://localhost:8000 — Ctrl+C to stop"
    cd docs/_build/html && python3 -m http.server 8000

# Wipe docs build output.
docs-clean:
    rm -rf docs/_build

# Update last-updated dates in frontmatter from git history (wraps
# bin/update-dates.py). Run before `just docs` to refresh `{{ date }}`
# substitutions in docs/.
update-dates: python-deps
    cd docs && {{python}} ../bin/update-dates.py

# ── CSS ───────────────────────────────────────────────────────────────────

# Compose css/site.css from sources (wraps bin/build-css.sh).
build-css:
    ./bin/build-css.sh

# ── Plugins ───────────────────────────────────────────────────────────────

# Rebuild plugins/myst-mermaid/plugin.mjs from src/plugin.mjs. Run after any
# change to the source and commit the result: sites load the built file.
# `npm ci` installs the two build-time packages (esbuild, yaml) at the versions
# in package-lock.json, so the same source gives the same file everywhere.
build-mermaid-plugin:
    cd plugins/myst-mermaid && npm ci --no-audit --no-fund && node build.mjs

# Fail if plugin.mjs is not what the source builds into. Used by CI.
check-mermaid-plugin: build-mermaid-plugin
    git diff --exit-code -- plugins/myst-mermaid/plugin.mjs

# ── Sync (vendor toolkit into a downstream docs site) ─────────────────────

# Copy toolkit assets into a downstream site (wraps bin/sync.sh).
#   just sync ../enterprise-knowledge-architecture
sync target:
    ./bin/sync.sh {{target}}

# ── Tests (plugins) ───────────────────────────────────────────────────────

# Run all plugin tests (Python + mermaid-cli integration).
test: test-python test-mmdc

# Unit tests for the myst-mermaid plugin. Every test runs against plugin.py and
# against plugin.mjs, and test_parity.py checks that the two give the same result.
# (The recipe keeps its name; it now needs node as well as Python.)
test-python: python-deps
    {{pytest}} plugins/myst-mermaid/tests/test_plugin.py plugins/myst-mermaid/tests/test_parity.py -v -n auto

# Ensure mmdc + matching Chrome are installed (idempotent helper).
_install-mmdc:
    @command -v mmdc >/dev/null || npm install -g @mermaid-js/mermaid-cli
    @MMDC_DIR="$(npm root -g)/@mermaid-js/mermaid-cli" && \
     (cd "$MMDC_DIR" && npx --yes puppeteer browsers install chrome-headless-shell --quiet) || true

# mermaid-cli integration tests. Parallelized via pytest-xdist (`-n auto`):
# each test spins up its own Chrome via mmdc, so running them in parallel
# scales linearly with CPU cores (4 tests × ~5-7s each, ~7s wall-clock on
# a 4-core runner).
test-mmdc: python-deps _install-mmdc
    {{pytest}} plugins/myst-mermaid/tests/test_mermaid_cli.py -v -n auto

# Smoke-test that mmdc renders a trivial graph cleanly.
test-mmdc-smoke: _install-mmdc
    @echo "graph LR; A --> B" > /tmp/smoke.mmd
    mmdc -i /tmp/smoke.mmd -o /tmp/smoke.svg \
         -p plugins/myst-mermaid/tests/puppeteer-config.json \
         --quiet
    @test -s /tmp/smoke.svg && echo "✅ mmdc renders cleanly"

# ── CI entrypoints ────────────────────────────────────────────────────────
# CI workflows call these single recipes — keeps build logic out of YAML.

# Used by .github/workflows/docs-deploy.yml.
ci-docs: update-dates docs

# Used by .github/workflows/plugin-tests.yml.
ci-test: test
