typeset -U path PATH

export HOMEBREW_NO_ANALYTICS=1
export EDITOR=vim
export VISUAL=vim
export PNPM_HOME="$HOME/Library/pnpm"

typeset -a _user_path=(
  "$HOME/.local/bin"
  "$PNPM_HOME"
  "$HOME/.local/share/mise/shims"
  "$HOME/.cargo/bin"
  "$HOME/go/bin"
)
[[ -d /opt/homebrew/bin ]] && _user_path+=(/opt/homebrew/bin /opt/homebrew/sbin)

path=($_user_path $path)
export PATH
unset _user_path

# Agent tool shells need bash-like globbing and test semantics even when non-interactive.
[[ -n ${CLAUDECODE:-} || -n ${AI_AGENT:-} ]] && setopt nonomatch noequals

# Machine-local env overrides (SSH_AUTH_SOCK, corporate proxies, work PATHs, EDITOR).
# Never tracked in this repository.
[[ -f "$HOME/.zshenv.local" ]] && source "$HOME/.zshenv.local"

# Snapshot final PATH order for ~/.zprofile so macOS /etc/zprofile (path_helper)
# cannot demote user or ~/.zshenv.local entries behind system paths in login shells.
[[ -o login ]] && typeset -a _zshenv_path=($path)

if [[ -z ${RUSTC_WRAPPER+x} ]] && command -v sccache >/dev/null 2>&1; then
  export RUSTC_WRAPPER=sccache
fi
