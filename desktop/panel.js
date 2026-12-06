// 泡泡與 session 清單。視窗高度跟著內容走，沒內容時 main 會把視窗藏起來，不擋桌面點擊
const root = document.getElementById('root')
const bubbles = document.getElementById('bubbles')
const list = document.getElementById('list')
let sessions = [], limits = []

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

// {red:…}{green:…}{purple:…} → 上色（用 textContent，通知內容不當 HTML 解析）
function markup(msg) {
  const box = el('div', 'msg')
  msg = msg.replace(/^要?(需要你|要你)([：:])/gm, '{red:需要你}$2') // 「需要你：」固定紅字，一眼看出要做事
  let i = 0
  for (const m of msg.matchAll(/\{(red|green|purple):([^}]*)\}/g)) {
    if (m.index > i) box.append(msg.slice(i, m.index))
    box.append(el('span', m[1], m[2]))
    i = m.index + m[0].length
  }
  if (i < msg.length) box.append(msg.slice(i))
  return box
}

function header(title, id, right) {
  const h = el('div', 'head')
  const t = el('div', 'title')
  t.style.setProperty('--h', hue(id))
  t.append(el('span', null, '● '), title)
  h.append(t, el('span', 'meta', right))
  return h
}

// session 名稱（含圓點）的顏色：用 session id 雜湊挑一個色相，一眼分出哪幾則是同一個對話。
// 只用幾個彼此差得遠的色相、避開紅色（紅色留給「需要你」）；明暗由 CSS 依主題決定
const HUES = [140, 195, 225, 270, 48, 28, 170, 310]
function hue(id) {
  let h = 0
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return HUES[h % HUES.length]
}

// 額度：跟 status line 同樣寫法「5h:13% | 7d:47%」；重置時間放滑鼠提示
const WEEK = '日一二三四五六'
const NAME = { five_hour: '5h', seven_day: '7d' }
let chatModel = null
function limitsRow() {
  const shown = limits.filter(l => NAME[l.kind])
  if (!shown.length && !chatModel) return null
  const row = el('div', 'limits')
  if (chatModel) row.append(el('span', 'model', chatModel))
  shown.forEach((l, i) => {
    if (i || chatModel) row.append(el('span', 'sep', ' | '))
    const s = el('span', 'pct', `${NAME[l.kind]}:${Math.round(l.percentUsed)}%`)
    const d = l.resetsAt && new Date(l.resetsAt)
    if (d && !isNaN(d)) s.title = `${l.kind === 'seven_day' ? `週${WEEK[d.getDay()]} ` : ''}${d.toTimeString().slice(0, 5)} 重置`
    row.append(s)
  })
  return row
}

// --- 泡泡：同 session 只留最新；不自動收，點一下（跳回）或右鍵才關 ---
api.on('bubble', b => {
  for (const old of bubbles.querySelectorAll('.card')) if (old.dataset.id === b.id) old.remove()
  const card = el('div', 'card speech' + (b.attention ? ' attention' : ''))
  card.dataset.id = b.id
  const head = header(b.title, b.id, b.time)
  const close = el('button', 'x', '✕'); close.title = '關閉'
  close.onclick = e => { e.stopPropagation(); card.remove() } // 只關泡泡，不跳回
  head.append(close)
  card.append(head, markup(b.msg))
  card.onclick = () => { api.send('jump', b.id); card.remove() }
  card.oncontextmenu = e => { e.preventDefault(); card.remove() }
  bubbles.append(card)
  trim()
})
// 泡泡太多、超過角色旁可用的高度時，收掉最舊的，免得面板蓋住角色
let maxH = Infinity
// 對話開著時：對話紀錄區只拿剩下的高度（扣掉通知泡泡、縮圖、輸入框、用量），貼著角色的輸入框永遠看得到
function trim() {
  const chatlog = document.getElementById('chatlog'), chat = document.getElementById('chat')
  if (!chat.hidden) {
    chatlog.style.maxHeight = ''
    const others = root.getBoundingClientRect().height - chatlog.getBoundingClientRect().height
    chatlog.style.maxHeight = Math.max(80, maxH - others - 4) + 'px'
    // 捲到最後一則；最後一則比可見區還高時（長回覆）停在它的開頭，從頭往下讀
    const last = chatlog.lastElementChild
    const top = last ? last.getBoundingClientRect().top - chatlog.getBoundingClientRect().top + chatlog.scrollTop : 0
    chatlog.scrollTop = last && last.offsetHeight > chatlog.clientHeight ? top : chatlog.scrollHeight
  }
  while (bubbles.children.length > 1 && root.getBoundingClientRect().height > maxH) bubbles.firstElementChild.remove()
}
api.on('clear-bubbles', () => bubbles.replaceChildren())

// --- 對話：雙擊角色開／關；Enter 送出（Claude 回覆中也能打，main 會排隊）、Shift+Enter 換行；選字中（中文輸入法）的 Enter 不算 ---
const chat = document.getElementById('chat'), chatlog = document.getElementById('chatlog'), cq = document.getElementById('cq')
const fileUrl = f => 'file:///' + encodeURI(f.replace(/\\/g, '/'))
const img = f => { const i = el('img'); i.src = fileUrl(f); return i }
// Claude 回覆的 Markdown 只處理常見幾種：```程式區塊```、# 標題、- 清單、**粗體**、`code`。
// 全用 DOM 節點組，不用 innerHTML，回覆內容不會被當 HTML 執行
function inline(s) {
  return s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((p, i) =>
    i % 2 === 0 ? p : p[0] === '`' ? el('code', null, p.slice(1, -1)) : el('b', null, p.slice(2, -2)))
}
function md(text) {
  return text.split(/^```[^\n]*\n?/m).flatMap((part, i) => {
    if (i % 2) return [el('pre', null, part.replace(/\n$/, ''))] // 沒收尾的區塊也照樣顯示
    return part.split('\n').flatMap((line, j) => {
      const h = line.match(/^#{1,6}\s+(.*)/)
      const li = line.match(/^(\s*)[-*]\s+(.*)/)
      const out = h ? [el('b', null, h[1])] : li ? [li[1] + '• ', ...inline(li[2])] : inline(line)
      return j ? ['\n', ...out] : out
    })
  })
}
function renderChat({ log, busy, model }) {
  if (model !== chatModel) { chatModel = model; fillLimits() }
  chatlog.replaceChildren(...log.map(m => {
    const t = m.text
    const d = el('div', 'say ' + ({ user: 'me', error: 'err' }[m.role] || 'claude'))
    d.append(...(m.images || []).map(img), ...(m.role === 'claude' ? md(t) : [t]))
    return d
  }), ...(busy ? [el('div', 'say claude busy', '…')] : []))
  trim()
}

// 要附的圖：貼上（Ctrl+V）或拖進對話；最多 5 張、每張 10 MB；點縮圖拿掉
const cimgs = document.getElementById('cimgs'), MAX_IMG = 5, MAX_IMG_BYTES = 10 * 1024 * 1024
let pending = []
function renderPending() {
  cimgs.replaceChildren(...pending.map((f, i) => { const t = img(f); t.title = '點一下拿掉'; t.onclick = () => { pending.splice(i, 1); renderPending() }; return t }))
  trim()
}
async function addImages(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/') || f.size > MAX_IMG_BYTES || pending.length >= MAX_IMG) continue
    const saved = await api.invoke('chat-image', new Uint8Array(await f.arrayBuffer()), f.type)
    if (saved) pending.push(saved)
  }
  renderPending()
}
cq.addEventListener('paste', e => {
  const files = [...e.clipboardData.files].filter(f => f.type.startsWith('image/'))
  if (files.length) { e.preventDefault(); addImages(files) }
})
chat.addEventListener('dragover', e => { e.preventDefault(); chat.classList.add('drop') })
chat.addEventListener('dragleave', () => chat.classList.remove('drop'))
chat.addEventListener('drop', e => { e.preventDefault(); chat.classList.remove('drop'); addImages([...e.dataTransfer.files]) })
// 跨行：Shift+Enter 換行，輸入框跟著長高（最多約 6 行，再多就在框內捲）
const grow = () => { cq.style.height = 'auto'; cq.style.height = cq.scrollHeight + 'px'; trim() }
cq.addEventListener('input', grow)
// 雙擊角色關，或 1 分鐘沒動作（打字、滑鼠移過、貼圖、有新回覆都算動作）也關
let chatIdle
const armChat = () => { clearTimeout(chatIdle); if (!chat.hidden) chatIdle = setTimeout(() => api.send('chat-close'), 60e3) }
for (const ev of ['keydown', 'mousemove', 'paste', 'drop']) chat.addEventListener(ev, armChat)
api.on('chat-open', (open, st) => {
  chat.hidden = !open
  root.classList.toggle('chatting', open)
  if (open) { renderChat(st); cq.focus() }
  armChat()
})
api.on('chat', st => { if (!chat.hidden) { renderChat(st); armChat() } })
// 檔案拖到對話以外的地方，不讓視窗被導去開那個檔
addEventListener('dragover', e => e.preventDefault())
addEventListener('drop', e => e.preventDefault())
cq.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    if (cq.value.trim() || pending.length) {
      api.send('chat-send', cq.value, pending)
      cq.value = ''; pending = []; renderPending(); grow()
    }
  }
})
document.getElementById('cterm').onclick = () => api.send('chat-terminal')

// --- 清單：每個 session 一張卡片 ---
let idle
function armIdle() { clearTimeout(idle); idle = setTimeout(() => list.matches(':hover') ? armIdle() : api.send('close-list'), 8000) }
list.addEventListener('mousemove', armIdle)

api.on('list', open => { list.hidden = !open; if (open) { fillList(); armIdle() } else clearTimeout(idle) })
api.on('sessions', s => { sessions = s; if (!list.hidden) fillList() })
// 用量放在對話輸入框下面
const climits = document.getElementById('climits')
const fillLimits = () => { climits.replaceChildren(...[limitsRow()].filter(Boolean)); trim() }
api.on('limits', l => { limits = l; fillLimits() })

// 清單：所有 session 合起來最新的 5 則通知，點一下跳回那個 session；最下面一列開全部 session 視窗
const MAX_NOTES = 5
function fillList() {
  const notes = sessions.flatMap(x => x.history.map(h => ({ ...h, x })))
    .sort((a, b) => b.time - a.time).slice(0, MAX_NOTES)
  const more = el('div', 'more', '全部清除 ✕')
  more.onclick = () => api.send('dismiss-all')
  list.replaceChildren(...(notes.length ? notes.map(({ msg, time, x }) => {
    const card = el('div', 'card speech')
    const head = header(x.title, x.id, new Date(time).toTimeString().slice(0, 5))
    const close = el('button', 'x', '✕'); close.title = '不再顯示這則'
    close.onclick = e => { e.stopPropagation(); card.remove(); api.send('dismiss-note', x.id, msg) }
    head.append(close)
    card.append(head, markup(msg))
    card.onclick = () => api.send('jump', x.id)
    return card
  }) : [el('div', 'none', '沒有通知')]), ...(notes.length ? [more] : []))
}

// 內容高度變了就告訴 main 調視窗大小（0＝沒內容，藏起來）。
// 不用 ResizeObserver：視窗藏起來時不跑繪製流程，它不會觸發；getBoundingClientRect 會同步排版
let lastH = -1
function report() {
  const h = !bubbles.children.length && list.hidden && chat.hidden ? 0 : Math.ceil(root.getBoundingClientRect().height)
  if (h !== lastH) { lastH = h; api.send('panel-size', h) }
}
new MutationObserver(report).observe(root, { childList: true, subtree: true, attributes: true, characterData: true })
addEventListener('resize', report)
api.on('settings', s => {
  document.documentElement.style.setProperty('--fs', s.fontSize + 'px')
  document.documentElement.dataset.theme = s.theme === 'light' ? 'light' : 'dark'
  // 只調泡泡底色的透明度，文字保持不透明才讀得清楚
  document.documentElement.style.setProperty('--bg', `rgba(${s.theme === 'light' ? '250, 251, 253' : '30, 30, 46'}, ${(s.bubbleOpacity ?? 94) / 100})`)
  lastH = -1; report()
})
api.on('layout', l => { maxH = l.maxH; root.classList.toggle('down', l.down); root.style.setProperty('--tail', l.tail + 'px'); trim() })
