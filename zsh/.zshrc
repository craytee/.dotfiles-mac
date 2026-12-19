typeset -U path PATH

# Non-interactive shells (e.g., scripts or agent tool calls sourcing ~/.zshrc) stop here.
[[ ! -o interactive ]] && return

if [[ -z ${CLAUDECODE:-} && -z ${AI_AGENT:-} ]]; then
  alias fd='fd --color=auto -H --exclude .git'
  alias cat='bat'
  alias ls='eza --icons'
  alias ll='eza -la --icons --git'
  alias lt='eza --tree --icons -L 2'
  alias la='eza -a --icons'
fi

y() {
  local tmp cwd
  tmp="$(mktemp -t "yazi-cwd.XXXXXX")"
  yazi "$@" --cwd-file="$tmp"
  IFS= read -r -d '' cwd < "$tmp"
  [[ -n "$cwd" && "$cwd" != "$PWD" ]] && builtin cd -- "$cwd"
  rm -f -- "$tmp"
}

export MANROFFOPT="-c"
export MANPAGER="sh -c 'LC_CTYPE=C col -bx | bat -l man -p'"

autoload -Uz add-zsh-hook
# Also reset stuck mouse/focus/alt-screen modes left active after dropped SSH or crashed TUIs.
_set_title() { print -Pn "\e]0;%~\a\e[?1000l\e[?1002l\e[?1003l\e[?1006l\e[?1004l\e[?1049l\e[?25h" }
add-zsh-hook precmd _set_title

HISTFILE="$HOME/.zsh_history"
HISTSIZE=90000
SAVEHIST=90000
setopt sharehistory
setopt HIST_IGNORE_ALL_DUPS
setopt HIST_REDUCE_BLANKS
setopt HIST_IGNORE_SPACE
setopt HIST_SAVE_NO_DUPS
set -o vi
export KEYTIMEOUT=1
bindkey -v '^?' backward-delete-char
bindkey -v '^H' backward-delete-char

_zsh_cache_dir="${XDG_CACHE_HOME:-$HOME/.cache}/zsh"
[[ -d "$_zsh_cache_dir" ]] || mkdir -p "$_zsh_cache_dir" 2>/dev/null

# Output path must end in .zwc or zcompile appends a second .zwc suffix.
_zcompile_atomic() {
  local src=$1
  local tmp="$src.$$.zwc"
  if zcompile "$tmp" "$src" 2>/dev/null; then
    mv -f "$tmp" "$src.zwc" 2>/dev/null || rm -f "$tmp" 2>/dev/null
  else
    rm -f "$tmp" 2>/dev/null
  fi
}

_cached_init() {
  local name=$1 bin=$2
  shift 2
  local bin_path bin_real cache="$_zsh_cache_dir/$name.zsh" hdr=""
  bin_path=$(command -v "$bin") || return 0
  bin_real="${bin_path:A}"
  local stale=0
  if [[ ! -s "$cache" || "$bin_path" -nt "$cache" || "$HOME/.zshrc" -nt "$cache" ]]; then
    stale=1
  else
    IFS= read -r hdr < "$cache" 2>/dev/null || true
    [[ "$hdr" != "# $bin_real" ]] && stale=1
  fi
  if (( ! stale )) && [[ "$bin_path" == "$HOME/.local/share/mise/shims/"* && -e "$HOME/.config/mise/config.toml" && "$HOME/.config/mise/config.toml" -nt "$cache" ]]; then
    stale=1
  fi
  if (( stale )); then
    local out tmp="$cache.tmp.$$"
    out=$("$@" 2>/dev/null) || return 0
    [[ -n "$out" ]] || return 0
    if [[ -w "$_zsh_cache_dir" ]] && printf '# %s\n%s\n' "$bin_real" "$out" >| "$tmp" 2>/dev/null; then
      mv -f "$tmp" "$cache"
      _zcompile_atomic "$cache"
    else
      rm -f "$tmp" 2>/dev/null
      eval "$out"
      return 0
    fi
  elif [[ ! -s "$cache.zwc" || "$cache" -nt "$cache.zwc" ]]; then
    [[ -w "$_zsh_cache_dir" ]] && _zcompile_atomic "$cache"
  fi
  source "$cache"
}

# Strip snapshot PATH exports so caching never freezes a stale PATH.
_mise_init_gen() {
  setopt localoptions pipefail
  env -u MISE_SHELL -u __MISE_DIFF -u __MISE_SESSION -u __MISE_ORIG_PATH mise activate zsh |
    sed -E '/^export (__MISE_ORIG_PATH|PATH)=/d'
}

_cached_init starship starship starship init zsh
_cached_init mise     mise     _mise_init_gen

autoload -Uz compinit
() {
  setopt localoptions extendedglob
  local dump="${ZDOTDIR:-$HOME}/.zcompdump"
  if [[ -n ${dump}(#qN.mh+24) || ! -s "$dump" ]]; then
    compinit
  else
    compinit -C
  fi
}

# Sourced after compinit so compdef for functions takes effect.
[[ -f "$HOME/.config/zsh/git-aliases.zsh" ]] && source "$HOME/.config/zsh/git-aliases.zsh"

() {
  local -a stale=()
  local f
  for f in "${ZDOTDIR:-$HOME}/.zcompdump" "$HOME/.config/zsh/git-aliases.zsh"; do
    [[ -s "$f" && ( ! -s "$f.zwc" || "$f" -nt "$f.zwc" ) ]] && stale+=("$f")
  done
  if (( ${#stale} )); then
    {
      for f in "${stale[@]}"; do
        _zcompile_atomic "$f"
      done
    } &!
  fi
}

export FZF_DEFAULT_OPTS="--height 40% --border --layout=reverse"
# fzf fails if FZF_DEFAULT_OPTS_FILE is missing; fzf-tab drops FZF_DEFAULT_OPTS but keeps this file.
_fzf_theme="$HOME/.config/zsh/fzf-theme"
[[ -r "$_fzf_theme" ]] && export FZF_DEFAULT_OPTS_FILE="$_fzf_theme"
unset _fzf_theme

_zoxide_init_gen() {
  setopt localoptions pipefail
  zoxide init zsh --cmd cd |
    sed -E 's|^([[:space:]]*)\\command zoxide add -- (.*)$|\1(\\command zoxide add -- \2 </dev/null >/dev/null 2>\&1 \&!)|'
}

_cached_init direnv direnv direnv hook zsh
_cached_init zoxide zoxide _zoxide_init_gen
_cached_init fzf    fzf    fzf --zsh

zstyle ':fzf-tab:complete:cd:*'         fzf-preview 'eza --tree --color=always --level=2 $realpath 2>/dev/null | head -200'
zstyle ':fzf-tab:complete:__zoxide_z:*' fzf-preview 'eza --tree --color=always --level=2 $realpath 2>/dev/null | head -200'
zstyle ':fzf-tab:complete:z:*'          fzf-preview 'eza --tree --color=always --level=2 $realpath 2>/dev/null | head -200'
zstyle ':fzf-tab:*' fzf-flags --height=60%

# atuin last — overrides fzf's Ctrl-R binding.
_cached_init atuin atuin atuin init zsh

export ZSH_AUTOSUGGEST_BUFFER_MAX_SIZE=20
export ZSH_AUTOSUGGEST_MANUAL_REBIND=1

_load_deferred_plugins() {
  local _brew="${HOMEBREW_PREFIX:-/opt/homebrew}"
  [[ -f "$HOME/.fzf-tab/fzf-tab.plugin.zsh" ]] && source "$HOME/.fzf-tab/fzf-tab.plugin.zsh"
  [[ -f "$_brew/share/zsh-autosuggestions/zsh-autosuggestions.zsh" ]] && source "$_brew/share/zsh-autosuggestions/zsh-autosuggestions.zsh"
  [[ -f "$_brew/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh" ]] && source "$_brew/share/zsh-syntax-highlighting/zsh-syntax-highlighting.zsh"
  (( $+functions[_zsh_autosuggest_start] )) && _zsh_autosuggest_start
  unfunction _load_deferred_plugins 2>/dev/null
}
zmodload zsh/sched
sched +0 _load_deferred_plugins

# Must stay in sync with atuin/.config/atuin/config.toml history_filter.
_history_secrets='*(akia[0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z][0-9a-z]|api_key|apikey|authonly|authorization|aws_access_key_id|aws_secret_access_key|bearer|client[-_]secret|current_key|eyjrijoi|ghp_|github_pat_|hooks.slack.com|kubectl config set-credentials|pagerduty_|password|private_key|token|x-api-key|x-auth-key|xox[baprs]-)*'
_history_keep_secrets_out() { [[ ${(L)1} != ${~_history_secrets} ]] }
add-zsh-hook zshaddhistory _history_keep_secrets_out

[[ -f "$HOME/.zshrc.local" ]] && source "$HOME/.zshrc.local"
