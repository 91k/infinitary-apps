#!/bin/bash
# linux-store-case.sh - installs the Ubuntu or Fedora package as root in a
# clean container, with the store a person may already have, and prints the
# secret stores installed before and after (docs/linux-packages.md, "A secret
# store"). scripts/check-linux-package.sh runs it and judges the result.
#
# usage: linux-store-case.sh <package file> <store already there>
#
#   none               no store
#   kwallet            KWallet's store package for this system
#   keepassxc-full     KeePassXC with its Secret Service
#   keepassxc-minimal  KeePassXC without it, where the system splits the two
#
# It prints "unavailable" for a store this system does not package, and
# otherwise three lines: "store: <the package put there first>",
# "before: <stores>" and "after: <stores>". Recommended packages and weak
# dependencies are on for the package, as a person's system has them, and
# off for the store put there first, so the store is the only one before.
#
# UBUNTU_MIRRORS names Ubuntu mirrors, space-separated, which apt then tries
# in that order before the image's own archive (scripts/check-linux-package.sh
# says which and why). A package list that cannot be downloaded fails the
# refresh, so an archive that does not answer is never read as a store this
# system does not package.
set -euo pipefail

PACKAGE="$1"
HAVE="$2"
STORES="gnome-keyring kwallet6 libkf5wallet-bin kf6-kwallet keepassxc keepassxc-full keepassxc-minimal"

if command -v apt-get >/dev/null; then
  export DEBIAN_FRONTEND=noninteractive
  sources=/etc/apt/sources.list.d/ubuntu.sources
  if [[ -n "${UBUNTU_MIRRORS:-}" && -f "$sources" ]]; then
    read -ra mirrors <<<"$UBUNTU_MIRRORS"
    read -ra own <<<"$(sed -n 's/^URIs: *//p' "$sources" | xargs)"
    # apt's mirror method tries mirrors of equal priority in a random order,
    # so each line takes its own.
    printf '%s\n' "${mirrors[@]}" "${own[@]}" \
      | awk '!seen[$0]++ { printf "%s\tpriority:%d\n", $0, ++n }' > /etc/apt/mirrors.txt
    sed -i 's|^URIs: .*|URIs: mirror+file:/etc/apt/mirrors.txt|' "$sources"
  fi
  apt-get update -qq --error-on=any
  packaged() { apt-cache show --no-all-versions "$1" >/dev/null 2>&1; }
  installed() { [[ "$(dpkg-query -W -f='${db:Status-Abbrev}' "$1" 2>/dev/null)" == ii* ]]; }
  put_there() { apt-get install -y --no-install-recommends "$1"; }
  install_package() { apt-get install -y "$PACKAGE"; }
  case "$HAVE" in
    kwallet) choices="kwallet6 libkf5wallet-bin" ;;
    keepassxc-full) choices="keepassxc-full keepassxc" ;;
    keepassxc-minimal) choices="keepassxc-minimal" ;;
    *) choices="" ;;
  esac
else
  dnf -q makecache >&2
  packaged() { dnf -q repoquery --available "$1" 2>/dev/null | grep -q .; }
  installed() { rpm -q "$1" >/dev/null 2>&1; }
  put_there() { dnf install -y --setopt=install_weak_deps=False "$1"; }
  install_package() { dnf install -y --setopt=install_weak_deps=True "$PACKAGE"; }
  case "$HAVE" in
    kwallet) choices="kf6-kwallet" ;;
    keepassxc-full) choices="keepassxc" ;;
    *) choices="" ;;
  esac
fi

stores() {
  local found=() name
  for name in $STORES; do
    if installed "$name"; then found+=("$name"); fi
  done
  echo "${found[*]}"
}

store=""
if [[ "$HAVE" != none ]]; then
  for choice in $choices; do
    if packaged "$choice"; then store="$choice"; break; fi
  done
  if [[ -z "$store" ]]; then
    echo "unavailable"
    exit 0
  fi
  put_there "$store" >&2
fi
before="$(stores)"
install_package >&2
after="$(stores)"
echo "store: $store"
echo "before: $before"
echo "after: $after"
