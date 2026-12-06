// 改 Claude Code 的 ~/.claude/settings.json：只動 statusLine，其他欄位、順序、縮排照舊
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch (e) { if (e.code === 'ENOENT') return null; throw e } }

// 寫暫存檔再 rename：Claude Code 同時讀時不會讀到寫一半的檔
function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, text)
  try { fs.renameSync(tmp, file) } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
}

// 每次都重讀最新內容再改，不拿舊的快取蓋掉 Claude Code 剛寫的東西
function patchStatusLine(file, value) {
  let text = '{}\n'
  try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
  const obj = JSON.parse(text) // 解析失敗就丟出去，不覆寫壞檔
  if (value === undefined) delete obj.statusLine
  else obj.statusLine = value
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? 2
  atomicWrite(file, JSON.stringify(obj, null, indent) + (text.endsWith('\n') ? '\n' : ''))
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function enableStatusLine(file, backupFile, ours) {
  const cur = (readJson(file) ?? {}).statusLine
  // 已備份過（或目前就是我們的）就不再備份，免得把自己的設定當成原值
  if (!fs.existsSync(backupFile) && !same(cur, ours)) {
    fs.mkdirSync(path.dirname(backupFile), { recursive: true })
    atomicWrite(backupFile, JSON.stringify({ had: cur !== undefined, statusLine: cur ?? null }))
  }
  patchStatusLine(file, ours)
}

export function disableStatusLine(file, backupFile) {
  const b = readJson(backupFile)
  if (!b) return // 沒有備份＝沒開過，什麼都不動
  patchStatusLine(file, b.had ? b.statusLine : undefined)
  fs.rmSync(backupFile)
}

// node 的絕對路徑：Claude Code 跑 status line 時不一定有我們的 PATH
export function findNode(env = process.env) {
  for (const d of (env.PATH || env.Path || '').split(path.delimiter)) {
    const p = path.join(d, process.platform === 'win32' ? 'node.exe' : 'node')
    if (d && fs.existsSync(p)) return p
  }
  return null
}

export function ourStatusLine(home = os.homedir()) {
  const node = findNode()
  if (!node) throw new Error('找不到 node.exe（PATH 裡沒有）')
  const script = path.join(home, '.claude', 'skills', 'agents-widget', 'desktop', 'statusline.mjs')
  const q = p => `"${p.replace(/\\/g, '/')}"`
  return { type: 'command', command: `${q(node)} ${q(script)}` }
}
