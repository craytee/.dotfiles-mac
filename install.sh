#!/usr/bin/env bash
# macOS dotfiles installer: Brewfile + GNU Stow + pinned plugins (macOS Bash 3.2 compatible).
# Usage: ./install.sh [--stow-only] [--no-brew] [--dry-run] [--doctor]
set -euo pipefail

export HOMEBREW_NO_ANALYTICS=1

DOTFILES="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
PACKAGES=(agents atuin bat claude ghostty git mise rift starship tmux uv yazi zsh)
# copy/<src> is copied to ~/<dest>, not linked: Claude Code fails to load a symlinked ~/.claude/skills.
COPIED=(.claude/skills:.claude/skills .claude/skills:.agents/skills .claude/workflows:.claude/workflows)
# merge/<path> holds the keys we own in a TOML file its app also writes; the app keeps the rest.
MERGED=(.codex/config.toml)
# Codex reads one AGENTS.md and cannot import, so it gets the shared file plus the machine-local part.
AGENTS_PARTS=(.config/agents/AGENTS.md .config/agents/local.md)
AGENTS_RENDERED=.codex/AGENTS.md
PLUGINS_FILE="$DOTFILES/plugins.tsv"
IGNORE_RE='(\.DS_Store|mise\.lock|local|[^/]+\.(zwc(\.[^/]+)?|local))'

STOW_ONLY=0
NO_BREW=0
DRY_RUN=0
DOCTOR=0

for arg in "$@"; do
  case "$arg" in
    --stow-only) STOW_ONLY=1 ;;
    --no-brew) NO_BREW=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --doctor) DOCTOR=1 ;;
    -h | --help)
      echo "Usage: $0 [--stow-only] [--no-brew] [--dry-run] [--doctor]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" && "$DRY_RUN" -eq 0 && "$DOCTOR" -eq 0 ]]; then
  echo "This repository targets macOS only." >&2
  exit 1
fi

run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

load_homebrew() {
  if [[ -x /opt/homebrew/bin/brew ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  fi
}

find_package_files() {
  local pkg="$1"
  local path_re="(^|/)${IGNORE_RE}(/|$)"
  local src rel
  while IFS= read -r -d '' src; do
    rel="${src#"$DOTFILES/$pkg/"}"
    [[ "$rel" =~ $path_re ]] && continue
    printf '%s\0' "$src"
  done < <(find "$DOTFILES/$pkg" -type f -print0)
}

check_shadow_paths() {
  local found=0
  if [[ -e "$HOME/.tmux.conf" ]]; then
    echo "Warning: $HOME/.tmux.conf exists and takes precedence over ~/.config/tmux/tmux.conf." >&2
    found=1
  fi
  local gconf
  for gconf in \
    "$HOME/Library/Application Support/com.mitchellh.ghostty/config" \
    "$HOME/Library/Application Support/com.mitchellh.ghostty/config.ghostty" \
    "$HOME/.config/ghostty/config.ghostty"; do
    if [[ -e "$gconf" ]]; then
      echo "Warning: $gconf exists and overrides ~/.config/ghostty/config." >&2
      found=1
    fi
  done
  return "$found"
}

render_agents() {
  local part present=()
  for part in "${AGENTS_PARTS[@]}"; do
    if [[ -f "$HOME/$part" ]]; then present+=("$HOME/$part"); fi
  done
  if [[ "${#present[@]}" -gt 0 ]]; then
    awk 'FNR == 1 && NR > 1 { print "" } { print }' "${present[@]}"
  fi
}

doctor_fail() {
  echo "[FAIL] $1" >&2
  DOCTOR_ISSUES=$((DOCTOR_ISSUES + 1))
}

check_doctor_brew() {
  [[ "$(uname -s)" == "Darwin" && "$NO_BREW" -eq 0 ]] || return 0
  if ! command -v brew >/dev/null 2>&1; then
    doctor_fail "Homebrew is not installed"
  elif ! brew bundle check --file="$DOTFILES/Brewfile" >/dev/null 2>&1; then
    doctor_fail "Brewfile packages are missing (run: brew bundle --file=\"$DOTFILES/Brewfile\")"
  else
    echo "[OK]   Brewfile packages"
  fi
}

check_doctor_links() {
  local before="$DOCTOR_ISSUES" pkg src rel dest resolved
  for pkg in "${PACKAGES[@]}"; do
    while IFS= read -r -d '' src; do
      rel="${src#"$DOTFILES/$pkg/"}"
      dest="$HOME/$rel"
      resolved="$(readlink -f "$dest" 2>/dev/null || true)"
      if [[ ! -L "$dest" || "$resolved" != "$src" ]]; then
        doctor_fail "Not linked: $dest -> $src"
      fi
    done < <(find_package_files "$pkg")
  done
  if [[ "$DOCTOR_ISSUES" -eq "$before" ]]; then
    echo "[OK]   Stow symlinks (${#PACKAGES[@]} packages)"
  fi
}

check_doctor_generated() {
  local before="$DOCTOR_ISSUES" pair csrc cdest cname mrel
  for pair in "${COPIED[@]}"; do
    csrc="${pair%%:*}"
    cdest="${pair#*:}"
    for cname in "$DOTFILES/copy/$csrc"/*; do
      cname="$(basename "$cname")"
      if ! diff -rq "$DOTFILES/copy/$csrc/$cname" "$HOME/$cdest/$cname" >/dev/null 2>&1; then
        doctor_fail "Copy differs or is missing: $HOME/$cdest/$cname (run: just apply)"
      fi
    done
  done
  for mrel in "${MERGED[@]}"; do
    if ! python3 "$DOTFILES/scripts/merge_toml_keys.py" "$DOTFILES/merge/$mrel" "$HOME/$mrel" --check; then
      doctor_fail "Owned keys not set: $HOME/$mrel (run: just apply)"
    fi
  done
  if ! render_agents | cmp -s - "$HOME/$AGENTS_RENDERED"; then
    doctor_fail "Stale or missing: $HOME/$AGENTS_RENDERED (run: just apply)"
  fi
  if [[ "$DOCTOR_ISSUES" -eq "$before" ]]; then
    echo "[OK]   Copied, merged and rendered files"
  fi
}

check_doctor_plugins() {
  local before="$DOCTOR_ISSUES" rel_path url commit pdest current
  while IFS=$'\t' read -r rel_path url commit <&3 || [[ -n "$rel_path" ]]; do
    [[ -z "$rel_path" || "$rel_path" == \#* ]] && continue
    pdest="$HOME/$rel_path"
    if [[ ! -e "$pdest/.git" ]]; then
      doctor_fail "Missing plugin: $pdest ($url)"
      continue
    fi
    current="$(git -C "$pdest" rev-parse HEAD 2>/dev/null || true)"
    if [[ "$current" != "$commit" ]]; then
      doctor_fail "Plugin commit drift: $pdest (have ${current:-none}, want $commit)"
    elif [[ -n "$(git -C "$pdest" status --porcelain)" ]]; then
      doctor_fail "Dirty plugin checkout: $pdest"
    fi
  done 3<"$PLUGINS_FILE"
  if [[ "$DOCTOR_ISSUES" -eq "$before" ]]; then
    echo "[OK]   Pinned plugins"
  fi
}

check_doctor_gitconfig() {
  if [[ ! -f "$HOME/.gitconfig.local" ]]; then
    doctor_fail "Missing ~/.gitconfig.local"
  elif ! git config --file "$HOME/.gitconfig.local" --list >/dev/null 2>&1; then
    doctor_fail "Syntax error in ~/.gitconfig.local"
  elif [[ -n "$(git config --includes --file "$HOME/.gitconfig.local" --get user.name 2>/dev/null || true)" && -n "$(git config --includes --file "$HOME/.gitconfig.local" --get user.email 2>/dev/null || true)" ]] ||
    grep -qiE '^[[:space:]]*\[includeIf[[:space:]]' "$HOME/.gitconfig.local"; then
    echo "[OK]   ~/.gitconfig.local identity"
  else
    doctor_fail "Set user.name and user.email in ~/.gitconfig.local"
  fi
}

check_doctor_zsh_local() {
  local before="$DOCTOR_ISSUES" zlocal
  if command -v zsh >/dev/null 2>&1; then
    for zlocal in "$HOME/.zshenv.local" "$HOME/.zshrc.local"; do
      if [[ -f "$zlocal" ]] && ! zsh -fn "$zlocal" >/dev/null 2>&1; then
        doctor_fail "Syntax error in $zlocal"
      fi
    done
  fi
  if [[ "$DOCTOR_ISSUES" -eq "$before" ]]; then
    echo "[OK]   Local zsh overrides"
  fi
}

check_doctor_mise() {
  [[ "$(uname -s)" == "Darwin" && "$NO_BREW" -eq 0 ]] && command -v mise >/dev/null 2>&1 || return 0
  local mise_out
  if ! mise_out="$(mise -C "$HOME" ls --global --missing 2>&1)"; then
    doctor_fail "mise global config failed check: $mise_out"
  elif [[ -n "$mise_out" ]]; then
    doctor_fail "Missing mise tools (run: mise install)"
  else
    echo "[OK]   mise global tools"
  fi
}

check_doctor_shadows() {
  if check_shadow_paths; then
    echo "[OK]   No shadowing legacy config paths"
  else
    DOCTOR_ISSUES=$((DOCTOR_ISSUES + 1))
  fi
}

check_doctor_rift() {
  [[ "$(uname -s)" == "Darwin" ]] && command -v rift >/dev/null 2>&1 || return 0
  if pgrep -x rift >/dev/null 2>&1; then
    echo "[OK]   Rift service"
  else
    echo "[INFO] Rift is not running (run: rift service install && rift service start)"
  fi
}

run_doctor() {
  DOCTOR_ISSUES=0
  check_doctor_brew
  check_doctor_links
  check_doctor_generated
  check_doctor_plugins
  check_doctor_gitconfig
  check_doctor_zsh_local
  check_doctor_mise
  check_doctor_shadows
  check_doctor_rift
  if [[ "$DOCTOR_ISSUES" -gt 0 ]]; then
    echo "Doctor found $DOCTOR_ISSUES issue(s)." >&2
    return 1
  fi
  echo "Doctor passed."
}

load_homebrew

if [[ "$DOCTOR" -eq 1 ]]; then
  run_doctor
  exit $?
fi

if [[ "$STOW_ONLY" -eq 0 && "$NO_BREW" -eq 0 ]]; then
  if ! command -v brew >/dev/null 2>&1; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      echo "Warning: Homebrew is not installed (https://brew.sh)." >&2
    else
      echo "Homebrew is not installed. Install it first: https://brew.sh" >&2
      exit 1
    fi
  fi

  echo "==> Installing Brewfile packages"
  run brew bundle --file="$DOTFILES/Brewfile"
fi

BACKUP_DIR="$HOME/.dotfiles-backup/$(date +%Y%m%d-%H%M%S)"
BACKED_UP=0

backup_item() {
  local rel="$1"
  local dest="$HOME/$rel"
  echo "Backing up $dest -> $BACKUP_DIR/$rel"
  run mkdir -p "$BACKUP_DIR/$(dirname "$rel")"
  run mv "$dest" "$BACKUP_DIR/$rel"
  BACKED_UP=1
}

run mkdir -p "$HOME/.config"

HANDLED_PARENTS=$'\n'

for pkg in "${PACKAGES[@]}"; do
  while IFS= read -r -d '' src; do
    rel="${src#"$DOTFILES/$pkg/"}"

    # Check parent directory components first so mv never traverses a directory symlink.
    parent_handled=0
    cur=""
    dir_part="$(dirname "$rel")"
    if [[ "$dir_part" != "." ]]; then
      IFS='/' read -r -a parts <<<"$dir_part"
      for part in "${parts[@]}"; do
        cur="${cur:+$cur/}$part"
        if [[ "$HANDLED_PARENTS" == *$'\n'"$cur"$'\n'* ]]; then
          parent_handled=1
          break
        fi
        pdest="$HOME/$cur"
        if [[ -L "$pdest" ]]; then
          HANDLED_PARENTS+="$cur"$'\n'
          resolved="$(readlink -f "$pdest" 2>/dev/null || true)"
          case "$resolved" in
            "$DOTFILES"/*)
              run rm "$pdest"
              ;;
            *)
              backup_item "$cur"
              ;;
          esac
          parent_handled=1
          break
        fi
      done
    fi
    [[ "$parent_handled" -eq 1 ]] && continue

    dest="$HOME/$rel"
    if [[ -e "$dest" || -L "$dest" ]]; then
      resolved="$(readlink -f "$dest" 2>/dev/null || true)"
      case "$resolved" in
        "$DOTFILES"/*) continue ;;
      esac
      backup_item "$rel"
    fi
  done < <(find_package_files "$pkg")
done

if [[ "$BACKED_UP" -eq 1 ]]; then
  echo "Existing files backed up to $BACKUP_DIR"
fi

STOW_ARGS=(
  --no-folding
  --restow
  --ignore="(^|/)${IGNORE_RE}$"
  --target="$HOME"
  --dir="$DOTFILES"
)

echo "==> Stowing packages: ${PACKAGES[*]}"
if [[ "$DRY_RUN" -eq 1 ]]; then
  if command -v stow >/dev/null 2>&1 && [[ "$BACKED_UP" -eq 0 ]]; then
    stow --simulate --verbose "${STOW_ARGS[@]}" "${PACKAGES[@]}"
  else
    printf '[dry-run] stow %s %s\n' "${STOW_ARGS[*]}" "${PACKAGES[*]}"
  fi
else
  if ! command -v stow >/dev/null 2>&1; then
    echo "GNU Stow is not installed (brew install stow)." >&2
    exit 1
  fi
  stow "${STOW_ARGS[@]}" "${PACKAGES[@]}"
fi

echo "==> Copying copy/ trees"
for pair in "${COPIED[@]}"; do
  csrc="${pair%%:*}"
  cdest="${pair#*:}"
  run mkdir -p "$HOME/$cdest"
  for cpath in "$DOTFILES/copy/$csrc"/*; do
    run rsync -a --delete "$cpath" "$HOME/$cdest/"
  done
done

echo "==> Setting owned keys: ${MERGED[*]}"
for mrel in "${MERGED[@]}"; do
  run python3 "$DOTFILES/scripts/merge_toml_keys.py" "$DOTFILES/merge/$mrel" "$HOME/$mrel"
done

install_plugin() {
  local rel_path="$1" url="$2" commit="$3"
  local dest="$HOME/$rel_path"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] plugin $rel_path @ ${commit:0:12} ($url)"
    return 0
  fi

  if [[ -e "$dest" && ! -e "$dest/.git" ]]; then
    echo "Refusing to overwrite non-git directory: $dest" >&2
    exit 1
  fi

  if [[ ! -e "$dest/.git" ]]; then
    mkdir -p "$(dirname "$dest")"
    git clone --depth=1 --no-checkout "$url" "$dest"
  elif [[ -n "$(git -C "$dest" status --porcelain)" ]]; then
    echo "Refusing to update dirty plugin checkout: $dest" >&2
    exit 1
  fi

  local current
  current="$(git -C "$dest" rev-parse HEAD 2>/dev/null || true)"
  if [[ "$current" == "$commit" ]]; then
    return 0
  fi

  if ! git -C "$dest" cat-file -e "${commit}^{commit}" 2>/dev/null; then
    git -C "$dest" fetch --depth=1 "$url" "$commit"
  fi
  git -C "$dest" checkout --detach "$commit"
}

if [[ "$STOW_ONLY" -eq 0 ]]; then
  echo "==> Installing pinned plugins"
  while IFS=$'\t' read -r rel_path url commit <&3 || [[ -n "$rel_path" ]]; do
    [[ -z "$rel_path" || "$rel_path" == \#* ]] && continue
    install_plugin "$rel_path" "$url" "$commit"
  done 3<"$PLUGINS_FILE"
fi

if command -v mise >/dev/null 2>&1; then
  echo "==> Trusting mise config"
  run mise trust "$HOME/.config/mise/config.toml"
fi

if [[ ! -f "$HOME/.gitconfig.local" ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] create stub ~/.gitconfig.local"
  else
    cat <<'EOF' >"$HOME/.gitconfig.local"
# Machine-local git settings (never committed to dotfiles).
# [user]
# 	name = Your Name
# 	email = you@company.com
EOF
    echo "Created ~/.gitconfig.local — set your git user.name and user.email there."
  fi
fi

if [[ ! -f "$HOME/.zshrc.local" ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] create stub ~/.zshrc.local"
  else
    cat <<'EOF' >"$HOME/.zshrc.local"
# Machine-local interactive shell overrides (never committed to dotfiles).
# For env vars needed in non-interactive shells too (SSH_AUTH_SOCK, proxies, PATH),
# put them in ~/.zshenv.local instead.
EOF
    echo "Created ~/.zshrc.local — add machine-specific shell settings there."
  fi
fi

if [[ ! -f "$HOME/.config/agents/local.md" ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[dry-run] create stub ~/.config/agents/local.md"
  else
    cat <<'EOF' >"$HOME/.config/agents/local.md"
<!-- Machine-local agent instructions (never committed to dotfiles), imported by ~/.claude/CLAUDE.md. -->
EOF
    echo "Created ~/.config/agents/local.md — add machine-specific agent instructions there."
  fi
fi

echo "==> Rendering ~/$AGENTS_RENDERED"
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] concatenate ${AGENTS_PARTS[*]} into ~/$AGENTS_RENDERED"
else
  mkdir -p "$(dirname "$HOME/$AGENTS_RENDERED")"
  # Never write through an old link: it could point back into this repo.
  if [[ -L "$HOME/$AGENTS_RENDERED" ]]; then rm "$HOME/$AGENTS_RENDERED"; fi
  render_agents >"$HOME/$AGENTS_RENDERED"
fi

check_shadow_paths || true

echo "==> Done. Open a new terminal to load the updated shell."
