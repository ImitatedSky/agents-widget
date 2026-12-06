// 設定視窗：改了就送 main 存 settings.json，main 再廣播給所有視窗立即生效
// 實測每秒每畫一幀約 0.6~0.8% 單核，跟內容無關；所以閒置少畫、工作中適量
const PRESETS = [['省電', 4, 12], ['標準', 8, 20], ['流暢', 15, 30]]
const UNIT = { fontSize: 'px', bubbleWidth: 'px', bubbleOpacity: '%', idleFps: ' fps', busyFps: ' fps', autoCpuLimit: '%' }
const MANUAL = new Set(['idleFps', 'busyFps']) // 拖這兩個滑桿＝改回手動幀率
// 外觀 tile 用靜態小圖示，不載入外觀本身（那會多一份一直在畫的動畫）
const ICONS = {
  aicloud: '<svg viewBox="0 0 44 44"><g stroke="#7FBCE0" stroke-opacity=".4" stroke-width=".8" fill="none"><path d="M14 15L22 10L31 16L33 25L26 33L16 31L11 23Z"/><path d="M14 15L22 21L31 16M22 21L26 33M22 21L11 23M22 10L22 21M16 31L22 21L33 25"/></g><g fill="#7FBCE0"><circle cx="14" cy="15" r="1.6"/><circle cx="22" cy="10" r="1.4"/><circle cx="31" cy="16" r="1.6"/><circle cx="33" cy="25" r="1.3"/><circle cx="26" cy="33" r="1.6"/><circle cx="16" cy="31" r="1.3"/><circle cx="11" cy="23" r="1.4"/></g><circle cx="22" cy="21" r="2.2" fill="#D6E9F5"/></svg>',
}
const FALLBACK = '<svg viewBox="0 0 44 44" fill="none" stroke="#86AFCB" stroke-opacity=".7"><path d="M22 8L34 15V29L22 36L10 29V15Z"/><circle cx="22" cy="22" r="4" fill="#86AFCB" fill-opacity=".5"/></svg>'
const SL_ITEMS = [['branch', '分支'], ['model', '模型'], ['context', 'context %'], ['fiveHour', '5 小時'], ['sevenDay', '7 天'], ['duration', '對話時長']]
// 標題列的主題鈕顯示「按下去會變成的樣子」：暗色時給太陽、亮色時給月亮
const SUN = '<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="2.6"/><path d="M7 1v1.6M7 11.4V13M1 7h1.6M11.4 7H13M2.8 2.8l1.1 1.1M10.1 10.1l1.1 1.1M2.8 11.2l1.1-1.1M10.1 3.9l1.1-1.1"/></svg>'
const MOON = '<svg viewBox="0 0 14 14"><path d="M11.5 8.6A4.8 4.8 0 0 1 5.4 2.5a4.8 4.8 0 1 0 6.1 6.1z"/></svg>'
const $ = id => document.getElementById(id)
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
let { settings, skins, all } = await api.invoke('init')

$('close').onclick = () => api.send('close-settings')
addEventListener('keydown', e => { if (e.key === 'Escape') api.send('close-settings') })
$('more').onclick = () => api.send('open-sessions')
const fitHeight = () => api.send('settings-height', Math.ceil($('frame').getBoundingClientRect().height))

function paintTiles() {
  $('tiles').replaceChildren(...skins.map(k => {
    const b = el('button', 'tile' + (k.key === settings.skin ? ' on' : ''))
    b.innerHTML = ICONS[k.key] || FALLBACK // 常數字串，不含外部資料
    b.title = k.name || k.key
    b.onclick = () => api.send('set', { skin: k.key })
    return b
  }))
}

// 滑桿已填滿的長度給 CSS 畫
const fill = r => r.style.setProperty('--p', (r.value - r.min) / (r.max - r.min) * 100 + '%')

function paint() {
  paintTiles()
  for (const id of Object.keys(UNIT)) { $(id).value = settings[id]; $(id).nextElementSibling.value = settings[id] + UNIT[id]; fill($(id)) }
  const auto = settings.fpsMode === 'auto'
  const autoBtn = el('button', 'preset' + (auto ? ' on' : ''), '自動')
  autoBtn.title = '平常同標準，CPU 超過門檻自動降幀'
  autoBtn.onclick = () => api.send('set', { fpsMode: 'auto' })
  $('presets').replaceChildren(autoBtn, ...PRESETS.map(([name, i, b]) => {
    const p = el('button', 'preset' + (!auto && settings.idleFps === i && settings.busyFps === b ? ' on' : ''), name)
    p.append(el('i', '', `${i}/${b}`))
    p.title = `閒置 ${i} fps／工作中 ${b} fps`
    p.onclick = () => api.send('set', { idleFps: i, busyFps: b, fpsMode: 'manual' })
    return p
  }))
  $('limitRow').hidden = !auto
  const [ai, ab] = settings.autoFps || []
  $('applied').textContent = !auto ? '' : settings.autoLevel ? `已自動降為 ${ai} / ${ab} fps` : `目前：${ai} / ${ab} fps`
  $('all').classList.toggle('on', all)
  $('autoHide').classList.toggle('on', !!settings.autoHide)
  const light = settings.theme === 'light'
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
  $('theme').innerHTML = light ? MOON : SUN // 常數字串
  $('usage').classList.toggle('on', !!settings.usage)
  const sl = settings.statusLine || {}, items = sl.items || SL_ITEMS.map(([k]) => k)
  $('sl').classList.toggle('on', !!sl.enabled)
  $('slItems').hidden = !sl.enabled
  $('slItems').replaceChildren(...SL_ITEMS.map(([k, name]) => {
    const b = el('button', 'chip' + (items.includes(k) ? ' on' : ''), name)
    b.onclick = () => api.send('set', { statusLine: { ...sl, items: items.includes(k) ? items.filter(x => x !== k) : SL_ITEMS.map(([x]) => x).filter(x => x === k || items.includes(x)) } })
    return b
  }))
  fitHeight()
}

for (const id of Object.keys(UNIT)) {
  $(id).oninput = () => { $(id).nextElementSibling.value = $(id).value + UNIT[id]; fill($(id)); api.send('set', MANUAL.has(id) ? { [id]: +$(id).value, fpsMode: 'manual' } : { [id]: +$(id).value }) }
}
$('all').onclick = () => { all = !all; paint(); api.send('set-all', all) }
$('autoHide').onclick = () => api.send('set', { autoHide: !settings.autoHide })
$('theme').onclick = () => api.send('set', { theme: settings.theme === 'light' ? 'dark' : 'light' })
$('usage').onclick = () => api.send('set', { usage: !settings.usage })
$('sl').onclick = async () => {
  const err = await api.invoke('statusline', !settings.statusLine?.enabled)
  $('slErr').hidden = !err; $('slErr').textContent = err ? '改 status line 失敗：' + err : ''
  fitHeight()
}

api.on('settings', s => { settings = s; paint() })
api.on('skins', s => { skins = s; paintTiles(); fitHeight() })
paint()

const tick = async () => {
  const c = await api.invoke('cpu')
  if (c != null) $('cpu').replaceChildren('CPU ', el('b', '', c.toFixed(1) + '%'), '（單核）')
}
tick(); setInterval(tick, 2000)
