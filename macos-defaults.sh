#!/usr/bin/env bash
# Opt-in macOS system defaults for developers (macOS Bash 3.2 compatible).
# Not run by install.sh; invoke explicitly via `just macos-defaults` or `./macos-defaults.sh`.
# Usage: ./macos-defaults.sh [--dry-run]
set -euo pipefail

DRY_RUN=0

for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h | --help)
      echo "Usage: $0 [--dry-run]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" && "$DRY_RUN" -eq 0 ]]; then
  echo "This script targets macOS only." >&2
  exit 1
fi

run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

echo "==> Applying keyboard defaults"
run defaults write NSGlobalDomain KeyRepeat -int 2
run defaults write NSGlobalDomain InitialKeyRepeat -int 15
run defaults write NSGlobalDomain ApplePressAndHoldEnabled -bool false
run defaults write NSGlobalDomain NSAutomaticQuoteSubstitutionEnabled -bool false
run defaults write NSGlobalDomain NSAutomaticDashSubstitutionEnabled -bool false
run defaults write NSGlobalDomain NSAutomaticSpellingCorrectionEnabled -bool false
run defaults write NSGlobalDomain NSAutomaticPeriodSubstitutionEnabled -bool false

echo "==> Applying Finder defaults"
run defaults write NSGlobalDomain AppleShowAllExtensions -bool true
run defaults write com.apple.finder AppleShowAllFiles -bool true
run defaults write com.apple.finder ShowPathbar -bool true
run defaults write com.apple.finder ShowStatusBar -bool true
run defaults write com.apple.finder FXDefaultSearchScope -string "SCcf"
run defaults write com.apple.desktopservices DSDontWriteNetworkStores -bool true
run defaults write com.apple.desktopservices DSDontWriteUSBStores -bool true

echo "==> Applying Dock defaults"
run defaults write com.apple.dock autohide -bool true
run defaults write com.apple.dock autohide-delay -float 0
run defaults write com.apple.dock autohide-time-modifier -float 0.15
run defaults write com.apple.dock show-recents -bool false

echo "==> Restarting Finder and Dock"
if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] killall Finder Dock"
else
  killall Finder Dock >/dev/null 2>&1 || true
fi

echo "==> Done. Log out and back in for keyboard repeat changes to take full effect."
