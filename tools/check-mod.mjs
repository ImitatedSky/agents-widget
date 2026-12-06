// 列出還活著的 Claude Code 對話，哪些有載入 agents-widget 的 mod（有狀態檔）、哪些沒有。
// 用法：node check-mod.mjs [目前對話的 sessionId]   沒載入的行以 ✗ 開頭；第一個字是 ✗ 且帶 ← 的是目前這個對話
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const home = path.join(os.homedir(), '.claude')
const me = process.argv[2] || ''
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
let bad = 0
for (const f of fs.readdirSync(path.join(home, 'sessions')).filter(f => f.endsWith('.json'))) {
  let r; try { r = JSON.parse(fs.readFileSync(path.join(home, 'sessions', f), 'utf8')) } catch { continue }
  if (!r.sessionId || r.kind !== 'interactive' || (r.entrypoint || '').startsWith('sdk') || !alive(r.pid)) continue
  const ok = fs.existsSync(path.join(home, 'agents-widget', 'sessions', r.sessionId + '.json'))
  if (!ok) bad++
  console.log(`${ok ? '✓ 已載入' : '✗ 未載入'}  ${r.sessionId.slice(0, 8)}  ${r.entrypoint}  ${r.name || '(無名)'}  ${r.cwd}${r.sessionId === me ? '  ← 目前這個' : ''}`)
}
console.log(bad ? `${bad} 個對話沒載入 mod` : '全部都載入了')
