#!/usr/bin/env bash
# 検査をまとめて走らせる。事前に tests/server.mjs を上げておくこと
set -u
cd "$(dirname "$0")/.."
出す () { echo "===== $1 ====="; node "$1" 2>&1 | grep -E "NG|失敗|すべて通った|Error:|Timeout" | head -8; }

# APIの検査（自分で中身を空にする）
for f in tests/t-bmove.js tests/t-bcount.js tests/t-kin.js tests/t-amt.js tests/t-dashamt.js tests/t-csvfile.js tests/t-duefix.js tests/t-zip.js tests/t-arrears.js tests/t-kimari.js tests/t-tel.js tests/t-today.js tests/t-contact.js tests/t-inbox.js tests/t-lease.js; do 出す "$f"; done

# 画面の検査（狙った形を作ってから）
node tests/bm-seed.mjs >/dev/null 2>&1; 出す tests/t-bmoveui.mjs
node tests/bc-seed.mjs >/dev/null 2>&1; 出す tests/t-bcountui.mjs
node tests/kin-seed.mjs >/dev/null 2>&1; 出す tests/t-kinui.mjs
node tests/pm-seed.mjs  >/dev/null 2>&1; 出す tests/t-pmui.mjs
node tests/sum-seed.mjs >/dev/null 2>&1; 出す tests/t-sumui.mjs
node tests/amt-seed.mjs >/dev/null 2>&1; 出す tests/t-amtui.mjs
node tests/da-seed.mjs  >/dev/null 2>&1; 出す tests/t-dashamtui.mjs
出す tests/t-csvfileui.mjs
node tests/pin-seed.mjs >/dev/null 2>&1; 出す tests/t-pinui.mjs
node tests/sp-seed.mjs  >/dev/null 2>&1; 出す tests/t-splitui.mjs
node tests/eng-seed.mjs >/dev/null 2>&1; 出す tests/t-engui.mjs
node tests/zip-seed.mjs >/dev/null 2>&1; 出す tests/t-zipui.mjs
node tests/calc-seed.mjs >/dev/null 2>&1; 出す tests/t-calcui.mjs
node tests/arr-seed.mjs  >/dev/null 2>&1; 出す tests/t-arrearsui.mjs
node tests/kimari-seed.mjs >/dev/null 2>&1; 出す tests/t-kimariui.mjs
node tests/tel-seed.mjs  >/dev/null 2>&1; 出す tests/t-telui.mjs
node tests/ap-seed.mjs   >/dev/null 2>&1; 出す tests/t-apui.mjs
node tests/ib-seed.mjs   >/dev/null 2>&1; 出す tests/t-ibui.mjs
node tests/memo-wide-seed.mjs >/dev/null 2>&1; 出す tests/t-memowide.mjs
node tests/lease-seed.mjs >/dev/null 2>&1; 出す tests/t-leaseui.mjs
