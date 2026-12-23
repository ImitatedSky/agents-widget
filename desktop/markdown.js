// Claude 回覆的 Markdown 只處理常見幾種：```程式區塊```、# 標題、- 清單、| 表格 |、**粗體**、`code`、連結。
// 全用 DOM 節點組，不用 innerHTML，回覆內容不會被當 HTML 執行
export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

// 依序：**粗體**、`code`、[文字](網址)、直接貼的網址（遇到中文標點就停）
const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^()\s]+(?:\([^()\s]*\)[^()\s]*)*(?: "[^"\n]*")?\)|https?:\/\/[^\s<>"`*|，。、；：！？（）「」『』【】《》]+)/

function link(url, text) {
  let u; try { u = new URL(url) } catch {}
  if (u?.protocol !== 'http:' && u?.protocol !== 'https:') return text // 其他協定與本機路徑只當文字
  const a = el('a', null, text)
  a.href = a.title = u.href // 移上去看得到真正的網址
  a.onclick = e => { e.preventDefault(); api.send('open-link', u.href) }
  return a
}
// 句尾標點不算網址；右括號只有在網址裡沒有對應的左括號時才切掉
function bareLink(s) {
  let url = s
  while (/[.,;:!?'\]]$/.test(url) || (url.endsWith(')') && url.split(')').length > url.split('(').length)) url = url.slice(0, -1)
  return [link(url, url), s.slice(url.length)]
}
function inline(s) {
  return s.split(INLINE).flatMap((p, i) => {
    if (i % 2 === 0) return [p]
    if (p[0] === '`') return [el('code', null, p.slice(1, -1))]
    if (p[0] === '*') return [bold(p.slice(2, -2))]
    if (p[0] !== '[') return bareLink(p)
    const at = p.indexOf('](')
    return [link(p.slice(at + 2, -1).split(' ')[0], p.slice(1, at))]
  })
}
const bold = s => { const b = el('b'); b.append(...inline(s)); return b }

const cells = line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replaceAll('\\|', '|'))
// 表格＝標題列＋欄數相同的 |---|---| 分隔列；回傳各欄對齊，不是表格回 null
function tableAlign(head, sep) {
  if (!head.includes('|') || !sep?.includes('|')) return null
  const s = cells(sep)
  if (s.length !== cells(head).length || !s.every(c => /^:?-+:?$/.test(c))) return null
  return s.map(c => (c.endsWith(':') ? (c[0] === ':' ? 'center' : 'right') : ''))
}
function table(rows, align) {
  const t = el('table')
  t.append(...rows.map((row, r) => {
    const tr = el('tr'), cs = cells(row)
    tr.append(...align.map((al, c) => { // 欄數以標題列為準，多的不顯示、少的留空
      const td = el(r ? 'td' : 'th')
      td.style.textAlign = al
      td.append(...inline((cs[c] ?? '').replace(/<br\s*\/?>/gi, '\n')))
      return td
    }))
    return tr
  }))
  const box = el('div', 'tbl') // 太寬時表格自己左右捲
  box.append(t)
  return box
}

export function md(text) {
  return text.split(/^```[^\n]*\n?/m).flatMap((part, i) => {
    if (i % 2) return [el('pre', null, part.replace(/\n$/, ''))] // 沒收尾的區塊也照樣顯示
    const lines = part.split('\n'), out = []
    let br = false // 表格是區塊，後面不必再換行
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n], align = tableAlign(line, lines[n + 1])
      if (align) {
        const rows = [line]
        for (n += 2; lines[n]?.includes('|'); n++) rows.push(lines[n])
        n--
        out.push(table(rows, align))
        br = false
        continue
      }
      if (br) out.push('\n')
      br = true
      const h = line.match(/^#{1,6}\s+(.*)/)
      const li = line.match(/^(\s*)[-*]\s+(.*)/)
      out.push(...(h ? [bold(h[1])] : li ? [li[1] + '• ', ...inline(li[2])] : inline(line)))
    }
    return out
  })
}
