// Claude Code status line：stdin 讀 Claude Code 給的 JSON，依 settings.json 的 statusLine.items 輸出一行。
// 只用 node 內建模組，不依賴 jq、bash；Claude Code 每次更新 status line 才執行一次，跑完就結束
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ALL = ['branch', 'model', 'context', 'fiveHour', 'sevenDay', 'duration']
const c = (code, s) => `\x1b[${code}m${s}\x1b[0m`

function branch(dir) {
  if (!dir) return ''
  // --no-optional-locks：不跟使用者手上的 git 指令搶 index.lock
  try { return execFileSync('git', ['-C', dir, '--no-optional-locks', 'branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 2000 }).trim() } catch { return '' }
}

function duration(ms) {
  const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60)
  return h ? `${h}h${m}m` : m ? `${m}m${t % 60}s` : `${t}s`
}

function line(input, items) {
  const parts = []
  const pct = v => v == null ? null : Math.round(v)
  for (const k of items) {
    if (k === 'branch') { const b = branch(input.workspace?.current_dir ?? input.cwd); if (b) parts.push(c('0;32', b)) }
    if (k === 'model' && input.model?.id) parts.push(c('0;36', input.model.id))
    if (k === 'context') { const p = pct(input.context_window?.used_percentage); if (p != null) parts.push(c(p >= 80 ? '0;31' : p >= 50 ? '0;33' : '0;34', `ctx:${p}%`)) }
    if (k === 'fiveHour') { const p = pct(input.rate_limits?.five_hour?.used_percentage); if (p != null) parts.push(c('0;35', `5h:${p}%`)) }
    if (k === 'sevenDay') { const p = pct(input.rate_limits?.seven_day?.used_percentage); if (p != null) parts.push(c('0;35', `7d:${p}%`)) }
    if (k === 'duration' && input.cost?.total_duration_ms != null) parts.push(c('0;90', duration(input.cost.total_duration_ms)))
  }
  return parts.join(' | ')
}

function items() {
  const dir = process.env.AGENTS_WIDGET_DIR || path.join(os.homedir(), '.claude', 'agents-widget')
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).statusLine?.items
    if (Array.isArray(v)) return v.filter(k => ALL.includes(k))
  } catch {}
  return ALL
}

// 順手把額度存給角色（對話泡泡下面的用量）：Claude Code 每次更新 status line 都會給最新值，不必另外打 API
function saveUsage(input) {
  const rl = input.rate_limits
  if (!rl) return
  const ms = v => v == null ? null : typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v) // 秒或毫秒或 ISO 字串
  const rateLimits = ['five_hour', 'seven_day'].filter(k => rl[k]?.used_percentage != null)
    .map(k => ({ kind: k, percentUsed: rl[k].used_percentage, resetsAt: ms(rl[k].resets_at) }))
  if (!rateLimits.length) return
  const dir = process.env.AGENTS_WIDGET_DIR || path.join(os.homedir(), '.claude', 'agents-widget')
  try { fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ at: Date.now(), rateLimits, model: input.model?.id })) } catch {}
}

let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', d => { raw += d })
process.stdin.on('end', () => {
  let input = {}
  try { input = JSON.parse(raw) } catch {}
  process.stdout.write(line(input, items()))
  saveUsage(input)
})
