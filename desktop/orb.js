// 角色視窗：載入外觀、依幀率上限驅動 skin.frame()，處理拖曳／點擊／右鍵／hover 呼吸
const canvas = document.getElementById('c')
const ctx = canvas.getContext('2d')
let dpr = 0
let settings = { idleFps: 8, busyFps: 20, skin: 'aicloud' }
let state = { status: 'idle', agents: 0 }
let cursor = null
const mods = {}
let inst = null, current = ''
const broken = new Set() // 出過錯的外觀這次執行不再用，免得每次收到設定又重試

// 外觀出錯就換下一個還沒壞的外觀；全部都壞了才停畫，程式不掛
const fallback = () => Object.keys(mods).find(k => !broken.has(k))
function fail(e) {
  console.error(`外觀 ${current} 出錯，改用其他外觀`, e)
  broken.add(current)
  if (!fallback()) { inst = null; return }
  use(fallback())
}

function use(key) {
  if (!mods[key] || broken.has(key)) key = fallback()
  if (!key) { inst = null; return }
  try { inst?.destroy?.() } catch (e) { console.error(e) }
  current = key
  try { inst = mods[key].create(); inst.setState(state.status, state.agents) } catch (e) { fail(e) }
}

// 監聽要在第一個 await 之前註冊，不然會漏掉 main 在載入完成時送的狀態
let ready = false
api.on('settings', s => { settings = s; if (ready && s.skin !== current && !broken.has(s.skin)) use(s.skin) })
api.on('state', s => { state = s; try { inst?.setState(s.status, s.agents) } catch (e) { fail(e) } })
api.on('cursor', c => { cursor = c })
// 隱藏模式：角色藏起來時停止排程（不只是看不到）；waiting＝迴圈已停、沒有待執行的下一幀，恢復時才需要重新起跑
let paused = false, waiting = false
api.on('visible', v => { paused = !v; if (v && waiting) { waiting = false; requestAnimationFrame(draw) } })

const files = await api.invoke('skin-files')
for (const [key, url] of Object.entries(files)) {
  try {
    const m = (await import(url)).default
    if (m && typeof m.create === 'function') { m.key ??= key; mods[m.key] = m } // 沒寫 key 就用檔名
  } catch (e) { console.error(`載入外觀 ${key} 失敗`, e) }
}
api.send('skin-names', Object.values(mods).map(m => ({ key: m.key, name: m.name || m.key })))
settings = (await api.invoke('init')).settings
ready = true
use(settings.skin)

// 只在需要時醒來：計時器等到下一幀該畫的時候，再交給 requestAnimationFrame 對齊螢幕更新
let last = performance.now()
const t0 = last
function draw(now) {
  if (paused) { waiting = true; return }
  if (devicePixelRatio !== dpr) { dpr = devicePixelRatio; canvas.width = canvas.height = Math.round(120 * dpr) }
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, 120, 120)
  let busy = false
  if (inst) {
    try { inst.frame(ctx, (now - t0) / 1000, dt, cursor); busy = !!inst.busy() } catch (e) { fail(e) }
  }
  const fps = Math.max(1, busy ? settings.busyFps : settings.idleFps)
  setTimeout(() => requestAnimationFrame(draw), Math.max(0, 1000 / fps - 12)) // 扣掉等 vsync 的時間
}
requestAnimationFrame(draw)

// 拖曳由 main 跟著游標搬；沒移動就當點擊（main 判斷）
// 按下有時收不到（main 另從滑鼠移動補開始拖曳，見 main.js）；按住時 Chromium 會捕捉滑鼠，放開在視窗外也收得到
canvas.addEventListener('mousedown', e => { if (e.button === 0) api.send('drag-start') })
window.addEventListener('mouseup', e => { if (e.button === 0) api.send('drag-end') })
// 拖曳中被打斷（UAC、鎖定畫面）只停止拖曳，不算點擊
canvas.addEventListener('pointercancel', () => api.send('drag-cancel'))
window.addEventListener('blur', () => api.send('drag-cancel'))
canvas.addEventListener('contextmenu', e => { e.preventDefault(); api.send('orb-menu') })

// hover 呼吸；移開時從當下的大小慢慢縮回 1.0，不要瞬間跳回
canvas.addEventListener('mouseenter', () => { canvas.style.transition = ''; canvas.style.transform = ''; canvas.classList.add('hover') })
canvas.addEventListener('mouseleave', () => {
  const now = getComputedStyle(canvas).transform
  canvas.classList.remove('hover')
  canvas.style.transform = now
  canvas.getBoundingClientRect() // 強制套用當下大小，transition 才有起點
  canvas.style.transition = 'transform 0.6s ease-in-out'
  canvas.style.transform = 'scale(1)'
})
