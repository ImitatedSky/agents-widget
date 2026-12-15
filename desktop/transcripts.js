// 沒載入 mod 的對話（mod 安裝前就開著的 Claude Code session）。
// 以 Claude Code 自己的登記表 ~/.claude/sessions/<pid>.json 為準：只列還活著的 session，狀態用登記表的 status；
// 對話紀錄 ~/.claude/projects/*/<sessionId>.jsonl 只用來取標題與回合結束時的通知內容（回合結束時另起 claude -p 用 Haiku 摘要）。
// 同資料夾的 *.key 一律不碰。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'

const HOME = path.join(os.homedir(), '.claude')
const TAIL = 256 * 1024                  // 對話紀錄只讀檔尾：可能幾十 MB
const STATUS = { busy: 'working', waiting: 'attention' } // 其餘（idle 等）視為閒置
const known = new Map()                  // sessionId → { status, seq, msg, title, transcript }

const alive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } } // EPERM＝存在但無權限

// 從對話紀錄檔尾取最後的標題與最後一段回覆
function readTail(file) {
  const size = fs.statSync(file).size, len = Math.min(size, TAIL), buf = Buffer.alloc(len)
  const fd = fs.openSync(file, 'r')
  try { fs.readSync(fd, buf, 0, len, size - len) } finally { fs.closeSync(fd) }
  const lines = buf.toString('utf8').split('\n')
  if (len < size) lines.shift() // 第一行可能被切一半
  let title = '', lastText = ''
  for (const l of lines) {
    if (!l) continue
    let e; try { e = JSON.parse(l) } catch { continue }
    if (e.customTitle) title = e.customTitle
    else if (e.aiTitle && !title) title = e.aiTitle
    if (e.type === 'assistant' && !e.isSidechain) {
      const t = [].concat(e.message?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim()
      if (t) lastText = t
    }
  }
  return { title, lastText }
}

function findTranscript(projects, id) {
  try {
    for (const d of fs.readdirSync(projects)) {
      const f = path.join(projects, d, id + '.jsonl')
      if (fs.existsSync(f)) return f
    }
  } catch {}
  return ''
}

// 對話最後一則回覆用的模型；只讀檔尾 256KB，長對話也不用整檔讀
export function lastModel(id, home = HOME) {
  const f = findTranscript(path.join(home, 'projects'), id)
  if (!f) return ''
  try {
    const fd = fs.openSync(f, 'r'), size = fs.fstatSync(fd).size, n = Math.min(size, 262144), buf = Buffer.alloc(n)
    fs.readSync(fd, buf, 0, n, size - n); fs.closeSync(fd)
    return [...buf.toString('utf8').matchAll(/"model":"(claude-[^"]+)"/g)].at(-1)?.[1] || ''
  } catch { return '' }
}

function rawSummary(text) {
  const lines = text.replace(/[{}`*#]/g, '').split('\n').map(s => s.trim()).filter(Boolean).slice(0, 2)
  return lines.map(s => (s.length > 60 ? s.slice(0, 60) + '…' : s)).join('\n') || '回合結束'
}

// 與 hooks/register.ts 的 SUMMARY_PROMPT 保持一致
const PROMPT = `把下面這段 Claude Code 的回覆濃縮成桌面通知，1 到 2 行，每行 20 字以內，一律用繁體中文（台灣用語），不論回覆是什麼語言。
寫成重點短語，不寫完整句子、不解釋原因，例：「印表機又消失了（沒在廣播）」「需要你：關機再開，確認白燈亮，再說一聲」。
第 1 行：這一輪的結果或狀況，一眼看懂。只有需要使用者做事時才有第 2 行，以「需要你：」開頭，說具體要做什麼；不需要就只寫 1 行。
標色（只標真正要注意的，多數通知不需要紅色）：{red:失敗、出錯、被擋住} {green:成功、完成} {purple:ticket、檔名、分支}。請使用者確認或之後再看的事不要標紅。標記內不可出現 }。
只輸出通知本文，不要前言。

回覆：
`

// 另起一個不載入 plugin／MCP 的 claude -p（約 10 秒）；失敗就用原文前兩行
function logFail(err, out, stderr, ms) {
  if (process.env.AGENTS_WIDGET_CLAUDE) return // 測試用假 claude，別寫進使用者真的 error.log
  const s = `${new Date().toISOString()} 摘要失敗 ${ms}ms code=${err?.code} killed=${err?.killed} out=${JSON.stringify(String(out).slice(0, 200))} stderr=${JSON.stringify(String(stderr).slice(0, 300))}\n`
  try { fs.appendFileSync(path.join(HOME, 'agents-widget', 'error.log'), s) } catch {}
}

function summarize(text, done) {
  if (!text) return done('回合結束')
  const t0 = Date.now()
  const p = execFile(process.env.AGENTS_WIDGET_CLAUDE || 'claude',
    ['-p', '--model', 'haiku', '--no-session-persistence', '--tools', '""', '--safe-mode', '--strict-mcp-config'],
    { timeout: 60000, windowsHide: true, shell: true }, // Windows 的 claude 是 claude.cmd，不經 shell 執行不到；shell 會吃掉空字串，所以 --tools 傳 '""'
    (err, out, stderr) => {
      if (err || !out.trim()) logFail(err, out, stderr, Date.now() - t0)
      done(!err && out.trim() ? out.trim() : rawSummary(text))
    })
  p.stdin.end(PROMPT + (text.length > 6000 ? text.slice(0, 3000) + '\n…\n' + text.slice(-3000) : text))
}

// skip：已有狀態檔（mod 在追蹤）的 sessionId；config：跳回指令表（同 mod 用的 config.json）
export function scanTranscripts(skip, config, home = HOME) {
  const out = [], seenNow = new Set()
  let files = []
  try { files = fs.readdirSync(path.join(home, 'sessions')).filter(f => f.endsWith('.json')) } catch { return out }
  for (const f of files) {
    let r; try { r = JSON.parse(fs.readFileSync(path.join(home, 'sessions', f), 'utf8')) } catch { continue } // 寫到一半，下次再讀
    const id = r.sessionId, ep = r.entrypoint || ''
    if (!id || skip.has(id) || r.kind !== 'interactive' || ep.startsWith('sdk') || !alive(r.pid)) continue
    seenNow.add(id)
    const status = STATUS[r.status] || 'idle'
    let k = known.get(id)
    if (!k) k = { status, seq: 0, msg: '', title: '', transcript: findTranscript(path.join(home, 'projects'), id) }
    const ended = k.status === 'working' && status !== 'working' // 工作中 → 不再工作＝回合結束
    if (ended || !k.title) {
      try {
        const t = k.transcript ? readTail(k.transcript) : { title: '', lastText: '' }
        k.title = t.title || k.title
        if (ended) summarize(t.lastText, msg => { k.msg = msg; k.seq++ }) // 摘要回來才算新通知
      } catch {}
    }
    k.status = status
    known.set(id, k)
    const title = k.title || r.name || ''
    const fill = argv => (argv || []).map(a => a.replace(/\{(id|title|pid)\}/g, (_, n) => (n === 'id' ? id : n === 'title' ? title : String(r.pid))))
    out.push({
      source: 'claude-code', id, title, cwd: r.cwd || '',
      status: status === 'idle' && k.seq ? 'done' : status,
      agents: [], msg: k.msg, seq: k.seq, popup: true, jump: fill(config[ep]), time: r.statusUpdatedAt || r.startedAt || 0,
    })
  }
  for (const id of known.keys()) if (!seenNow.has(id)) known.delete(id) // 關掉的 session 不再追
  return out
}
