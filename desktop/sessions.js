// 個別 session 通知開關；從設定視窗開，點旁邊（main 處理）或 Esc 關
const $ = id => document.getElementById(id)
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
const close = () => api.send('close-sessions')
$('close').onclick = close
addEventListener('keydown', e => { if (e.key === 'Escape') close() })

// 相對時間：main 已依 time 由新到舊排好，這裡只負責顯示
function ago(t) {
  if (!t) return ''
  const m = (Date.now() - t) / 6e4
  if (m < 1) return '剛剛'
  if (m < 60) return `${Math.floor(m)} 分鐘前`
  if (m < 24 * 60) return `${Math.floor(m / 60)} 小時前`
  return m < 48 * 60 ? '昨天' : `${Math.floor(m / 1440)} 天前`
}

let last = []
function paint(sessions) {
  last = sessions
  $('list').replaceChildren(...(sessions.length ? sessions.map(x => {
    const row = el('div', 'switch' + (x.on ? ' on' : ''))
    row.title = x.title
    row.append(el('span', 'dot ' + x.eff), el('div', 'name', x.title), el('span', 'ago', ago(x.time)), el('span', 'track'))
    row.onclick = () => api.send('toggle-on', x.id)
    return row
  }) : [el('div', 'empty', '目前沒有 session')]))
  api.send('sessions-height', Math.ceil($('frame').getBoundingClientRect().height)) // 列數變了，視窗高度跟著變
}

const theme = s => { document.documentElement.dataset.theme = s.theme === 'light' ? 'light' : 'dark' }
api.on('sessions', paint)
api.on('settings', theme)
setInterval(() => paint(last), 60000) // 只更新相對時間文字，沒有動畫
const init = await api.invoke('init')
theme(init.settings)
paint(init.sessions)
