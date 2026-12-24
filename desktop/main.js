// agents-widget 桌面程式（Electron main）：讀 ~/.claude/agents-widget/sessions/*.json，驅動角色、泡泡、清單。
// 角色視窗（orb）一直在畫；泡泡與清單（panel）、設定（settings）只在有內容時存在，不跑動畫。
import { app, BrowserWindow, ipcMain, screen, shell, Menu, Tray, nativeImage } from 'electron'
import { spawn, execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { scanTranscripts, lastModel } from './transcripts.js'
import { enableStatusLine, disableStatusLine, ourStatusLine } from './statusline-config.js'

const here = path.dirname(fileURLToPath(import.meta.url))
// 角色是從某個 Claude Code 對話啟動的，會繼承它的環境變數（NO_COLOR、CLAUDE_CODE_SESSION_ID…）。
// 清掉，否則角色開出來的 claude 會變黑白、以為自己是那個對話的子程序。CLAUDE_CONFIG_DIR 是使用者自己設的，保留
for (const k of Object.keys(process.env)) if ((/^CLAUDE/.test(k) && k !== 'CLAUDE_CONFIG_DIR') || k === 'NO_COLOR' || k === 'GIT_TERMINAL_PROMPT') delete process.env[k]
// AGENTS_WIDGET_DIR 只給測試：測試實例用暫存資料夾，不碰使用者的狀態檔與設定
const DIR = process.env.AGENTS_WIDGET_DIR || path.join(os.homedir(), '.claude', 'agents-widget')
const SESS = path.join(DIR, 'sessions')
const ON_FILE = path.join(DIR, 'on.json')
const SETTINGS_FILE = path.join(DIR, 'settings.json')
// 測試實例（AGENTS_WIDGET_DIR）改寫暫存資料夾裡的副本，絕不碰使用者真的 Claude Code 設定
const CLAUDE_SETTINGS = process.env.AGENTS_WIDGET_DIR ? path.join(DIR, 'claude-settings.json') : path.join(os.homedir(), '.claude', 'settings.json')
const SL_BACKUP = path.join(DIR, 'statusline-backup.json')
const SL_ITEMS = ['branch', 'model', 'context', 'fiveHour', 'sevenDay', 'duration']
const PRIORITY = { attention: 3, working: 2, done: 1, idle: 0 }
const MARGIN = 8            // 角色視窗四周留白，hover 放大 7% 才不會被切掉
const ORB = 120 + MARGIN * 2
const SET_W = 420 // 設定視窗寬
// 還沒有標題的 session 顯示資料夾名稱，不顯示整串路徑
const folderName = p => (p || '').split(/[\\/]/).filter(Boolean).pop() || ''
const displayTitle = x => x.title || (x.seq ? '' : '新對話（尚未開始）· ') + folderName(x.cwd)
const DEFAULTS = { skin: 'aicloud', idleFps: 8, busyFps: 20, fontSize: 12, bubbleWidth: 320, bubbleOpacity: 94, fpsMode: 'auto', autoCpuLimit: 15, theme: 'dark', usage: false, statusLine: { enabled: true, items: SL_ITEMS } }
// 自動幀率的三級：標準 → 省電 → 更省；只改送給角色的幀率，不動使用者存的手動值
const AUTO_FPS = [[8, 20], [4, 12], [2, 8]]

// 實測（i7-1260P）：小型透明視窗用軟體合成，CPU 比走顯示卡少約 1/3（顯示卡路徑每幀要回讀到 CPU）
app.disableHardwareAcceleration()
// 少開行程省記憶體：沒用顯示卡也沒用網路，GPU（軟體合成）與網路服務併進主行程
app.commandLine.appendSwitch('in-process-gpu')
app.commandLine.appendSwitch('enable-features', 'NetworkServiceInProcess2')

// 拿掉 Electron 預設選單：它的 Ctrl +/- 會縮放頁面，但視窗大小是固定算好的，縮了版面會跑掉
Menu.setApplicationMenu(null)

// --- 單一實例；--ensure：mod 每個 session 開頭叫一次，已在跑就結束，否則另起一份後立刻結束，不讓 mod 等 ---
if (!app.requestSingleInstanceLock()) app.exit(0)
else if (process.argv.includes('--ensure')) {
  app.releaseSingleInstanceLock()
  spawn(process.execPath, [app.getAppPath()], { detached: true, stdio: 'ignore' }).unref()
  app.exit(0)
} else app.whenReady().then(start)

// 沒接住的錯誤寫進 error.log，不跳對話框：計時器裡的錯誤每 50ms 觸發一次，對話框會一直跳
const logFile = (...a) => { try { fs.appendFileSync(path.join(DIR, 'error.log'), `${new Date().toISOString()} ${a.map(v => v?.stack || v).join(' ')}\n`) } catch {} }
process.on('uncaughtException', e => logFile(e))

// 不讓任何視窗被導到別的頁面或開新視窗：外觀是任意 JS，導走後新頁面仍有 preload 的 api
app.on('web-contents-created', (_, wc) => {
  wc.on('did-finish-load', () => wc.setZoomLevel(0)) // 縮放值會存檔，舊版縮過的要還原
  wc.on('will-navigate', e => e.preventDefault())
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
})

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return null } }
const readText = n => { try { return fs.readFileSync(path.join(DIR, n), 'utf8').trim() } catch { return null } }
const write = (f, s) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s) } catch (e) { console.error('寫檔失敗', f, e) } }

let settings = { ...DEFAULTS, ...readJson(SETTINGS_FILE) }
let settingsText = ''
let onState = { all: true, on: [], off: [] }
let sessions = []
const seen = new Map(), acked = new Map() // 已冒過泡泡的 seq／使用者看過的 seq
let first = true, listOpen = false, listClosedAt = 0
let orb, panel, settingsWin, sessionsWin, tray, skinNames = []
let lastOrbState = '', lastPanelData = '', lastLimits = '', lastShown = ''
// 結束程式時視窗會先銷毀，計時器與 IPC 可能還會再跑一輪；碰視窗前都先確認還活著
const alive = w => !!w && !w.isDestroyed()
const send = (w, ch, ...a) => { if (alive(w)) w.webContents.send(ch, ...a) }
const shut = w => { if (alive(w)) w.close() }

const isOn = id => !onState.off.includes(id) && (onState.all || onState.on.includes(id))
const isUnread = x => (acked.get(x.id) ?? -1) < x.seq
const running = x => (x.agents || []).filter(a => a.status === 'running')
// 關掉通知或已讀的 session 不讓角色變綠／變紅
function effective(x) {
  if ((x.status === 'done' || x.status === 'attention') && (!isOn(x.id) || !isUnread(x))) return 'idle'
  return x.status in PRIORITY ? x.status : 'idle'
}

// 沒載入 mod 的舊對話：讀 Claude Code 對話紀錄推斷狀態，每 3 秒一次（poll 是 0.7 秒）
let legacyAt = 0, legacyList = []
function legacy(tracked) {
  if (process.env.AGENTS_WIDGET_NO_TRANSCRIPTS) return [] // 測試用：不掃使用者真的對話紀錄
  if (Date.now() - legacyAt < 3000) return legacyList
  legacyAt = Date.now()
  try { legacyList = scanTranscripts(new Set(tracked.map(x => x.id)), readJson(path.join(DIR, 'config.json')) || {}) } catch (e) { console.error('掃描對話紀錄失敗', e) }
  return legacyList
}

const history = new Map() // sessionId → [{ msg, time }]，最多 5 則
// 清單上按叉叉的通知（session id + 內容）；存檔，角色重開後也不再出現；只留最近 200 筆
const DISMISSED_FILE = path.join(DIR, 'dismissed.json')
let dismissed = readJson(DISMISSED_FILE) || []
let pollN = 0
function poll() {
  if (orbHidden && pollN++ % 2) return // 隱藏模式下每 1.4 秒讀一次就好，省下一半喚醒；通知最多晚 0.7 秒
  const list = []
  let files = []
  try { files = fs.readdirSync(SESS).filter(f => f.endsWith('.json')) } catch {}
  for (const f of files) {
    const p = path.join(SESS, f)
    try {
      // shortcut: session 異常結束不會刪檔，24 小時沒更新就當不存在；要清就刪 sessions/ 下的檔
      if (Date.now() - fs.statSync(p).mtimeMs > 864e5) continue
      const x = JSON.parse(fs.readFileSync(p, 'utf8'))
      if (x && x.id) list.push(x)
    } catch {} // 寫到一半的檔，下一輪再讀
  }
  // 剛開、還沒送過訊息的新對話（閒置、沒標題、沒通知）不列出，有動靜才出現
  sessions = [...list, ...legacy(list)].filter(x => !(x.status === 'idle' && !x.seq && !x.title && !running(x).length)).sort((a, b) => (b.time || 0) - (a.time || 0))
  const on = readJson(ON_FILE)
  if (on) onState = { all: !!on.all, on: on.on || [], off: on.off || [] } // 讀失敗沿用上一次
  try {
    const s = fs.readFileSync(SETTINGS_FILE, 'utf8')
    if (s !== settingsText) { settingsText = s; settings = { ...settings, ...JSON.parse(s) }; broadcastSettings() }
  } catch {}
  for (const x of sessions) {
    if (x.msg) { // 每個 session 留最近 5 則通知，單擊角色列出全部 session 合起來最新的 5 則（只存在記憶體，重開就沒了）
      const h = history.get(x.id) ?? []
      if (h.at(-1)?.msg !== x.msg) { h.push({ msg: x.msg, time: x.time || Date.now() }); history.set(x.id, h.slice(-5)) }
      // 按過叉叉的留在陣列裡（上一行才不會又把它加回來），只是不送去清單
      for (const n of h) n.hidden = dismissed.includes(`${x.id}\n${n.msg}`)
    }
    const old = seen.get(x.id) ?? 0
    if (x.seq > old && x.popup && !first && x.msg && isOn(x.id)) bubble(x)
    if (first && !seen.has(x.id)) acked.set(x.id, x.seq) // 啟動前的舊通知不算未讀
    seen.set(x.id, x.seq)
  }
  first = false
  refresh()
}

function refresh() {
  const top = sessions.map(effective).sort((a, b) => PRIORITY[b] - PRIORITY[a])[0] ?? 'idle'
  const st = JSON.stringify({ status: top, agents: sessions.reduce((n, x) => n + running(x).length, 0) })
  if (st !== lastOrbState) { lastOrbState = st; send(orb, 'state', JSON.parse(st)) }
  const data = JSON.stringify(sessions.map(x => ({
    id: x.id, title: displayTitle(x), eff: effective(x), on: isOn(x.id), time: x.time || 0,
    history: (history.get(x.id) ?? []).filter(n => !n.hidden),
  })))
  if (data !== lastPanelData) { lastPanelData = data; for (const w of [panel, sessionsWin]) send(w, 'sessions', JSON.parse(data)) }
  // 額度是帳號層級：取最近一次回報的 session
  // 來源：mod 寫進狀態檔的，或 status line 存的 usage.json（每次 status line 更新就有），取最新一份
  const src = [...sessions.map(x => x.usage), readJson(path.join(DIR, 'usage.json'))].filter(u => u?.rateLimits?.length)
  const limits = JSON.stringify(settings.usage ? src.sort((a, b) => b.at - a.at)[0]?.rateLimits ?? [] : [])
  if (limits !== lastLimits) { lastLimits = limits; send(panel, 'limits', JSON.parse(limits)) }
  // 模型標籤：status line 或 settings 換模型時跟著更新（不必等使用者重開對話）
  const sm = shownModel()
  if (sm !== lastShown) { lastShown = sm; send(panel, 'chat', chatState()) }
}

function bubble(x) {
  if (orbHidden) showOrb(true)
  send(panel, 'bubble', {
    id: x.id, title: displayTitle(x), msg: x.msg, attention: x.status === 'attention',
    time: new Date().toTimeString().slice(0, 5),
  })
}

// mod 在 config.json 出現前寫的狀態檔 jump 是空的：從 Claude Code 登記表找 entrypoint，再查 config.json
function registryJump(x) {
  const dir = path.join(os.homedir(), '.claude', 'sessions'), cfg = readJson(path.join(DIR, 'config.json')) || {}
  let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')) } catch {}
  for (const f of files) {
    const r = readJson(path.join(dir, f))
    if (r?.sessionId !== x.id) continue
    return (cfg[r.entrypoint] || []).map(a => a.replace(/\{(id|title|pid)\}/g, (_, n) => (n === 'id' ? x.id : n === 'title' ? x.title || r.name || '' : String(r.pid))))
  }
  return []
}

function jump(id) {
  if (id === BG) return openQuick()
  const x = sessions.find(s => s.id === id)
  if (!x) return
  acked.set(x.id, x.seq)
  refresh()
  const argv = x.jump?.length ? x.jump : registryJump(x)
  logFile('跳回', x.id.slice(0, 8), JSON.stringify(argv)) // 排查跳回用
  if (!argv.length) return
  try {
    const p = spawn(argv[0], argv.slice(1), { detached: true, stdio: 'ignore', windowsHide: true })
    p.on('error', e => logFile('跳回失敗', e))
    p.on('exit', code => logFile('跳回結束', x.id.slice(0, 8), code)) // 跳不回去時泡泡已收，使用者自己切回去即可
    p.unref()
  } catch (e) { console.error('跳回失敗', e) }
}

function ackAll() {
  for (const x of sessions) acked.set(x.id, x.seq)
  send(panel, 'clear-bubbles')
  refresh()
}

function toggleList() {
  if (listOpen) return setList(false)
  if (Date.now() - listClosedAt < 600) return // 點角色時清單先因失焦收起，這次點擊只是「再點角色就收」（單擊會延後 250ms 判斷是不是雙擊）
  ackAll() // 打開清單即算已讀
  setList(true)
}

function setList(open) {
  listOpen = open
  if (!open) { listClosedAt = Date.now(); refresh() }
  send(panel, 'list', open)
}

// --- 視窗 ---
const common = { transparent: true, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
  webPreferences: { preload: path.join(here, 'preload.cjs') } }

function defaultPos() {
  const wa = screen.getPrimaryDisplay().workArea
  return { x: wa.x + wa.width - 120 - 8, y: wa.y + wa.height - 120 }
}

// pos.txt 存「角色往左 220、往上 300」的座標（早期版本的格式，沿用以免使用者存的位置失效）
function loadPos() {
  const [l, t] = (readText('pos.txt') || '').split(',').map(Number)
  if (!Number.isFinite(l) || !Number.isFinite(t)) return defaultPos()
  const p = { x: Math.round(l + 220), y: Math.round(t + 300) }
  const wa = screen.getDisplayNearestPoint({ x: p.x + 60, y: p.y + 60 }).workArea
  const inside = p.x + 60 >= wa.x && p.x + 60 <= wa.x + wa.width && p.y + 60 >= wa.y && p.y + 60 <= wa.y + wa.height
  return inside ? p : defaultPos() // 螢幕拔掉後不讓角色跑到看不到的地方
}

function createOrb() {
  const p = loadPos()
  orb = new BrowserWindow({ ...common, x: p.x - MARGIN, y: p.y - MARGIN, width: ORB, height: ORB, focusable: false,
    webPreferences: { ...common.webPreferences, backgroundThrottling: false } }) // 不在前景也要照常動
  orb.setAlwaysOnTop(true, 'floating')
  orb.loadFile(path.join(here, 'orb.html'))
  // 跑久了或睡眠喚醒後，Windows 有時會吃掉角色視窗的左鍵按下（網頁收不到 mousedown，只收到放開）。
  // 滑鼠移動訊息仍帶「左鍵按著」的旗標（wParam 的 MK_LBUTTON），據此補開始拖曳
  orb.hookWindowMessage(0x200 /* WM_MOUSEMOVE */, w => { if (!drag && w.readUInt32LE(0) & 1) startDrag() })
  orb.once('ready-to-show', () => { if (!orbHidden) orb.showInactive() })
  orb.on('move', placePanel)
  orb.webContents.on('did-finish-load', () => { lastOrbState = ''; send(orb, 'visible', !orbHidden); broadcastSettings(); refresh() })
}

function createPanel() {
  panel = new BrowserWindow({ ...common, width: settings.bubbleWidth + 16, height: 10 })
  panel.setAlwaysOnTop(true, 'floating')
  panel.loadFile(path.join(here, 'panel.html'))
  panel.on('blur', () => { if (listOpen) setList(false) }) // 點旁邊就收（對話不收，要雙擊角色）
  panel.webContents.on('did-finish-load', () => { lastPanelData = lastLimits = ''; broadcastSettings(); refresh() })
}

let panelH = 0
// 泡泡與清單貼著角色：預設在角色上方、右緣對齊；靠左時往右展開、靠上時往下展開，不超出螢幕
function placePanel() {
  if (!alive(panel) || !alive(orb)) return
  if (panelH <= 0) { panel.hide(); return }
  const b = orb.getBounds()
  const cx = b.x + MARGIN, cy = b.y + MARGIN
  const wa = screen.getDisplayNearestPoint({ x: cx + 60, y: cy + 60 }).workArea
  const w = settings.bubbleWidth + 16
  let x = cx + 120 - w
  if (x < wa.x) x = cx
  // 面板絕不蓋住角色（蓋住就拖不動）：上方放不下就看下方，兩邊都不夠就縮到較大的一邊，多的由面板自己收掉
  const above = cy - wa.y, below = wa.y + wa.height - (cy + 120)
  let h = panelH, y = cy - h, down = false
  if (h > above) {
    if (below > above) { down = true; y = cy + 120; h = Math.min(h, below) } else { h = above; y = wa.y }
  }
  x = Math.max(wa.x, Math.min(x, wa.x + wa.width - w))
  panel.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: Math.round(h) })
  send(panel, 'layout', { down, right: x >= cx, tail: Math.round(cx + 60 - x), maxH: Math.max(above, below) })
  if (!panel.isVisible()) panel.showInactive()
  if ((listOpen || focusChat) && !panel.isFocused()) { panel.focus(); focusChat = false }
}

// 設定視窗放在角色旁：預設左側、上緣對齊；放不下換右側，再不行放上方／下方；限制在角色所在螢幕
function besideOrb(w, h) {
  const o = alive(orb) ? orb.getBounds() : screen.getPrimaryDisplay().workArea
  const wa = screen.getDisplayMatching(o).workArea, gap = 8
  let x, y = o.y
  if (o.x - gap - w >= wa.x) x = o.x - gap - w
  else if (o.x + o.width + gap + w <= wa.x + wa.width) x = o.x + o.width + gap
  else { x = o.x + (o.width - w) / 2; y = o.y - gap - h >= wa.y ? o.y - gap - h : o.y + o.height + gap }
  return fit({ x, y, width: w, height: h }, wa)
}
const fit = (b, wa) => {
  const height = Math.min(b.height, wa.height)
  return { width: b.width, height, x: Math.round(Math.max(wa.x, Math.min(b.x, wa.x + wa.width - b.width))), y: Math.round(Math.max(wa.y, Math.min(b.y, wa.y + wa.height - height))) }
}

function openSettings() {
  if (alive(settingsWin)) return settingsWin.focus()
  settingsWin = new BrowserWindow({ ...common, width: SET_W, height: 640, skipTaskbar: false, alwaysOnTop: true, title: 'agents-widget 設定' })
  settingsWin.loadFile(path.join(here, 'settings.html'))
  settingsWin.on('closed', () => { settingsWin = null; shut(sessionsWin) })
}
// 第一次拿到內容高度才定位並顯示（不會先閃在別處）；之後高度變了只把它推回螢幕內，不搶使用者拖過的位置
ipcMain.on('settings-height', (_, h) => {
  if (!alive(settingsWin)) return
  if (!settingsWin.isVisible()) { settingsWin.setBounds(besideOrb(SET_W, h)); settingsWin.show(); return }
  const b = settingsWin.getBounds()
  settingsWin.setBounds(fit({ ...b, width: SET_W, height: h }, screen.getDisplayMatching(b).workArea))
})

// 個別 session 通知：從設定頁開的小視窗，用到才建立、關掉就銷毀；點旁邊就關
function openSessions() {
  if (alive(sessionsWin)) return sessionsWin.focus()
  sessionsWin = new BrowserWindow({ ...common, width: 340, height: 200 })
  sessionsWin.loadFile(path.join(here, 'sessions.html'))
  sessionsWin.on('blur', () => shut(sessionsWin))
  sessionsWin.on('closed', () => { sessionsWin = null })
}
// 從設定開：第一次量好高度時放在設定視窗「離角色較遠」的一側（不蓋住角色），放不下換另一側；之後只調高度並留在螢幕內
ipcMain.on('sessions-height', (_, h) => {
  if (!alive(sessionsWin)) return
  const W = 340
  if (sessionsWin.isVisible()) { const b = sessionsWin.getBounds(); return sessionsWin.setBounds(fit({ ...b, width: W, height: h }, screen.getDisplayMatching(b).workArea)) }
  const s = settingsWin.getBounds(), wa = screen.getDisplayMatching(s).workArea
  const left = s.x - W - 8, right = s.x + s.width + 8
  const orbRight = alive(orb) && orb.getBounds().x > s.x
  let x = orbRight ? left : right
  if (x < wa.x || x + W > wa.x + wa.width) x = orbRight ? right : left
  sessionsWin.setBounds(fit({ x, y: s.y + 40, width: W, height: h }, wa))
  sessionsWin.show()
  sessionsWin.focus()
})
ipcMain.on('open-sessions', openSessions)
ipcMain.on('close-sessions', () => shut(sessionsWin))

function broadcastSettings() {
  const auto = settings.fpsMode === 'auto', [i, b] = AUTO_FPS[autoLevel]
  send(orb, 'settings', auto ? { ...settings, idleFps: i, busyFps: b } : settings)
  for (const w of [panel, settingsWin, sessionsWin, menuWin]) send(w, 'settings', { ...settings, autoLevel, autoFps: AUTO_FPS[autoLevel] })
  if (alive(panel)) { const [, h] = panel.getSize(); panel.setSize(settings.bubbleWidth + 16, Math.max(h, 1)); placePanel() }
  if (!!settings.autoHide !== autoHideWas) { // 只在開關切換時動作，改其他設定不影響角色顯示
    autoHideWas = !!settings.autoHide
    if (!autoHideWas) showOrb(true)
    else if (panelH <= 0 && !listOpen) showOrb(false)
  }
}

// --- 隱藏模式：平常藏起角色並停畫，有新泡泡才出現；泡泡與清單都收掉 5 秒後再藏（避免連續通知時閃爍） ---
let orbHidden = false, autoHideWas = false, hideTimer = null
function showOrb(v) {
  clearTimeout(hideTimer); hideTimer = null
  orbHidden = !v
  if (!alive(orb)) return
  if (v) orb.showInactive(); else orb.hide()
  send(orb, 'visible', v) // 藏起來時 renderer 也停止排程，不只是看不到
  cursorPoll(v)
}
// 游標輪詢只在角色看得到時跑：隱藏模式下 main 少一個每 50ms 醒來的計時器
let cursorTimer = null
function cursorPoll(on) {
  clearInterval(cursorTimer); cursorTimer = on ? setInterval(sendCursor, 50) : null
}
function autoHideCheck() {
  if (!settings.autoHide || orbHidden) return
  clearTimeout(hideTimer); hideTimer = null
  if (panelH <= 0 && !listOpen && !chatOpen) hideTimer = setTimeout(() => showOrb(false), 5000)
}

// --- 角色右鍵選單：用到才建立、關掉就銷毀，平常不多一個 renderer、沒有動畫 ---
let menuWin = null, menuAt = null
function openOrbMenu() {
  if (alive(menuWin)) return menuWin.close()
  menuAt = screen.getCursorScreenPoint()
  menuWin = new BrowserWindow({ ...common, width: 220, height: 160 })
  menuWin.setAlwaysOnTop(true, 'pop-up-menu')
  menuWin.loadFile(path.join(here, 'menu.html'))
  menuWin.on('blur', () => shut(menuWin)) // 點旁邊就關
  menuWin.on('closed', () => { menuWin = null })
}
// 頁面量好大小才定位：出現在游標右下，碰到螢幕邊就翻到左／上
ipcMain.on('menu-size', (_, w, h) => {
  if (!alive(menuWin)) return
  const wa = screen.getDisplayNearestPoint(menuAt).workArea
  const x = menuAt.x + 2 + w > wa.x + wa.width ? menuAt.x - w - 2 : menuAt.x + 2
  const y = menuAt.y + 2 + h > wa.y + wa.height ? menuAt.y - h - 2 : menuAt.y + 2
  menuWin.setBounds(fit({ x, y, width: Math.round(w), height: Math.round(h) }, wa))
  menuWin.show()
  menuWin.focus()
})
ipcMain.on('menu-pick', (_, k) => {
  shut(menuWin)
  ;({ settings: openSettings, ack: ackAll, restart, quit: () => app.quit() })[k]?.()
})

function saveSettings(patch) {
  settings = { ...settings, ...patch }
  settingsText = JSON.stringify(settings)
  write(SETTINGS_FILE, settingsText)
  broadcastSettings()
}

function writeOn() { write(ON_FILE, JSON.stringify(onState)); refresh() }

// 先清掉該 session 的個別設定，再放進 on 或 off
function toggleOn(id) {
  const turnOn = !isOn(id)
  onState.on = onState.on.filter(x => x !== id); onState.off = onState.off.filter(x => x !== id)
  if (turnOn !== onState.all) (turnOn ? onState.on : onState.off).push(id)
  writeOn()
}

// 托盤用原生選單（Windows 托盤原生較穩）；角色右鍵用 menu.html
const menu = () => Menu.buildFromTemplate([
  { label: '顯示角色', click: () => showOrb(true) }, // 隱藏模式下暫時顯示，到下次通知收掉為止
  { label: '設定…', click: openSettings },
  { label: '全部標為已讀', click: ackAll },
  { type: 'separator' },
  { label: '重新啟動', click: restart },
  { label: '結束', click: () => app.quit() },
])
// 卡住時的退路（例如睡眠喚醒後點不動）；relaunch 在本程式結束後才起新的，不會跟單一實例鎖搶
function restart() { app.relaunch(); app.quit() }

function trayIcon() {
  // 16x16 藍色圓點（BGRA），不另外放圖檔
  const n = 16, buf = Buffer.alloc(n * n * 4)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x - 7.5, y - 7.5), a = Math.max(0, Math.min(1, 7 - d))
    buf.set([0xFF, 0xB4, 0x5A, Math.round(a * 255)], (y * n + x) * 4)
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n })
}

// --- 拖曳：滑鼠按下後由 main 跟著游標搬視窗（不用 app-region: drag，它會吃掉點擊與右鍵） ---
let drag = null
function startDrag() {
  if (drag) clearInterval(drag.timer) // 連續兩次 drag-start 時，舊計時器不清會讓角色一直黏著游標
  if (!alive(orb)) return
  const c = screen.getCursorScreenPoint(), [x, y] = orb.getPosition()
  drag = { dx: c.x - x, dy: c.y - y, x0: x, y0: y, timer: setInterval(() => {
    if (!alive(orb)) return
    const p = screen.getCursorScreenPoint()
    orb.setBounds({ x: p.x - drag.dx, y: p.y - drag.dy, width: ORB, height: ORB }) // setPosition 在 125% 縮放下會讓視窗每次長 1px
  }, 16) }
}
ipcMain.on('drag-start', startDrag)
ipcMain.on('drag-end', () => {
  if (!drag) return clickOrb() // 按下被吃掉、沒移動就放開：沒有 drag-start，只收到放開，照樣算點擊
  clearInterval(drag.timer)
  if (!alive(orb)) { drag = null; return }
  const [x, y] = orb.getPosition()
  if (Math.abs(x - drag.x0) < 3 && Math.abs(y - drag.y0) < 3) { orb.setBounds({ x: drag.x0, y: drag.y0, width: ORB, height: ORB }); clickOrb() } // 沒拖動＝點擊
  else write(path.join(DIR, 'pos.txt'), `${x + MARGIN - 220},${y + MARGIN - 300}`)
  drag = null
})
ipcMain.on('drag-cancel', () => { if (drag) { clearInterval(drag.timer); drag = null } })
// 單擊開清單、雙擊開輸入框：單擊等 250ms 看有沒有第二下
// 對話開著時單擊、雙擊都是關：第一下就關，雙擊的第二下不要又把它打開
let clickTimer = null, chatClosedAt = 0
function clickOrb() {
  if (chatOpen) { setChat(false); chatClosedAt = Date.now(); return }
  if (Date.now() - chatClosedAt < 400) return
  if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; return openQuick() }
  clickTimer = setTimeout(() => { clickTimer = null; toggleList() }, 250)
}

// --- 雙擊輸入框：打一段話按 Enter，交給新的終端機 Claude Code，或背景的 agents-widget 專屬 session ---
const CLAUDE_EXE = process.env.AGENTS_WIDGET_CLAUDE_EXE || path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')
const BG = 'agents-widget-bg', BG_FILE = path.join(DIR, 'bg-session.txt'), CHAT_FILE = path.join(DIR, 'bg-chat.json')
// 背景 session 綁在 agents-widget 專案資料夾：讀得到專案的 CLAUDE.md／AGENTS.md。
// 取真實路徑：~/.claude/skills/agents-widget 是目錄連結，從連結往上找不到上層資料夾的規則
const BG_CWD = (() => { try { return fs.realpathSync(path.join(here, '..')) } catch { return os.homedir() } })()
// 對話：雙擊角色，在角色旁用泡泡跟背景 session 來回聊（用泡泡面板，不另開視窗）；完整內容（工具呼叫等）到終端機看
let chatOpen = false, chatLog = readJson(CHAT_FILE) || []
// 背景 session 用的模型：從上一次回覆的 modelUsage 取，顯示在對話輸入框下面。
// 連同當時 settings 的 model 一起記；使用者之後改了 settings，下一則會用新模型，改顯示 status line 最近一次的模型 id（跟 status line 一致）
const BG_MODEL_FILE = path.join(DIR, 'bg-model.json')
let bgModel = readJson(BG_MODEL_FILE) // { id, setting }
const settingsModel = () => readJson(CLAUDE_SETTINGS)?.model
const shownModel = () => { const s = settingsModel(); return bgModel?.id && bgModel.setting === s ? bgModel.id : readJson(path.join(DIR, 'usage.json'))?.model || s }
const chatState = () => ({ log: chatLog.slice(-20), busy: bgBusy, model: shownModel() }) // 角色旁放最近 20 則，更早的到終端機看
function openQuick() {
  if (chatOpen) return setChat(false)
  if (listOpen) setList(false)
  if (orbHidden) showOrb(true)
  setChat(true)
}
// 對話：再雙擊角色或 1 分鐘沒動作才關（點旁邊、切到別的程式都不關）
function setChat(open) {
  chatOpen = open
  focusChat = open
  if (!open) listClosedAt = Date.now() // 雙擊關掉對話時，這次點擊不要接著開清單
  send(panel, 'chat-open', open, chatState())
}
let focusChat = false // 只在打開那一下把焦點給輸入框；之後泡泡更新不搶焦點
function chatPush(role, text, images) {
  const all = [...chatLog, { role, text, time: Date.now(), ...(images?.length ? { images } : {}) }]
  // 只留最近 100 則，更早的到終端機看；被擠掉的那幾則附圖一起刪，chat-img 才不會一直長
  for (const m of all.slice(0, -100)) for (const f of m.images || []) fs.rm(f, { force: true }, () => {})
  chatLog = all.slice(-100)
  write(CHAT_FILE, JSON.stringify(chatLog))
  send(panel, 'chat', chatState())
}

// 貼上／拖進來的圖：存成 chat-img/ 下的檔案，送出時把路徑附在訊息後面，背景 Claude 用 Read 看圖（--add-dir 開放這個資料夾）
const IMG_DIR = path.join(DIR, 'chat-img'), IMG_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }
const MAX_IMG = 5, MAX_IMG_BYTES = 10 * 1024 * 1024
ipcMain.handle('chat-image', (_, buf, type) => {
  const ext = IMG_EXT[type]
  if (!ext || !(buf instanceof Uint8Array) || buf.length > MAX_IMG_BYTES) return null
  const f = path.join(IMG_DIR, `${Date.now()}-${crypto.randomUUID().slice(0, 6)}.${ext}`)
  try { fs.mkdirSync(IMG_DIR, { recursive: true }); fs.writeFileSync(f, buf); return f } catch (e) { logFile('存圖失敗', e); return null }
})

// Claude 還在回時也能繼續打：先排隊，這輪結束後把排隊的併成一則送出（同一個 session 不能同時跑兩個 -p）
let bgQueue = []
ipcMain.on('chat-send', (_, text, images) => {
  text = String(text || '').trim()
  // 只收自己存的圖，不讓頁面指定任意路徑
  images = (Array.isArray(images) ? images : []).filter(f => typeof f === 'string' && path.dirname(f) === IMG_DIR && fs.existsSync(f)).slice(0, MAX_IMG)
  if (!text && !images.length) return
  if (!fs.existsSync(CLAUDE_EXE)) return chatPush('error', `找不到 claude.exe：${CLAUDE_EXE}`)
  bgQueue.push(images.length ? `${text}\n\n附圖（用 Read 讀）：\n${images.join('\n')}`.trim() : text)
  chatPush('user', text, images)
  if (!bgBusy) runBg()
})
// 對話裡的連結交給系統瀏覽器；回覆可能夾帶外部文字，這裡再檢查一次，只開 http／https
ipcMain.on('open-link', (_, url) => {
  let u; try { u = new URL(url) } catch { return }
  if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(u.href).catch(e => logFile('開連結失敗', e))
})
ipcMain.on('chat-close', () => { if (chatOpen) setChat(false) }) // 對話 1 分鐘沒動作
ipcMain.on('chat-terminal',() => { const bg = readText('bg-session.txt'); openTerminal(bg ? ['--resume', bg] : []) })

// 開新的 Windows Terminal 視窗跑 claude。指令用 -EncodedCommand 傳：wt 會把 ; 當分隔，cmd 會解讀 & | %，base64 都不會
function openTerminal(args) {
  // PowerShell 5.1 傳給外部程式時不會跳脫雙引號，先自己加 \
  const q = s => "'" + s.replace(/'/g, "''").replace(/"/g, '\\"') + "'"
  const script = `$env:COLORTERM='truecolor'; & ${q(CLAUDE_EXE)} ${args.map(q).join(' ')}`
  // -d 要跟背景 session 同資料夾，--resume 才找得到
  const p = spawn('wt.exe', ['-w', 'new', 'nt', '-d', BG_CWD, 'powershell', '-NoLogo', '-NoExit', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { detached: true, stdio: 'ignore' })
  p.on('error', e => { logFile('開終端機失敗', e); bgBubble('{red:開不了終端機}', 'attention') })
  p.unref()
}

// 背景 session：第一次用新的 session id，之後都 --resume 同一個，記在 bg-session.txt。
// 回覆寫進對話視窗；視窗沒開著（或不在前面）才冒泡泡，點泡泡開對話視窗
let bgBusy = false
const BG_MAX_MIN = 60 // 派多個 agents 常超過 10 分鐘；留上限是怕 claude 卡死時對話永遠不能用
function runBg() {
  if (!bgQueue.length) return
  const text = bgQueue.splice(0).join('\n\n')
  const old = readText('bg-session.txt'), id = old || crypto.randomUUID()
  bgBusy = true
  send(panel, 'chat', chatState())
  // -p 不能跳權限詢問：用 auto 模式（分類器放行安全的動作），否則改檔、跑指令全被擋
  const p = execFile(CLAUDE_EXE, ['-p', text, old ? '--resume' : '--session-id', id, '--permission-mode', 'auto', '--add-dir', IMG_DIR, '--output-format', 'json'], { cwd: BG_CWD, windowsHide: true, timeout: BG_MAX_MIN * 60e3, maxBuffer: 16e6 }, (err, raw, stderr) => {
    bgBusy = false
    const looking = chatOpen
    let j = null
    try { j = JSON.parse(raw) } catch {}
    // 從對話紀錄讀最後一則回覆的模型；modelUsage 還含 auto 模式分類器等其他模型，挑最貴的會挑錯
    const m = lastModel(id)
    if (m) { bgModel = { id: m, setting: settingsModel() }; write(BG_MODEL_FILE, JSON.stringify(bgModel)) }
    const out = j ? String(j.result ?? '') : raw
    if (!err && j?.is_error) err = new Error(out || j.subtype)
    if (err) {
      logFile('背景 session 失敗', err.code, String(stderr).slice(0, 500))
      const timedOut = err.killed && !err.code // 輸出太大也會 killed，但那時有 code
      const why = timedOut ? `超過 ${BG_MAX_MIN} 分鐘，已中斷。做到一半的內容都在，按 ⧉ 到終端機接著做`
        : String((j?.is_error && out) || stderr || err.message).trim().slice(0, 300)
      chatPush('error', why)
      if (!looking) bgBubble(`{red:失敗}\n${why.slice(0, 120)}`, 'attention')
    } else {
      if (!old) write(BG_FILE, id) // 成功才記：失敗的 id 沒有對話可 resume
      const s = out.trim() || '（沒有回覆）'
      chatPush('claude', s)
      if (!looking) bgBubble(s.length > 200 ? s.slice(0, 200) + '…' : s, 'done')
    }
    runBg() // 回覆期間打的話接著送
  })
  p.stdin?.end() // 不關的話 claude 會等 3 秒 stdin，還印一句警告蓋掉真正的錯誤
}
function bgBubble(msg, status) {
  bubble({ id: BG, title: 'agents-widget', msg, status })
}

ipcMain.on('orb-menu', openOrbMenu)
ipcMain.on('jump', (_, id) => { jump(id); if (listOpen) setList(false) })
ipcMain.on('toggle-on', (_, id) => toggleOn(id))
ipcMain.on('close-list', () => { if (listOpen) setList(false) })
function dismiss(notes) { // notes: [[id, msg]]
  dismissed = [...dismissed, ...notes.map(([id, msg]) => `${id}\n${msg}`)].slice(-200)
  write(DISMISSED_FILE, JSON.stringify(dismissed))
  for (const [id, msg] of notes) for (const n of history.get(id) ?? []) if (n.msg === msg) n.hidden = true
  refresh()
}
ipcMain.on('dismiss-note', (_, id, msg) => { if (typeof id === 'string' && typeof msg === 'string') dismiss([[id, msg]]) })
ipcMain.on('dismiss-all', () => dismiss([...history].flatMap(([id, h]) => h.filter(n => !n.hidden).map(n => [id, n.msg]))))
ipcMain.on('panel-size', (_, h) => { panelH = h; placePanel(); autoHideCheck() })
ipcMain.on('skin-names', (_, list) => { skinNames = list; send(settingsWin, 'skins', list) })
ipcMain.on('set', (_, patch) => saveSettings(patch))
ipcMain.on('set-all', (_, all) => { onState = { all, on: [], off: [] }; writeOn() }) // 全部開／關時清掉個別設定
ipcMain.on('close-settings', () => shut(settingsWin))
ipcMain.handle('init', () => ({ settings, skins: skinNames, all: onState.all, sessions: JSON.parse(lastPanelData || '[]') }))
ipcMain.handle('skin-files', () => skinFiles())
ipcMain.handle('cpu', () => cpu())
// status line 開關：改 Claude Code 設定成功才存 enabled，失敗把原因回給設定頁
ipcMain.handle('statusline', (_, on) => {
  try {
    if (on) enableStatusLine(CLAUDE_SETTINGS, SL_BACKUP, ourStatusLine())
    else disableStatusLine(CLAUDE_SETTINGS, SL_BACKUP)
    saveSettings({ statusLine: { ...settings.statusLine, enabled: on } })
    return null
  } catch (e) { return e.message }
})

// 內建 skins/*.js ＋ 使用者 ~/.claude/agents-widget/skins/*.js（同 key 使用者優先）；底線開頭的略過
function skinFiles() {
  const out = {}
  for (const d of [path.join(here, 'skins'), path.join(DIR, 'skins')]) {
    let files = []
    try { files = fs.readdirSync(d) } catch { continue }
    for (const f of files) if (f.endsWith('.js') && !f.startsWith('_')) out[f.slice(0, -3)] = pathToFileURL(path.join(d, f)).href
  }
  return out
}

// 整個程式（所有 process）的 CPU，單核百分比；用累計 CPU 秒數相減。每個呼叫端各建一個，間隔才不會互相干擾
const cpuMeter = () => {
  const cpuLast = { t: 0, by: new Map() }
  return () => {
    const now = Date.now(), dt = (now - cpuLast.t) / 1000
    let used = 0
    const by = new Map()
    for (const m of app.getAppMetrics()) {
      const c = m.cpu.cumulativeCPUUsage ?? 0
      by.set(m.pid, c)
      used += c - (cpuLast.by.get(m.pid) ?? c)
    }
    const first = !cpuLast.t
    cpuLast.t = now; cpuLast.by = by
    return first ? null : used / dt * 100
  }
}
const cpu = cpuMeter()

// --- 自動幀率：每 2 秒量 CPU、取近 3 次平均；超過門檻降一級，低於門檻 60% 持續 20 秒才回升一級（遲滯，避免來回跳） ---
let autoLevel = 0
const autoCpu = cpuMeter(), autoSamples = []
let autoLowSince = null
function autoFps() {
  const c = autoCpu()
  // 角色藏起來時沒在畫，不必量
  if (settings.fpsMode !== 'auto' || orbHidden || c == null) { autoSamples.length = 0; autoLowSince = null; return }
  autoSamples.push(c); if (autoSamples.length > 3) autoSamples.shift()
  if (autoSamples.length < 3) return
  const avg = autoSamples.reduce((a, b) => a + b) / 3, limit = settings.autoCpuLimit
  let next = autoLevel
  if (avg > limit) { autoLowSince = null; next = Math.min(autoLevel + 1, AUTO_FPS.length - 1) }
  else if (avg < limit * 0.6) { autoLowSince ??= Date.now(); if (Date.now() - autoLowSince >= 20000) next = Math.max(autoLevel - 1, 0) }
  else autoLowSince = null
  if (next === autoLevel) return
  autoLevel = next; autoLowSince = null; autoSamples.length = 0 // 換級後重新取樣，舊幀率的數字不算
  broadcastSettings()
}

// 游標位置給外觀用（只在 300px 內才給）；變了才送，renderer 不用自己輪詢
let lastCursor = ''
function sendCursor() {
  if (!alive(orb) || drag || orbHidden) return
  const p = screen.getCursorScreenPoint(), b = orb.getBounds()
  const x = p.x - b.x - MARGIN, y = p.y - b.y - MARGIN
  const c = Math.hypot(x - 60, y - 60) <= 300 ? { x, y } : null
  const s = JSON.stringify(c)
  if (s !== lastCursor) { lastCursor = s; orb.webContents.send('cursor', c) }
}

function start() {
  // status line 預設開：啟動時套用（原本的 statusLine 只備份一次，已是我們的就不動）
  if (settings.statusLine?.enabled) try { enableStatusLine(CLAUDE_SETTINGS, SL_BACKUP, ourStatusLine()) } catch (e) { logFile('套用 status line 失敗', e) }
  orbHidden = autoHideWas = !!settings.autoHide
  createOrb()
  createPanel()
  tray = new Tray(trayIcon())
  tray.setToolTip('agents-widget')
  tray.setContextMenu(menu())
  screen.on('display-metrics-changed', placePanel)
  timers.push(setInterval(poll, 700), setInterval(autoFps, 2000))
  cursorPoll(!orbHidden)
  poll()
}

app.on('window-all-closed', () => {}) // 常駐；只有選單「結束」才關
const timers = []
// 結束時先停所有計時器，不讓它們在視窗銷毀後還去碰視窗
app.on('before-quit', () => { timers.forEach(clearInterval); cursorPoll(false); clearTimeout(hideTimer); if (drag) clearInterval(drag.timer) })
