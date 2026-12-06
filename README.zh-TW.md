# agents-widget

[English](README.md) | 繁體中文

[Claude Code](https://claude.com/claude-code) 的桌面角色。顯示每個對話在做什麼，回合結束時冒泡泡通知；你可以去做別的事，Claude 需要你時再回來。

- **一眼看狀態**：藍＝閒置、紫＝工作中、綠＝完成、紅＝需要你。衛星＝執行中的背景 agent。
- **對白泡泡**：每個回合濃縮成 1～3 行。點一下跳回那個對話（VS Code 或 Windows Terminal）。
- **對話**：雙擊角色，跟背景的 Claude Code 對話聊天。
- **Status line**：可選用 `分支 | 模型 | ctx | 5h | 7d | 對話時長`。
- **外觀**：一個外觀一個 JS 檔，可以自己寫。

只支援 Windows。

## 安裝

需要 Node.js 與 Claude Code。

```powershell
git clone https://github.com/ImitatedSky/agents-widget "$HOME\.claude\skills\agents-widget"
cd "$HOME\.claude\skills\agents-widget\desktop"
npm install
```

裝完若沒有 `node_modules/electron/dist`（在 proxy 後面常見），補跑 `node node_modules/electron/install.js`；在 proxy 後面先設 `NODE_USE_ENV_PROXY=1`。

接著**新開**一個 Claude Code 對話，角色就會出現。關掉後在任何對話輸入 `/avatar` 叫回來。

**選用：點泡泡跳回對話**：編譯 `tools/focus-wt.cs`（指令在檔案開頭），再建 `~/.claude/agents-widget/config.json`（UTF-8、不要 BOM）。key 是 `CLAUDE_CODE_ENTRYPOINT` 的值；`front` 用來判斷你正在看的對話，那個對話就不冒泡泡。

```json
{
  "claude-vscode": ["C:/path/to/focus-wt.exe", "{title}", "vscode://anthropic.claude-code/open?session={id}"],
  "cli": ["C:/path/to/focus-wt.exe", "{title}"],
  "front": ["C:/path/to/focus-wt.exe", "{title}", "--front"]
}
```

## 操作

| 操作 | 結果 |
|---|---|
| 拖曳 | 移動角色 |
| 單擊 | 最新 5 則通知；✕ 隱藏一則，「全部清除 ✕」全部隱藏 |
| 雙擊 | 打開／關閉對話 |
| 點泡泡 | 跳回那個對話；✕ 只關閉 |
| 右鍵 | 設定…、全部標為已讀、重新啟動、結束 |

## 運作方式

```
Claude Code ──> mod（hooks/register.ts）──> ~/.claude/agents-widget/sessions/*.json ──> desktop/（Electron）
```

桌面程式只讀這些狀態檔，其他 agent 照同樣格式寫檔就能接上（格式見 `hooks/register.ts` 的 `State`）。外觀見 `desktop/skins/SKIN-API.md`，自己的放 `~/.claude/agents-widget/skins/`。

## 開發

```bash
cd desktop
npm start      # 執行
node --test    # 測試
```

## 授權

MIT
