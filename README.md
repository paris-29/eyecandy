<div align="center">

# eyecandy

**A character who lives on your desktop, and happens to be Claude Code.**

A 3D VRM companion for Linux (Hyprland first, any X11/XWayland desktop works) that idles,
looks at your cursor, reacts when you pat or poke her, sits on your windows, wears
headphones when you play music, talks with an offline voice… and, when you need it, pulls
up a hover chair and a holographic display and does real work through Claude Code.

<img src="docs/screenshots/mood-poses.png" alt="Six mood poses: peace sign, cheer, arms crossed, thinker, hands behind head, bashful" width="100%">

<sub>Shown with the three-vrm sample model. Bring any VRM you have the rights to.</sub>

</div>

---

## What she does

| | |
|---|---|
| <img src="docs/screenshots/coding-mode.png" alt="Coding mode: the chat panel on the left, she sits on a hover chair typing on a holo keyboard, a RUN card floating by her" width="430"> | **Coding mode.** She pulls up a hover chair and a holo keyboard; the panel streams Claude Code (the Agent SDK, using *your* Claude Code login). Every tool call becomes something she does with her hands: tapping a RUN card, pulling a download down, swiping through search results. Anything risky shows a permission card first. Pick up any earlier session, Eyecandy's or your terminal's. |
| **Her own life.** Breathing, weight shifts, blinking, fidgets, stances. Pat her head, poke her (three times and she pouts), drag her around (she swings), drop her at a screen edge and she peeks. She strolls, hops onto window tops, lounges on her couch, takes a walk off-screen, and comes back. **Mood poses**: a peace sign when she's happy, arms crossed when she's annoyed, rubbing her eyes at 2 AM. | <img src="docs/screenshots/music.png" alt="She wears headphones while music plays" width="260"> |
| <img src="docs/screenshots/settings-character.png" alt="Settings › Character: a live stage with pose buttons, character cards and the model list" width="430"> | **Make her yours.** Characters are a VRM + a personality + habits (energy, how she reacts, her voice). The Character page opens with her alive on a stage, pose buttons, a card per character and every model with its licence. Profiles switch character + brain: Claude Code login, an Anthropic API key, or any Anthropic-compatible endpoint (Ollama, LM Studio, a gateway). |
| **Routines (cron for her).** "Every weekday at 9, give me a morning brief." She runs it on her own, in a session that can't ask for permissions, and tells you the result: a bubble, a notification, her voice. Plus to-dos, reminders, alarms and timers she announces. | <img src="docs/screenshots/routines.png" alt="Planner › Routines with templates and a schedule form" width="260"> |

**A real chat.** `/` commands (new, resume, model, cd, compact, status, theme…), `@file`
mentions from your project, a session line (model, turns, cost), a chat window you can
maximise or pop out of coding mode, and five themes: Holo, Terminal (the Claude Code look),
Sakura, Paper, Midnight.

**Voice, offline.** "Hey Momo…": Silero VAD + Moonshine speech recognition + Kokoro voice, all
on the CPU through sherpa-onnx (models download once, ~460 MB). Talk over her to interrupt; a
mic switch keeps the microphone closed; `eyecandy --talk` is push-to-talk for any hotkey or
headset button.

**Desktop and connectors.** Screenshots, windows, clicks and typing (off by default, each one
approved), MCP servers of your own, access rules per tool (ask / allow / never), and a memory
of you she keeps between sessions.

## Install (Linux, from source)

Requirements: Node 22+, pnpm, Rust (stable), the Tauri v2 Linux deps (WebKitGTK 4.1, etc.),
[Claude Code](https://claude.com/claude-code) logged in (or an API key). Optional:
`playerctl` (music), `pw-record` / PipeWire (voice), `grim`, `ydotool`, `wtype` (desktop
tools), `notify-send`.

```bash
git clone https://github.com/paris-29/eyecandy && cd eyecandy
pnpm install
pnpm dev                       # run it (Vite on 127.0.0.1:1420 + the Tauri shell)

# or install a release build for your user
CARGO_BUILD_JOBS=6 pnpm --filter @eyecandy/shell tauri build --no-bundle
install -m 755 apps/shell/target/release/eyecandy ~/.local/bin/
```

First run opens a short setup: name, character, brain, voice. Right-click her (or press `M`)
for the menu. Release builds ship no models: import a `.vrm` in Settings › Character.

<details>
<summary>Hyprland, NVIDIA, Wayland notes</summary>

- Runs under XWayland; Hyprland windows are floated, pinned and un-decorated through
  `hyprctl`, and the cursor comes from Hyprland's IPC socket.
- NVIDIA laptops: by default WebKit renders on the integrated GPU (Settings › Display ›
  GPU); `EYECANDY_GPU=nvidia` forces the dGPU.
- `EYECANDY_NATIVE_WAYLAND=1` opts out of XWayland.

</details>

## How it's built

```
apps/shell       Tauri v2 (Rust): transparent always-on-top windows, cursor feed, Hyprland,
                 settings / planner / characters / models / secrets storage, sidecar relay
apps/renderer    Vite + TypeScript + three.js + @pixiv/three-vrm: her body (pose layers, IK,
                 emotions, mood poses, cloth), the panel, settings, planner, chat windows
packages/agent   Node sidecar: Claude Code via the Claude Agent SDK, her MCP tools (desktop,
                 planner, memory, her own body), offline voice, routines
packages/protocol  the JSON-lines messages between the sidecar and the UI
```

The avatar only reacts to events, the agent decides, the shell executes. Every frame builds
a pose from layers (idle → look-at → reactions → poses → grab) and two-bone arm IK keeps
hands out of the body on any model. More in [`CLAUDE.md`](CLAUDE.md).

## Models and licences

No VRM files are in this repository. Use models you made (VRoid Studio is free) or whose
licence allows it; Settings shows each model's licence fields. The built-in characters Nyx
and Momo are original characters (`docs/characters/`). Please don't ship characters from
existing franchises.

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE.md): free to use, study, change and share for any
noncommercial purpose (personal use, hobby projects, research, schools, charities).
**Selling it or using it commercially is not allowed** without written permission. Ask
if you'd like a commercial licence.

## Status

v1 beta, Linux first. Windows: the shell builds; voice capture and a few desktop tools are
still Linux-only. Next: a camera hand-sign wake word (instead of an open mic), earbud
push-to-talk, the launch film.
