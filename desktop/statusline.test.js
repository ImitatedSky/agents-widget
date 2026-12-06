// node --test：只用暫存檔，不碰使用者真的 ~/.claude/settings.json
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { enableStatusLine, disableStatusLine } from './statusline-config.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aw-sl-'))
const OURS = { type: 'command', command: '"C:/node.exe" "C:/x/statusline.mjs"' }

test('只動 statusLine，開了再關回到原檔（含縮排與其他欄位）', () => {
  const d = tmp(), f = path.join(d, 'settings.json'), b = path.join(d, 'backup.json')
  const orig = '{\n    "model": "opus",\n    "statusLine": {\n        "type": "command",\n        "command": "bash old.sh"\n    },\n    "env": {\n        "A": "1"\n    }\n}\n'
  fs.writeFileSync(f, orig)
  enableStatusLine(f, b, OURS)
  const on = JSON.parse(fs.readFileSync(f, 'utf8'))
  assert.deepEqual(on, { model: 'opus', statusLine: OURS, env: { A: '1' } })
  assert.match(fs.readFileSync(f, 'utf8'), /^ {4}"model"/m) // 縮排沿用 4 格
  enableStatusLine(f, b, OURS) // 再開一次不能把我們的設定當成原值備份
  disableStatusLine(f, b)
  assert.equal(fs.readFileSync(f, 'utf8'), orig)
  assert.ok(!fs.existsSync(b))
})

test('原本沒有 statusLine：關閉時刪掉欄位', () => {
  const d = tmp(), f = path.join(d, 'settings.json'), b = path.join(d, 'backup.json')
  const orig = '{\n  "a": 1\n}'
  fs.writeFileSync(f, orig)
  enableStatusLine(f, b, OURS)
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')).statusLine, OURS)
  disableStatusLine(f, b)
  assert.equal(fs.readFileSync(f, 'utf8'), orig)
})

test('沒開過就關：不動檔案；設定檔壞掉：丟錯不覆寫', () => {
  const d = tmp(), f = path.join(d, 'settings.json'), b = path.join(d, 'backup.json')
  fs.writeFileSync(f, '{"a":1}')
  disableStatusLine(f, b)
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":1}')
  fs.writeFileSync(f, '{ broken')
  assert.throws(() => enableStatusLine(f, b, OURS))
  assert.equal(fs.readFileSync(f, 'utf8'), '{ broken')
  assert.deepEqual(fs.readdirSync(d).filter(x => x.endsWith('.tmp')), [])
})

test('status line 腳本只輸出勾選項目', () => {
  const d = tmp()
  fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ statusLine: { items: ['model', 'fiveHour'] } }))
  const input = { model: { id: 'm1' }, context_window: { used_percentage: 51 }, rate_limits: { five_hour: { used_percentage: 32.4 } } }
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, 'statusline.mjs')], { input: JSON.stringify(input), env: { ...process.env, AGENTS_WIDGET_DIR: d }, encoding: 'utf8' })
  assert.equal(r.stdout.replace(/\x1b\[[\d;]*m/g, ''), 'm1 | 5h:32%')
})
