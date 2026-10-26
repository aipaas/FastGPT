#!/usr/bin/env bash
# Pre-install LadybugDB official extensions (fts / vector) for gitnexus, offline.
#
# Why: the deploy host cannot reach extension.ladybugdb.com, so gitnexus silently
# degrades — meta.capabilities ends up fts=unavailable / vectorSearch=exact-scan,
# and semantic search returns empty once embeddings exceed exactScanLimit (10k).
# Pipeline status stays "success" through all of that; only this check shows truth.
#
# The native lib resolves extensions from $HOME/.lbdb/extension/<ABI>/<platform>/
# <name>/lib<name>.lbug_extension. <ABI> is the *extension release*, NOT the
# @ladybugdb/core npm package version (0.19.0 vs 0.19.1 on the same install), so
# we make the lib itself reveal the directory by attempting one INSTALL under a
# throwaway HOME. Nothing else in this script guesses that segment.
#
# Usage (run as the user that owns the gitnexus index, on the target host):
#   scripts/install_lbug_extensions.sh [--home DIR] [--core DIR] [--check-only] [--force]
set -euo pipefail

VENDOR_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/vendor/lbug-ext" && pwd)"
TARGET_HOME="${HOME:-}"
CORE_DIR=""
CHECK_ONLY=0
FORCE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --home)       TARGET_HOME="$2"; shift 2 ;;
    --core)       CORE_DIR="$2"; shift 2 ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --force)      FORCE=1; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

[ -n "$TARGET_HOME" ] || { echo "!! 无法确定目标 HOME（用 --home 指定运行 gitnexus 的用户的 HOME）" >&2; exit 1; }

say() { printf '%s\n' "$*"; }
fail() { printf '!! %s\n' "$*" >&2; exit 1; }

# ---------- 1. locate @ladybugdb/core shipped by gitnexus ----------
if [ -z "$CORE_DIR" ]; then
  for c in \
    /home/ubuntu/npm-global/lib/node_modules/gitnexus/node_modules/@ladybugdb/core \
    /usr/lib/node_modules/gitnexus/node_modules/@ladybugdb/core \
    /usr/local/lib/node_modules/gitnexus/node_modules/@ladybugdb/core; do
    [ -d "$c" ] && { CORE_DIR="$c"; break; }
  done
fi
[ -n "$CORE_DIR" ] && [ -d "$CORE_DIR" ] || fail "找不到 @ladybugdb/core，请用 --core 指定（gitnexus 的 node_modules 内）"
say "core: $CORE_DIR (npm 包版本 $(node -e 'console.log(require(process.argv[1]).version)' "$CORE_DIR/package.json"))"

# ---------- 2. platform segment ----------
case "$(uname -s)/$(uname -m)" in
  Linux/x86_64)  PLATFORM=linux_amd64 ;;
  Linux/aarch64) PLATFORM=linux_arm64 ;;
  *) fail "不支持的平台 $(uname -s)/$(uname -m)；vendor 目前只随包携带 linux_amd64" ;;
esac
ls -d "$VENDOR_DIR"/*/$PLATFORM >/dev/null 2>&1 || fail "vendor 没有 $PLATFORM 的扩展件（需为 $(uname -s)/$(uname -m) 另行取件并登记 CHECKSUMS.md5）"
say "platform: $PLATFORM"

# ---------- 3. verify vendor payloads against CHECKSUMS.md5 ----------
cd "$VENDOR_DIR"
# tr -d '\r' so a CRLF'd manifest cannot masquerade as a checksum mismatch.
md5sum -c <(tr -d '\r' < CHECKSUMS.md5) || fail "vendor 扩展件与 CHECKSUMS.md5 不符（若差异只出现在这一份，先确认 .gitattributes 对 *.lbug_extension 的 binary 规则生效——autocrlf 会把 ELF 改坏）"

# ---------- 4. ask the native lib which ABI segment it wants ----------
PROBE_HOME="$(mktemp -d)"
PROBE_JS="$(mktemp)"
cat >"$PROBE_JS" <<'EOF'
// Run INSTALL so the native lib creates (and prints) the extension dir it expects.
const path = require('path');
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'package.json'), 'utf8'));
const lbug = require(path.join(process.argv[2], pkg.main || 'index.js'));
(async () => {
  const db = new lbug.Database(process.argv[3]);
  const conn = new lbug.Connection(db);
  try {
    await conn.query('INSTALL fts');
    console.log('INSTALL fts unexpectedly succeeded (host has egress)');
  } catch (e) {
    console.log('INSTALL fts => ' + String(e.message || e).replace(/\s+/g, ' ').slice(0, 160));
  }
  await conn.close();
  await db.close();
})().catch((e) => console.log('probe error: ' + e.message));
EOF
rm -rf "$PROBE_HOME/.lbdb"
HOME="$PROBE_HOME" node "$PROBE_JS" "$CORE_DIR" "$PROBE_HOME/probe.lbug" >/dev/null 2>&1 || true
ABI="$(find "$PROBE_HOME/.lbdb/extension" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | head -1 | xargs -r basename)"
rm -rf "$PROBE_HOME" "$PROBE_JS"
[ -n "$ABI" ] || fail "原生库未自证扩展 ABI 版本段（临时 HOME 里没建出 ~/.lbdb/extension/*）"
[ -d "$VENDOR_DIR/$ABI/$PLATFORM" ] || fail "原生库要求 $ABI/$PLATFORM，但 vendor 只有 $(ls "$VENDOR_DIR" | grep -v CHECKSUMS | tr '\n' ' ')——gitnexus 升级后需重新取件"
say "extension ABI segment: $ABI  (由原生库自证，不等于 core 包版本)"

DEST_ROOT="$TARGET_HOME/.lbdb/extension/$ABI/$PLATFORM"

# ---------- 5. check-only short circuit ----------
if [ "$CHECK_ONLY" = 1 ]; then
  MISSING=0
  for name in fts vector; do
    f="$DEST_ROOT/$name/lib$name.lbug_extension"
    if [ -f "$f" ]; then say "  present  $f"; else say "  MISSING  $f"; MISSING=1; fi
  done
  exit "$MISSING"
fi

# ---------- 6. install, never silently overwriting a different payload ----------
for name in fts vector; do
  src="$VENDOR_DIR/$ABI/$PLATFORM/lib$name.lbug_extension"
  dst="$DEST_ROOT/$name/lib$name.lbug_extension"
  mkdir -p "$DEST_ROOT/$name"
  if [ -f "$dst" ]; then
    if [ "$(md5sum "$dst" | cut -d' ' -f1)" = "$(md5sum "$src" | cut -d' ' -f1)" ]; then
      say "  unchanged $dst"; continue
    fi
    [ "$FORCE" = 1 ] || fail "$dst 已存在且内容与 vendor 不同——拒绝覆盖。确认要换请加 --force（换 core 版本后 LOAD 报 undefined symbol 才属于该换）"
    cp -f "$src" "$dst.tmp" && mv -f "$dst.tmp" "$dst"
  else
    cp "$src" "$dst"
  fi
  chmod 644 "$dst"
  say "  installed $dst"
done

# ---------- 7. verify LOAD + index build capability in the real HOME ----------
VERIFY_JS="$(mktemp)"
cat >"$VERIFY_JS" <<'EOF'
// Load both extensions and actually build a BM25 and an HNSW index on a scratch db.
const path = require('path');
const fs = require('fs');
const pkg = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'package.json'), 'utf8'));
const lbug = require(path.join(process.argv[2], pkg.main || 'index.js'));
(async () => {
  fs.rmSync(process.argv[3], { recursive: true, force: true });
  const db = new lbug.Database(process.argv[3]);
  const conn = new lbug.Connection(db);
  let bad = 0;
  for (const name of ['fts', 'vector']) {
    try { await conn.query('LOAD EXTENSION ' + name); console.log('OK   LOAD ' + name); }
    catch (e) { bad = 1; console.log('FAIL LOAD ' + name + ' => ' + String(e.message || e).replace(/\s+/g, ' ').slice(0, 200)); }
  }
  const ddl = [
    "CREATE NODE TABLE T(id INT64, txt STRING, vec FLOAT[4], PRIMARY KEY(id))",
    "CREATE (:T {id:1, txt:'快速检索 索引', vec:[0.1,0.2,0.3,0.4]})",
    "CALL CREATE_FTS_INDEX('T','TFTS',['txt'])",
    "CALL CREATE_VECTOR_INDEX('T','TVEC','vec')",
    "MATCH (t:T) RETURN count(*) AS c",
  ];
  for (const q of ddl) {
    try { await conn.query(q); }
    catch (e) { bad = 1; console.log('FAIL ' + q.slice(0, 40) + ' => ' + String(e.message || e).replace(/\s+/g, ' ').slice(0, 160)); }
  }
  console.log(bad ? 'VERIFY FAILED' : 'VERIFY OK  (fts + vector 均可 LOAD，且 FTS/HNSW 索引建得起来)');
  await conn.close();
  await db.close();
  fs.rmSync(process.argv[3], { recursive: true, force: true });
  process.exit(bad);
})().catch((e) => { console.log('verify error: ' + e.message); process.exit(1); });
EOF
SCRATCH_DB="$(mktemp -u /tmp/lbug-verify-XXXXXX.lbug)"
if HOME="$TARGET_HOME" node "$VERIFY_JS" "$CORE_DIR" "$SCRATCH_DB"; then
  say "完成：扩展已预置，gitnexus 在 load-only 策略下也能离线启用 FTS / 向量索引"
  say "后续：对已建好的索引补能力，用 gitnexus analyze <repo> --index-only --repair-fts（仅 FTS，秒级）；"
  say "      VECTOR 索引需 --force 重建（务必带上 GITNEXUS_EMBEDDING_URL/MODEL/API_KEY，否则会被判成换模型而失败）"
else
  fail "扩展文件已放置但 LOAD/建索引失败——多半 ABI 段与 core 不匹配，核对上面 FAIL 原文里的 undefined symbol"
fi
rm -f "$VERIFY_JS"
