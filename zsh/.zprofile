# Login shells run /etc/zprofile (path_helper) after ~/.zshenv, moving system
# paths ahead of user paths. Load Homebrew shellenv and restore ~/.zshenv's
# PATH order without clobbering PATH if this file is re-sourced later.
typeset -U path PATH
() {
  local -a before=($path)
  [[ -x /opt/homebrew/bin/brew ]] && eval "$(/opt/homebrew/bin/brew shellenv)"
  path=($_zshenv_path $before $path)
  export PATH
  unset _zshenv_path
}
