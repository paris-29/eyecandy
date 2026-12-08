# Overnight build, 9 Dec 2026 (03:45–05:30)

Branch: **`overnight`** (from `eyecandy-mvp` at `b247595`). Nothing merged, nothing installed,
nothing pushed. `eyecandy-mvp` is exactly as you left it.

## Before the 1 PM beta: read this first

- **The agent sidecar runs from this working tree** (`agent.rs agent_dir()` is the repo path),
  whichever binary you start. The repo is checked out on `overnight` now. To ship the old
  state: `git checkout eyecandy-mvp`. To ship the new one: merge (below).
- Merge and install when you are happy:
  ```bash
  cd ~/Documents/project-ec
  git checkout eyecandy-mvp && git merge --ff-only overnight
  CARGO_BUILD_JOBS=6 pnpm --filter @eyecandy/shell tauri build --no-bundle
  pkill -x eyecandy; install -m 755 apps/shell/target/release/eyecandy ~/.local/bin/ && eyecandy &
  ```
  New settings fields (`micMuted`, `moodPoses`) need the new binary: the old shell drops
  fields it does not know.
- Remote Control is running in this repo (session "Eyecandy overnight"):
  https://claude.ai/code/session_015SLeqXq2h7vXUivhwSJSy4 . Stop it with
  `pkill -f "claude remote-control"`.

## What changed (9 commits)

| # | Change | How to try it |
|---|---|---|
| 1 | **Bug fix: coding/chat mode stuck on "Starting…", her typing nonstop.** Claude Code only sends `system/init` after the first message, so the status never left `starting`, and the desk animation treated `starting` as work. Now ready comes from the SDK handshake (`initializationResult()`), `starting` is a quiet look at the display, the chat window asks for the current status when it opens, and switching chat → coding closes the chat window properly. | Open coding mode: "Ready" within ~2 s, she idles (spins, glances) instead of typing. Open chat after coding: the status is right. |
| 2 | **Mic switch** in the panel header and the collapsed dock (only with voice on). Off = mic closed (no wake word, no listening after answers); Talk still works once. | Voice on → mic-with-slash button by the status. |
| 3 | **Mood poses**: 12 held poses (peace sign, cheer, bashful, hands behind head, hands on hips, arms crossed, thinker, rub eyes, hug self, gasp, head scratch, slouch). Strong feelings (reply tags, Feelings ring) bring their pose; her mood picks one now and then when left alone; the assistant can strike them (`strike_*`). Toggle: Behaviour › Mood poses. | Right-click → Feelings → Happy (peace sign). Dev: `?demo=idle&pose=peace&freeze=2`. |
| 4 | **Character page, visual first**: she's on a live stage with "Strike a pose" buttons (also on the desktop), then cards for every character with a portrait (click to switch), then **every VRM** with its portrait, size, who uses it, title/author/licence. Home shows her portrait. | Settings › Character. |
| 5 | **Routines** (scheduled jobs, like cron): Planner › Routines, with 4 templates (morning brief, evening wrap-up, tech news, water & stretch), "at a time" + weekday chips / every N / once, pause, Run now, last result. She runs each in its own session and reports (bubble, notification, chime, voice if ticked). The assistant can add them by voice ("every weekday at 6 check…"); schedules also take cron lines. | Planner › Routines › Morning brief › Add, then Run now. |
| 6 | `eyecandy --talk` / `--hush` from any hotkey: push-to-talk for the earbuds idea. | `eyecandy --talk` in a terminal while it runs. |
| 7 | Soft ground shadow under her feet (and her chair/couch). | Look at her feet on a light wallpaper. |
| 8 | Right-click › Pose › **Strike a pose** ring (7 + "More poses"). | Right-click her › Pose › ✌. |
| 9 | CLAUDE.md documents all of it (new sections: Mood poses, Stage and gallery, Routines; Voice and Assistant notes). | |

## Checked, and not checked

Checked: `pnpm typecheck` clean; `cargo check` clean; release build (see the end of this
file); the sidecar on its own reports `idle` ~2 s after config (it used to stay
`starting`); a real routine ran end to end (`job-started` → `job-result ok "Routine test ok."`,
3 s, ~$0.10); the schedule parser on 11 inputs; screenshots of all 12 poses, the
Character page, Home, the Routines tab and the coding panel with the mic switch (headless
Chromium, dev stand-in models).

Not checked (needs you or the real app): the new binary running on your desktop (I did
not restart Eyecandy: I run inside it); the mic switch with real voice; mood poses on Nyx /
Momo themselves (screenshots used the dev sample model; hand targets are IK so they should
carry over, but look at peace/gasp/hug); the chat window status sync; `--talk` relaying
through single-instance; routines firing on schedule inside the app; how the settings
portraits look with release builds (no bundled sample models there: the stand-in is your
first imported VRM).

## Ideas researched, not built yet (your Planner to-dos)

**Camera hand-sign wake word** (instead of an always-open mic): the cheapest private path
is in the sidecar, not the webview (WebKitGTK camera access is unreliable):
`ffmpeg -f v4l2 -video_size 320x240 -framerate 5 -i /dev/video0 -f rawvideo -pix_fmt rgb24 -`
→ MediaPipe's palm detector + hand landmarker as ONNX (PINTO model zoo has converted ones)
on `onnxruntime-node` → a tiny rule (open palm held ~1 s, or a "V") → `voice.talk()`.
About 5 fps, frames never leave memory; show a camera dot like the mic dot, and a
Settings switch that is off by default. Estimate: a day.

**Earbuds push-to-talk**: Bluetooth earbuds send AVRCP play/pause/next; on Linux they reach
apps through `mpris-proxy` (BlueZ) as media keys. With `--talk` in place, it's only a
binding. Hyprland example (pick a key your earbuds send that you don't need, often
"previous" on a triple tap): `bind = , XF86AudioPrev, exec, eyecandy --talk`. To keep
play/pause for music, a later step could detect long-press in `media.rs`. Untested
with your earbuds.

**More voice interactions / caring**: she already does breaks, water and sleep (`care`).
Next: ask a question back after a long silence (talks-first with a memory topic), notice
mood from your voice length/tone (cheap: words per minute), and "how did X go?" follow-ups
from memory the day after.

**"Shadow, clipping of booting code mode, Claude-like interface"** (old to-do): the shadow
is done; "booting" was the stuck-Starting bug (fixed). Clipping when the chair pops in and
a Claude-Code-like chat look are still open: tell me which clipping you saw.

## Next steps I'd suggest

1. Try it for 10 minutes (merge, install, restart), then ship the beta from `eyecandy-mvp`.
2. Pose polish on your real models: `?demo=idle&pose=<kind>&model=models/<file>.vrm`.
3. Routine results as a history list (only the last one is kept now).
4. Camera hand-sign wake (plan above).

## Release build

`CARGO_BUILD_JOBS=6 pnpm --filter @eyecandy/shell tauri build --no-bundle` finished cleanly at
about 05:20 (`apps/shell/target/release/eyecandy`, not installed). The radial "Strike a pose"
ring was added after that build (TypeScript only, typechecks), so rebuild before installing.
