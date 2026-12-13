# agents-widget

<p align="center"><img width="160" alt="agents-widget" src="https://github.com/user-attachments/assets/26217b2c-adf1-47b3-94d0-c2f8804e354f" /></p>

English | [繁體中文](README.zh-TW.md)

A desktop mascot for [Claude Code](https://claude.com/claude-code). It shows what every session is doing and pops a speech bubble when a turn finishes, so you can work elsewhere and come back when Claude needs you.

- **Status at a glance**: blue = idle, purple = working, green = done, red = needs you. Satellites = running background agents.
- **Speech bubbles**: a 1–3 line summary of each finished turn. Click one to jump back to that session (VS Code or Windows Terminal).
- **Chat**: double-click the avatar to talk to a background Claude Code session.
- **Status line**: optional `branch | model | ctx | 5h | 7d | duration`.
- **Skins**: one JS file each; write your own.

Windows only. The interface is in Traditional Chinese.

## Install

Requires Node.js and Claude Code.

```powershell
git clone https://github.com/ImitatedSky/agents-widget "$HOME\.claude\skills\agents-widget"
powershell -ExecutionPolicy Bypass -File "$HOME\.claude\skills\agents-widget\tools\install.ps1"
```

The script installs Electron, builds the jump-back helper (`focus-wt.exe`) and writes `~/.claude/agents-widget/config.json`. Behind a proxy, set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` first.

Then open a **new** Claude Code session; the avatar starts. If you close it, type `/avatar` in any session.

## Using it

| Action | Result |
|---|---|
| Drag | Move the avatar |
| Click | Latest 5 notifications; ✕ hides one, 全部清除 ✕ hides all |
| Double-click | Open / close the chat |
| Click a bubble | Jump back to that session; ✕ just closes it |
| Right-click | Settings…, Mark all read, Restart, Quit |

## How it works

```
Claude Code ──> mod (hooks/register.ts) ──> ~/.claude/agents-widget/sessions/*.json ──> desktop/ (Electron)
```

The desktop app only reads those state files, so other agents can plug in by writing the same format (see the `State` type in `hooks/register.ts`). Skins: see `desktop/skins/SKIN-API.md`; put your own in `~/.claude/agents-widget/skins/`.

## Development

```bash
cd desktop
npm start      # run
node --test    # tests
```

## License

MIT
