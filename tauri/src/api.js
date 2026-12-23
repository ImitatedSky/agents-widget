// 跟 Electron 版 preload.cjs 同一組 api，orb.js 不用改
;(() => {
  const handlers = {}
  const call = (ch, args) => window.__TAURI_INTERNALS__.invoke('ipc', { ch, args })
  window.api = {
    send: (ch, ...a) => { call(ch, a) },
    invoke: (ch, ...a) => call(ch, a),
    on: (ch, fn) => { (handlers[ch] ??= []).push(fn) },
  }
  window.__emit = (ch, v) => (handlers[ch] || []).forEach(fn => fn(v))
})()
