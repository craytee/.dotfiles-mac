# Git shell aliases (zsh expands aliases natively before completion; only functions need compdef)
alias g='git'
alias gst='git status'
alias gss='git status -s'
alias ga='git add'
alias gc='git commit -v'
alias gca='git commit -v -a'
alias gco='git checkout'
alias gcm='git checkout main'
alias gb='git branch'
alias gba='git branch -a'
alias gm='git merge'
alias gcp='git cherry-pick'
alias gl='git pull'
alias gp='git push'
alias gup='git fetch && git rebase'
alias grh='git reset HEAD'
alias grhh='git reset HEAD --hard'
alias glg='git log --stat --max-count=5'
alias glgg='git log --graph --max-count=5'
alias gcount='git shortlog -sn'

gdv() {
  local -a ed=(${=EDITOR:-vim})
  case "${ed[1]:t}" in
    vim|nvim|vi|view) git diff -w "$@" | "${ed[@]}" -R - ;;
    *) git diff -w "$@" | vim -R - ;;
  esac
}
compdef _git gdv=git-diff

current_branch() { git symbolic-ref --short -q HEAD; }

alias ggpull='git pull origin $(current_branch)'
alias ggpush='git push origin $(current_branch)'
alias ggpnp='git pull origin $(current_branch) && git push origin $(current_branch)'
