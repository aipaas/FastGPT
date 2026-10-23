#!/usr/bin/env bash
# Upgrade server global gitnexus 1.6.5 -> 1.6.11 from local-produced tarball,
# resolving all deps from the internal registry (they are all present, incl.
# @ladybugdb/core-linux-x64@0.19.0). Skip onnxruntime-node native download.
set -u
R=http://npm.uedc.sangfor.com.cn:80
TARBALL=/home/ubuntu/AI_Builder_ENV/scripts/gitnexus-1.6.11.tgz
GN=/home/ubuntu/npm-global/lib/node_modules/gitnexus

echo "===== verify tarball ====="
ls -la "$TARBALL"
gzip -t "$TARBALL" && echo "GZIP_OK" || { echo "GZIP_BAD"; exit 1; }
tar -tzf "$TARBALL" | grep -E 'package/package.json$' | head -1
node -e "const t=require('tar');" 2>/dev/null || true
echo "tarball version: $(tar -xzOf "$TARBALL" package/package.json | grep '\"version\"' | head -1)"

echo "===== backup current 1.6.5 ====="
BEFORE=$(node -e "console.log(require('$GN/package.json').version)" 2>/dev/null || echo '?')
echo "current version = $BEFORE"
BK=/home/ubuntu/AI_Builder_ENV/scripts/gitnexus-1.6.5-backup.tgz
if [ "$BEFORE" = "1.6.5" ] && [ ! -f "$BK" ]; then
  tar -czf "$BK" -C /home/ubuntu/npm-global/lib/node_modules gitnexus && echo "BACKUP_OK $BK"
else
  echo "backup skipped (version=$BEFORE or backup exists)"
fi

echo "===== install 1.6.11 ====="
export PATH=/home/ubuntu/npm-global/bin:$PATH
ONNXRUNTIME_NODE_INSTALL=skip npm install -g "$TARBALL" --registry "$R" --no-audit --no-fund 2>&1 | tail -25
echo "INSTALL_EXIT=$?"

echo "===== verify ====="
echo "version now: $(gitnexus --version 2>&1)"
echo "resolved ladybug: $(node -e "console.log(require('/home/ubuntu/npm-global/lib/node_modules/gitnexus/node_modules/@ladybugdb/core/package.json').version)" 2>&1)"
echo "===== analyze flags present? ====="
gitnexus analyze --help 2>&1 | grep -oE -- '--(no-parse-cache|workers|index-only|force|embedding-base-url)' | sort -u
