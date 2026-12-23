// node --test：用最小的假 document 把節點轉成字串比對
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { md } from './markdown.js'

const str = n => (typeof n === 'string' ? n : `<${n.tag}${n.href ? ' ' + n.href : ''}${n.style.textAlign ? ' ' + n.style.textAlign : ''}>${n.kids.map(str).join('')}</${n.tag}>`)
globalThis.document = { createElement: tag => ({ tag, style: {}, kids: [], append(...k) { this.kids.push(...k) }, set textContent(t) { this.kids = [t] } }) }
const html = s => md(s).map(str).join('')

test('表格：對齊、格內格式、跳脫的 |、欄數不齊', () => {
  assert.equal(html('前\n| 誰 | 做 |\n|---|--:|\n| **我** | `a\\|b` | 多 |\n| 你 |\n後'),
    '前<div><table><tr><th>誰</th><th right>做</th></tr><tr><td><b>我</b></td><td right><code>a|b</code></td></tr><tr><td>你</td><td right></td></tr></table></div>後')
})
test('不是表格的照舊', () => {
  assert.equal(html('a | b\nc | d'), 'a | b\nc | d')
  assert.equal(html('a | b\n---'), 'a | b\n---')
  assert.equal(html('```\n| a | b |\n|---|---|\n```'), '<pre>| a | b |\n|---|---|</pre>')
  assert.equal(html('# 標題\n- **x** `y`'), '<b>標題</b>\n• <b>x</b> <code>y</code>')
})
test('連結：兩種寫法、句尾標點、括號、粗體與表格內', () => {
  assert.equal(html('看 [文件](https://a.com/x_(y))。'), '看 <a https://a.com/x_(y)>文件</a>。')
  assert.equal(html('（https://a.com/b）, (https://a.com/c).'), '（<a https://a.com/b>https://a.com/b</a>）, (<a https://a.com/c>https://a.com/c</a>).')
  assert.equal(html('**[a](http://b.com/)**'), '<b><a http://b.com/>a</a></b>')
  assert.match(html('|a|b|\n|-|-|\n|[x](https://c.com/)|https://d.com/|'), /<td><a https:\/\/c\.com\/>x<\/a><\/td><td><a https:\/\/d\.com\/>/)
})
test('http／https 以外只當文字', () => {
  for (const u of ['javascript:alert(1)', 'file:///C:/a.exe', 'ms-settings:x', 'desktop/panel.js', '//evil.com']) assert.equal(html(`[a](${u})`), 'a')
})
