# macOS Dotfiles

Minimal, macOS-only dotfiles managed with Homebrew (`Brewfile`), GNU Stow, and pinned plugins (`plugins.tsv`). No personal identity, credentials, or employer-specific configuration is tracked in this repository.

## Setup

```sh
git clone <repo-url> ~/.dotfiles-mac
cd ~/.dotfiles-mac
./install.sh
mise install
```

Start the Rift tiling window manager service once:

```sh
rift service install && rift service start
```

## Local-only overrides

Machine and work-specific settings live outside this repository (`stow --no-folding` keeps `~/.config/<pkg>` as real directories so nothing written there lands in the repo):

- `~/.gitconfig.local` — `[user]` name, email, signing key, corporate proxies (stub created by `install.sh`).
- `~/.zshenv.local` — env vars needed in both interactive and non-interactive shells (`SSH_AUTH_SOCK`, proxies, work `PATH`s, `EDITOR`/`VISUAL`).
- `~/.zshrc.local` — interactive shell overrides and work aliases (stub created by `install.sh`).
- `~/.config/ghostty/local` — optional per-machine Ghostty overrides.
- `~/.config/agents/local.md` — machine or work-specific agent instructions, imported by `~/.claude/CLAUDE.md` after the shared `AGENTS.md` (stub created by `install.sh`).

Homebrew analytics, Atuin cloud sync, and Atuin update checks are disabled. Both zsh and Atuin filter common secret patterns out of command history.

## Maintenance & verification

```sh
just apply           # Re-link configs without running Homebrew or plugin installs
just dry-run         # Preview install.sh actions without mutating HOME
just doctor          # Read-only check: Brewfile, mise, symlinks, pinned plugins, git/zsh local files, shadow files
just check           # Full static + behavioral verification suite
just plugins-update  # Fetch latest upstream HEAD commit(s) and update plugins.tsv
just macos-defaults  # Opt-in developer macOS defaults (key repeat, Finder, Dock; not run by install.sh)
```

- Stow or remove a single package: `stow --no-folding -R <pkg>` / `stow -D <pkg>`.
- Add a tool config: create `<pkg>/.config/<pkg>/...`, add `<pkg>` to `PACKAGES` in `install.sh`, run `just check` and `just apply`.
- Update Homebrew packages: edit `Brewfile` and run `brew bundle`.
- Claude Code skills and workflows live in `copy/` and are copied into `~/.claude` (skills also into `~/.agents/skills` for Codex), not linked, because Claude Code fails to load a symlinked skills directory.
- Codex rewrites `~/.codex/config.toml` itself (project trust, UI state), so it is not linked: `install.sh` sets only the keys in `merge/.codex/config.toml` and keeps the rest. Codex can't import files, so `install.sh` also writes `~/.codex/AGENTS.md` from the shared `AGENTS.md` and `~/.config/agents/local.md`; re-run `just apply` after editing either.
- Update pinned plugins: run `just plugins-update [plugin]`, review `plugins.tsv`, and run `./install.sh --no-brew`.
- On macOS, `~/.tmux.conf` shadows `~/.config/tmux/tmux.conf` and `~/Library/Application Support/com.mitchellh.ghostty/config{,.ghostty}` overrides `~/.config/ghostty/config`. `install.sh` and `just doctor` warn if any exist.
