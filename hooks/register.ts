import type { Register, EngineInterface } from 'claude-code'

// 每個 session 一份狀態檔，桌面程式（desktop/，Electron）每 0.7 秒讀一次 sessions/ 資料夾。
// 整份覆寫（$.fs 沒有 append），多個 session 各寫各的檔，不會互搶。
type Agent = { id: string; desc: string; status: 'running' | 'completed' | 'failed' | 'stopped' }
type State = {
  source: string // 哪個 agent 寫的；光球不依賴它做判斷，只用來顯示
  id: string
  title: string
  cwd: string
  status: 'idle' | 'working' | 'done' | 'attention'
  agents: Agent[]
  msg: string // 最新一則通知，含 {red:…}{green:…}{purple:…} 標記
  seq: number // 每則新通知 +1，光球靠它判斷「有新的」
  popup: boolean // 使用者正看著這個 session 時為 false：光球只變色、不冒泡泡
  jump: string[] // 點泡泡時跑的指令（~/.claude/agents-widget/config.json）
  time: number
  // 只在設定開啟「顯示用量」時寫；rateLimits 是帳號層級，光球取 at 最新的一份
  usage?: { at: number; rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]; context: { tokens?: number; window: number; percent?: number } }
}

const SUMMARY_PROMPT = `把下面這段 Claude Code 的回覆濃縮成桌面通知，1 到 2 行，每行 20 字以內，一律用繁體中文（台灣用語），不論回覆是什麼語言。
寫成重點短語，不寫完整句子、不解釋原因，例：「印表機又消失了（沒在廣播）」「需要你：關機再開，確認白燈亮，再說一聲」。
第 1 行：這一輪的結果或狀況，一眼看懂。只有需要使用者做事時才有第 2 行，以「需要你：」開頭，說具體要做什麼；不需要就只寫 1 行。
標色（只標真正要注意的，多數通知不需要紅色）：{red:失敗、出錯、被擋住} {green:成功、完成} {purple:ticket、檔名、分支}。請使用者確認或之後再看的事不要標紅。標記內不可出現 }。
只輸出通知本文，不要前言。

回覆：
`

// 模組變數在 reload 時清空；狀態以檔案為準，init 會讀回來
let st: State | undefined
let file = ''
let home = ''
let turnSeq = 0 // 每個主對話 turn 開始加 1：背景摘要回來時用來判斷是否已進入下一輪
let skip = false // 非互動式 session（claude -p、SDK）不追蹤，避免一次性指令塞滿清單

async function init($: EngineInterface): Promise<State> {
  if (st) return st
  home = ((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '').replace(/\\/g, '/')
  const id = await $.session.id()
  file = `${home}/.claude/agents-widget/sessions/${id}.json`
  try { st = JSON.parse(await $.fs.read(file)) as State } catch {}
  st ??= { source: 'claude-code', id, title: '', cwd: await $.session.cwd(), status: 'idle', agents: [], msg: '', seq: 0, popup: false, jump: [], time: Date.now() }
  return st
}

async function setStatus($: EngineInterface, status: State['status']) {
  const s = await init($)
  s.status = status
  await save($)
}

async function save($: EngineInterface) {
  if (!st || skip) return
  st.time = Date.now()
  await $.fs.write(file, JSON.stringify(st))
}

// /resume 顯示的名稱：customTitle 優先於 aiTitle；只讀 transcript 尾端 512KB（標題會週期性重寫在尾端）
async function sessionTitle($: EngineInterface, s: State) {
  try {
    const { transcriptPath } = await $.session.info()
    const { size } = await $.fs.stat(transcriptPath)
    const tail = await $.fs.read(transcriptPath, { offset: Math.max(0, size - 524288) })
    const t = [...tail.matchAll(/"customTitle":"([^"]+)"/g)].pop() ?? [...tail.matchAll(/"aiTitle":"([^"]+)"/g)].pop()
    if (t?.[1]) return t[1]
  } catch {}
  return s.title || s.cwd.split(/[\\/]/).pop() || 'Claude'
}

// config.json：依 CLAUDE_CODE_ENTRYPOINT 決定怎麼跳回 session、怎麼判斷使用者正在看
async function readConfig($: EngineInterface): Promise<Record<string, string[]>> {
  try { return JSON.parse(await $.fs.read(`${home}/.claude/agents-widget/config.json`)) } catch { return {} }
}

function fill(argv: string[] | undefined, s: State) {
  return (argv ?? []).map((a) => a.replace(/\{(id|title|pid)\}/g, (_, k) => (k === 'id' ? s.id : k === 'title' ? s.title : '0')))
}

async function notify($: EngineInterface, text: string, status: State['status'], force = false) {
  const s = await init($)
  s.title = await sessionTitle($, s)
  const cfg = await readConfig($)
  s.jump = fill(cfg[(await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? ''], s)
  const front = fill(cfg.front, s)
  let looking = false
  if (front.length && !force) try { looking = (await $.process.run(front, { timeoutMs: 5000 })).exitCode === 0 } catch {}
  s.msg = text
  s.status = status
  s.popup = !looking
  s.seq++
  await save($)
}

// Haiku 失敗時退回：回覆的前兩行非空白
async function summarize($: EngineInterface, answer: string) {
  const fallback = answer.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2)
    .map((l) => (l.length > 60 ? l.slice(0, 60) + '…' : l)).join('\n') || '完成'
  try {
    const r = await $.model.complete({ model: 'haiku', prompt: SUMMARY_PROMPT + (answer.length > 6000 ? answer.slice(0, 3000) + '\n…\n' + answer.slice(-3000) : answer), timeoutMs: 20000 })
    return r.isAnswered && r.text.trim() ? r.text.trim() : fallback
  } catch { return fallback }
}

// 權限模式自動放行時，判定一樣先回「詢問」再被放行（2026-12-04 誤報）：等一下，session 真的停在等使用者才通知
async function notifyIfWaiting($: EngineInterface, tool: string) {
  await $.clock.sleep(1500)
  if ((await $.session.info()).state?.status !== 'waiting') return
  await notify($, `{red:等你同意權限}
要執行 ${tool.replace(/[{}]/g, '')}`, 'attention', true)
  // 使用者回應後同一輪還會繼續跑：等提示消失再改回 working，不然角色會一直紅著（最多等 30 分鐘）
  for (let i = 0; i < 1800 && (await $.session.info()).state?.status === 'waiting'; i++) await $.clock.sleep(1000)
  if (st?.status === 'attention') await setStatus($, 'working')
}

// 每輪讀一次設定：使用者在設定頁關掉後下一輪就停，不必重開 session；讀不到視為關閉
async function usageOn($: EngineInterface) {
  try { return JSON.parse(await $.fs.read(`${home}/.claude/agents-widget/settings.json`)).usage === true } catch { return false }
}

// 不傳 breakdown：只取引擎手上的數字，不多打 API
async function readUsage($: EngineInterface, s: State) {
  if (!(await usageOn($))) { delete s.usage; return }
  try {
    const u = await $.session.usage()
    s.usage = {
      at: Date.now(),
      rateLimits: u.rateLimits.map(({ kind, percentUsed, resetsAt }) => ({ kind, percentUsed, resetsAt })),
      context: { tokens: u.context.tokens, window: u.context.window, percent: u.context.percent },
    }
  } catch {}
}

async function onTurnEnd($: EngineInterface, reason: string, answer: string) {
  if (skip) return
  const myTurn = turnSeq
  await readUsage($, await init($))
  const msg = reason === 'answer' ? await summarize($, answer) : `{red:這一輪異常結束}（${reason}）`
  // 摘要最多 20 秒；這期間使用者已送出下一句的話，保留新一輪的 working，只更新通知內容
  // 一般回合結束一律 done；紅框（attention）只留給選擇題、權限確認與異常結束，不看摘要裡有沒有紅字
  const status = turnSeq !== myTurn ? (await init($)).status : reason === 'answer' ? 'done' : 'attention'
  await notify($, msg, status)
}

async function onAgentReport($: EngineInterface, agentId: string, type: string, status: Agent['status'], text: string) {
  if (skip) return
  const s = await init($)
  const a = s.agents.find((x) => x.id === agentId)
  const desc = (a?.desc ?? type).replace(/}/g, '')
  if (a) a.status = status
  const ok = status === 'completed'
  // 主對話正在等使用者決定時，不讓 agent 完成的通知蓋掉它
  if (ok && s.status === 'attention') { await save($); return }
  const head = ok ? `{green:背景 agent 完成}：{purple:${desc}}` : `{red:背景 agent ${status === 'failed' ? '失敗' : '已停止'}}：{purple:${desc}}`
  const body = ok ? (await summarize($, text)).split('\n')[0] : ''
  await notify($, [head, body].filter(Boolean).join('\n'), ok ? (s.status === 'working' ? 'working' : 'done') : 'attention')
}

// 直接執行 electron.exe（不經 shell）；desktop/ 經由 skills 連結找到，已在執行時 --ensure 會自己結束
async function startAvatar($: EngineInterface) {
  const app = `${home}/.claude/skills/agents-widget/desktop`
  try { await $.process.run([`${app}/node_modules/electron/dist/electron.exe`, app, '--ensure'], { timeoutMs: 10000 }); return true } catch { return false }
}

export const register: Register = (on) => {
  // 光球不在就叫起來；--ensure 自己用 mutex 判斷、背景啟動後馬上結束
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    skip = ((await $.env.get('CLAUDE_CODE_ENTRYPOINT')) ?? '').startsWith('sdk') // VS Code 對話的 isInteractive、surface 也是空的，不能拿來判斷
    if (skip) return r
    await setStatus($, 'idle')
    await startAvatar($)
    // 關掉角色後可用 /avatar 叫回來
    await $.command.register({ name: 'avatar', description: '開啟桌面角色（agents-widget）', immediate: true })
    return r
  })

  on('command.run', { command: 'avatar' }, async ($) => {
    await init($)
    return { text: (await startAvatar($)) ? '桌面角色已開啟（已在執行則不變）' : '開不起來：找不到 Electron，請在 agents-widget/desktop 執行 npm install' }
  })

  on('session.end', async ($, e, next) => {
    const r = await next(e)
    await init($)
    try { await $.fs.remove(file) } catch {}
    return r
  })

  on('turn.start', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId === undefined) { turnSeq++; await setStatus($, 'working') }
    return r
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    if (e.agentId !== undefined) return r
    if (e.isAborted) { await setStatus($, 'idle'); return r } // 使用者自己按中斷，人就在旁邊
    void onTurnEnd($, e.reason, e.answer) // 不擋 turn 結束：摘要在背景做
    return r
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if ('agentId' in r && r.agentId) {
      const s = await init($)
      s.agents = [...s.agents.filter((a) => a.status === 'running'), { id: r.agentId, desc: e.description || e.subagentType, status: 'running' }]
      await save($)
    }
    return r
  })

  on('agent.report', async ($, e, next) => {
    const r = await next(e)
    if (e.parentAgentId === undefined) void onAgentReport($, e.agentId, e.subagentType, e.status, e.text) // 只管回報給主對話的
    return r
  })

  // 等使用者選擇（AskUserQuestion）：工具執行期間就是對話停下來等人，結束後回到 working
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    if (e.agentId === undefined && !skip) {
      const q = ((e.questions ?? []).map((x) => x.question).filter(Boolean)[0] ?? '').replace(/[{}]/g, '') // 大括號會被當成標色標記
      void notify($, `{red:等你決定}\n${q.length > 80 ? q.slice(0, 80) + '…' : q}`, 'attention', true)
    }
    const r = await next(e)
    if (e.agentId === undefined && !skip) await setStatus($, 'working')
    return r
  })

  // 權限確認視窗：權限判定結果是「問人」（會跳出確認框）時通知。
  // 不用 classic.Notification：公司內建的資安 plugin 排在前面，會略過我們的 hook
  on('tool.check', async ($, e, next) => {
    const r = await next(e)
    if (r.decision === 'ask' && e.approver === 'person' && e.agentId === undefined && e.tool !== 'AskUserQuestion' && !skip)
      void notifyIfWaiting($, e.tool)
    return r
  })
}
