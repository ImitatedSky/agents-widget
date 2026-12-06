// 本機靜態伺服器，給外觀預覽頁用（ES module 不能從 file:// 載入）。用法：node tools/serve.mjs [port]
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' }
const port = +(process.argv[2] || 5179)

createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
  if (!path.startsWith(root)) { res.writeHead(403).end(); return } // 不讓 ../ 跑出專案資料夾
  let body
  try { body = await readFile(path) } catch { res.writeHead(404).end(); return } // 先讀檔再送標頭，避免讀失敗時重複送標頭而崩潰
  res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream' }).end(body)
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`))
