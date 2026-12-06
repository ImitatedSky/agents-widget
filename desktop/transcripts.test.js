// 未載入 mod 的 session 掃描的自我檢查：node --test transcripts.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { scanTranscripts } from './transcripts.js'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-registry-'))
fs.mkdirSync(path.join(home, 'sessions')); fs.mkdirSync(path.join(home, 'projects', 'proj'), { recursive: true })
const cfg = { 'claude-vscode': ['focus-wt.exe', '{title}', 'vscode://x?session={id}'] }
const reg = (name, o) => fs.writeFileSync(path.join(home, 'sessions', name + '.json'), JSON.stringify({ kind: 'interactive', entrypoint: 'claude-vscode', cwd: 'c:\\p', statusUpdatedAt: 1, ...o }))
const transcript = (id, lines) => fs.writeFileSync(path.join(home, 'projects', 'proj', id + '.jsonl'), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
const answer = t => ({ type: 'assistant', message: { content: [{ type: 'text', text: t }] } })
const find = (r, id) => r.find(s => s.id === id)

test('只列活著、互動式、非 sdk、沒被 mod 追蹤的 session；.key 不讀', () => {
  reg('1', { pid: process.pid, sessionId: 'live', status: 'idle', name: 'live-name' })
  reg('2', { pid: 2 ** 22 + 12345, sessionId: 'dead', status: 'idle' })        // 不存在的 pid
  reg('3', { pid: process.pid, sessionId: 'sdk', status: 'idle', entrypoint: 'sdk-cli' })
  reg('4', { pid: process.pid, sessionId: 'tracked', status: 'idle' })
  fs.writeFileSync(path.join(home, 'sessions', '1.secret.key'), 'do-not-read')
  const r = scanTranscripts(new Set(['tracked']), cfg, home)
  assert.deepEqual(r.map(s => s.id), ['live'])
  assert.equal(r[0].title, 'live-name') // 沒有對話紀錄時用登記表的名稱
  assert.deepEqual(r[0].jump, ['focus-wt.exe', 'live-name', 'vscode://x?session=live'])
})

test('busy → idle 摘要回來後發一則通知；摘要失敗用最後回覆前兩行；標題取對話紀錄', async () => {
  process.env.AGENTS_WIDGET_CLAUDE = path.join(home, 'no-claude.exe') // 不真的呼叫 Haiku，走失敗後備
  transcript('turn', [{ aiTitle: '示範對話' }, answer('先前的回覆')])
  reg('5', { pid: process.pid, sessionId: 'turn', status: 'busy' })
  let s = find(scanTranscripts(new Set(), cfg, home), 'turn')
  assert.equal(s.status, 'working'); assert.equal(s.seq, 0); assert.equal(s.title, '示範對話')
  transcript('turn', [{ aiTitle: '示範對話' }, answer('先前的回覆'), answer('第一行 {x}\n第二行\n第三行')])
  reg('5', { pid: process.pid, sessionId: 'turn', status: 'idle' })
  s = find(scanTranscripts(new Set(), cfg, home), 'turn')
  assert.equal(s.seq, 0) // 摘要還沒回來
  await new Promise(r => setTimeout(r, 500))
  s = find(scanTranscripts(new Set(), cfg, home), 'turn')
  assert.equal(s.status, 'done'); assert.equal(s.seq, 1); assert.equal(s.msg, '第一行 x\n第二行')
})

test('waiting 視為需要你；第一次看到就是 idle 的不發通知', () => {
  reg('6', { pid: process.pid, sessionId: 'wait', status: 'waiting' })
  reg('7', { pid: process.pid, sessionId: 'quiet', status: 'idle' })
  const r = scanTranscripts(new Set(), cfg, home)
  assert.equal(find(r, 'wait').status, 'attention')
  assert.equal(find(r, 'quiet').seq, 0)
})
