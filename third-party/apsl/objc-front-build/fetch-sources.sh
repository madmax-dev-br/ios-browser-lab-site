#!/usr/bin/env bash
# Clone every upstream source listed in upstream-sources.json into .work/src at its
# pinned commit (shallow), then apply patches/<name>/*.patch in name order.
# Usage: fetch-sources.sh [name...]   (default: all). Re-fetching a source deletes it first.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
src="$here/.work/src"
mkdir -p "$src"

fetch() { # name url sha dest [sparse paths, space separated]
  local name="$1" url="$2" sha="$3" dest="$4" sparse="${5:-}"
  echo "== $name @ $sha${sparse:+ (sparse: $sparse)}"
  rm -rf "$dest"; mkdir -p "$dest"
  git -C "$dest" init -q
  git -C "$dest" remote add origin "$url"
  if [ -n "$sparse" ]; then
    # shellcheck disable=SC2086
    git -C "$dest" sparse-checkout set --no-cone $(for d in $sparse; do printf '/%s/ ' "$d"; done)
    git -C "$dest" fetch -q --depth 1 --filter=blob:none origin "$sha"
  else
    git -C "$dest" fetch -q --depth 1 origin "$sha"
  fi
  git -C "$dest" -c advice.detachedHead=false checkout -q FETCH_HEAD
  local got; got="$(git -C "$dest" rev-parse HEAD)"
  if [ "$got" != "$sha" ]; then echo "pinned $sha but got $got" >&2; exit 1; fi
  local pdir="$here/patches/$name"
  if [ -d "$pdir" ]; then
    for p in "$pdir"/*.patch; do
      [ -e "$p" ] || continue
      echo "== patch $name/$(basename "$p")"
      git -C "$dest" apply --whitespace=nowarn "$p"
    done
  fi
}

want=" $* "
node -e '
const j = require(process.argv[1]);
for (const s of j.sources) console.log([s.name, s.url, s.sha, (s.sparse || []).join(" ")].join("|"));
' "$here/upstream-sources.json" | while IFS='|' read -r name url sha sparse; do
  if [ $# -gt 0 ] && [[ "$want" != *" $name "* ]]; then continue; fi
  fetch "$name" "$url" "$sha" "$src/$name" "$sparse"
done
echo "sources ready in $src"
