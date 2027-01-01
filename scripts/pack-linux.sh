#!/usr/bin/env bash
# Run after the desktop and offline tool have both been built. List only
# the named release files, never the working directory or a live library.
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Linux
parent=target/release
name=yanzhou-linux-$(uname -m)
archive=$(mktemp "$parent/.pack-XXXXXX")
trap 'if [[ -f "$archive" ]]; then unlink -- "$archive"; fi' EXIT
tar --owner=0 --group=0 --numeric-owner \
  --transform="s|^target/release/|$name/|" \
  --transform="s|^docs/linux.md$|$name/README.md|" \
  --transform="s|^examples/extensions/|$name/examples/|" \
  --transform="s|^web/public/fonts/|$name/|" \
  -czf "$archive" "$parent/yanzhou" "$parent/yz-data" docs/linux.md \
  examples/extensions/foreshadow.json web/public/fonts/MaShanZheng-OFL.txt
chmod 644 "$archive"
mv -- "$archive" "$parent/$name.tar.gz"
(cd "$parent" && sha256sum "$name.tar.gz" >"$name.tar.gz.sha256")
if [[ "$(uname -m)" == x86_64 ]]; then node scripts/release.mjs linux; fi
printf '已打包到 %s/%s.tar.gz\n' "$parent" "$name"
