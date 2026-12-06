// 角色右鍵選單：main 拿到大小後才定位顯示；點選項、失焦（main 處理）、Esc 都會關
const frame = document.getElementById('frame')
for (const b of document.querySelectorAll('[data-pick]')) b.onclick = () => api.send('menu-pick', b.dataset.pick)
const items = [...document.querySelectorAll('[data-pick]')]
addEventListener('keydown', e => {
  if (e.key === 'Escape') return api.send('menu-pick', null)
  // 上下鍵在選項間移動，跟原生選單一樣
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const i = items.indexOf(document.activeElement), d = e.key === 'ArrowDown' ? 1 : -1
  items[(i + d + items.length) % items.length].focus()
})
// 先套主題再量大小：main 量好才顯示，不會先閃一下暗色
const theme = s => { document.documentElement.dataset.theme = s.theme === 'light' ? 'light' : 'dark' }
theme((await api.invoke('init')).settings)
api.on('settings', theme)
const r = frame.getBoundingClientRect()
api.send('menu-size', Math.ceil(r.width), Math.ceil(r.height))
