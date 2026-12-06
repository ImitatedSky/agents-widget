# 外觀外掛介面

一個外觀＝一個 ES module 檔，放在 `skins/<key>.js`（內建）或 `~/.claude/agents-widget/skins/<key>.js`（使用者自訂，同 key 蓋過內建）。純 JavaScript，不需要編譯。

```js
export default {
  key: 'aicloud',            // 唯一代號，與檔名相同
  name: '雲點球',          // 設定畫面顯示的名稱
  create() {                 // 每次切換到這個外觀時呼叫一次
    return {
      // 狀態：'idle' | 'working' | 'done' | 'attention'；agents：執行中的背景 agent 數（0~8）
      // 主程式每 0.7 秒呼叫一次，狀態沒變時不可重置動畫
      setState(status, agents) {},
      // 畫一幀。ctx 是 120x120 邏輯像素的 Canvas2D（已依螢幕 DPI 縮放、已清空）
      // t：秒（單調遞增），dt：距上一幀秒數（已限制最大 0.1）
      // cursor：游標相對畫布左上角的位置 { x, y }，游標不在附近時為 null
      frame(ctx, t, dt, cursor) {},
      // 現在是否需要高幀率（working、動畫轉場中）；主程式依此選「閒置／工作中」幀率上限
      busy() { return false },
      destroy() {},
    }
  },
}
```

安全：外觀是在角色視窗裡執行的任意 JavaScript，只放自己寫的或信任來源的檔案。

規則：

- 不要自己跑 `requestAnimationFrame` 或計時器；幀率由主程式控制（使用者在設定裡調上限），外觀只在 `frame()` 裡畫。
- 時間只用傳進來的 `t`／`dt`，不要讀 `Date.now()`／`performance.now()`，預覽頁才能畫任意時間點。亂數可用 `Math.random()`。
- 背景透明：不要填滿整個畫布。
- 只用 Canvas2D（瀏覽器會用顯示卡加速）。光暈用 `createRadialGradient` 或 `globalCompositeOperation = 'lighter'`，不要用 `ctx.filter = 'blur()'`（很耗）。
- `busy()`：attention 只在進入後幾秒回傳 true，之後回 false；沒人處理的 attention 可能掛一整晚，不該一直用高幀率。
- 狀態一眼可辨：idle 冷靜、working 忙碌、done 開心或完成感（有未讀結果）、attention 要你注意（偏紅）。

預覽：`node tools/serve.mjs` 後開 `http://localhost:5179/skins/_preview.html?skin=<key>&state=working&agents=2&from=0&to=20&n=8&scale=3`，用 headless Chrome 截圖：

```
"C:\Program Files\Google\Chrome\Application\chrome.exe" --headless=new --window-size=2000,500 --screenshot=out.png "http://localhost:5179/skins/_preview.html?..."
```
