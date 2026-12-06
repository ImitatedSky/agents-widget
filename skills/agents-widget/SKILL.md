---
name: agents-widget
description: Use when the user asks to install, start, stop, or troubleshoot the agents-widget desktop avatar (桌面角色／光球通知小工具), change its look or performance settings, add a skin, or asks why a Claude Code session did not show a notification on it.
---

# agents-widget

A desktop mascot that shows the status of every Claude Code session and its background agents, and pops a speech bubble when a turn finishes. Full docs: `<plugin root>/README.md`.

`<plugin root>` is two folders up from this file (it contains `.claude-plugin/`, `hooks/`, `desktop/`). The desktop app is Electron, in `<plugin root>/desktop/`.

## Tasks

| The user wants | Do |
|---|---|
| First install | Run `npm install` in `<plugin root>/desktop`. Behind a proxy, Electron's postinstall downloads its binary from GitHub: set `NODE_USE_ENV_PROXY=1` so Node uses `HTTPS_PROXY`. If `node_modules/electron/dist` is missing afterwards, run `node node_modules/electron/install.js` |
| Start it (the avatar was closed) | Tell the user to type `/avatar` in any session; or run `"<plugin root>/desktop/node_modules/electron/dist/electron.exe" "<plugin root>/desktop" --ensure` (exits if already running) |
| Start while developing | `npm start` in `<plugin root>/desktop` |
| Stop | Right-click the avatar or the tray icon → Quit |
| Restart (the avatar stopped responding to clicks) | Right-click the avatar or the tray icon → Restart |
| Skin, notifications, frame rate, font size, bubble width/opacity | Tell the user: right-click the avatar → Settings… |
| Add a skin | Write one JS file following `<plugin root>/desktop/skins/SKIN-API.md`, put it in `~/.claude/agents-widget/skins/`, restart the app |
| Start at login | Only when the user asks: create a shortcut to the Start command in `shell:startup` |

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| A session is missing or never notifies | It was open before the mod was installed, so the mod is not loaded there. See the next section |
| It shows up but no bubble pops | Notifications for that session are off (Settings → per-session notifications), or the user is looking at that session (it only changes colour) |
| The avatar is gone | The app is not running: Start it |
| High CPU | Cost is roughly proportional to frame rate (about 0.6–0.8% of one core per frame per second): Settings → Performance → Saver or Standard |
| Clicking a bubble does not jump back | Check `~/.claude/agents-widget/config.json` (must be UTF-8 **without** BOM) and that `focus-wt.exe` exists at the path it names; jump attempts are logged in `~/.claude/agents-widget/error.log` |

## When a session has not loaded the mod (handle it yourself, do not just tell the user to check)

Every time this skill loads, or the user says a session did not notify or is missing from the avatar, check first:

1. Run `node "<plugin root>/tools/check-mod.mjs" <current sessionId>`. It lists live sessions without a state file (`~/.claude/agents-widget/sessions/<id>.json`).
2. **The current session is not loaded**: the mod itself is not loading. Check that `~/.claude/skills/agents-widget` exists and is (or links to) `<plugin root>` and that `hooks/register.ts` is there; then tell the user this session must be reopened to load it.
3. **Other sessions are not loaded**: they were open before the mod was installed. They cannot be loaded from outside; do not close the user's tabs or terminals. The avatar still gives them turn-end notifications from their transcripts (slower, no red frame). Say it once: list which ones (name, id, VS Code or terminal); reopening them loads the mod; if the user does not want to, leave it.
4. Do not repeat yourself: mention the same batch of unloaded sessions only once per session.

Sessions started by `claude -p` or the SDK (`CLAUDE_CODE_ENTRYPOINT` starts with `sdk`) are deliberately not tracked.
