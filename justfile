set shell := ["bash", "-euo", "pipefail", "-c"]

default:
    @just --list

fast:
    python3 -m unittest discover -s tests -v

lint:
    shellcheck -S warning install.sh macos-defaults.sh
    shfmt -i 2 -ci -d install.sh macos-defaults.sh
    for f in zsh/.zshenv zsh/.zprofile zsh/.zshrc zsh/.config/zsh/git-aliases.zsh; do zsh -n "$f"; done
    ruff check --isolated --select E,F,W,B --ignore E501 tests/ scripts/
    taplo check --no-auto-config --no-schema

check: lint fast

fmt:
    shfmt -i 2 -ci -w install.sh macos-defaults.sh

install:
    ./install.sh

apply:
    ./install.sh --stow-only

dry-run:
    ./install.sh --dry-run

doctor:
    ./install.sh --doctor

macos-defaults:
    ./macos-defaults.sh

# Fetch latest upstream HEAD commit(s) and update plugins.tsv; review and commit afterward.
plugins-update plugin="all":
    #!/usr/bin/env bash
    set -euo pipefail
    target={{quote(plugin)}}
    tmp="$(mktemp)"
    trap 'rm -f "$tmp"' EXIT
    matched=0
    changed=0
    while IFS= read -r line <&3 || [[ -n "$line" ]]; do
      if [[ -z "$line" || "$line" == \#* ]]; then
        printf '%s\n' "$line" >>"$tmp"
        continue
      fi
      IFS=$'\t' read -r rel_path url old <<<"$line"
      name="$(basename "$rel_path")"
      if [[ "$target" != "all" && "$target" != "$rel_path" && "$target" != "$name" && "$target" != "${name#.}" ]]; then
        printf '%s\n' "$line" >>"$tmp"
        continue
      fi
      matched=$((matched + 1))
      new="$(git ls-remote "$url" HEAD | awk '{print $1}')"
      if [[ ! "$new" =~ ^[0-9a-f]{40}$ ]]; then
        echo "Unexpected HEAD SHA for $url: ${new:-empty}" >&2
        exit 1
      fi
      if [[ "$new" != "$old" ]]; then
        echo "$rel_path: ${old:0:12} -> ${new:0:12}"
        changed=$((changed + 1))
      else
        echo "$rel_path: up to date (${old:0:12})"
      fi
      printf '%s\t%s\t%s\n' "$rel_path" "$url" "$new" >>"$tmp"
    done 3<plugins.tsv
    if [[ "$matched" -eq 0 ]]; then
      echo "Unknown plugin: $target" >&2
      exit 1
    fi
    if [[ "$changed" -gt 0 ]]; then
      mv "$tmp" plugins.tsv
      git diff -- plugins.tsv || true
      echo "Review the diff, commit plugins.tsv, then run './install.sh --no-brew'."
    fi
