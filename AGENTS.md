# AGENTS.md

Minimal, macOS-only dotfiles managed with `Brewfile`, GNU Stow (`install.sh`), and pinned plugins (`plugins.tsv`).

## Verification

- Run `just check` before committing (`justfile`).
- Run `just fast` for the quick invariant suite (`tests/test_invariants.py`).

## Constraints

- Never commit personal identity, credentials, or employer-specific configuration.
- Keep `install.sh` and `macos-defaults.sh` compatible with stock macOS Bash 3.2 and formatted with `shfmt -i 2 -ci`.
- Keep one source of truth per fact: `PACKAGES`, `COPIED`, `MERGED` and `AGENTS_PARTS` in `install.sh`, pinned SHAs in `plugins.tsv`, and default `EDITOR`/`VISUAL` in `zsh/.zshenv`.
