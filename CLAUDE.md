# Eyecandy

A VRM avatar that lives on the Linux and Windows desktop, backed by a tool-using agent.
Plan: "Eyecandy: Agentic Desktop Companion Plan" (Claude doc, https://claude.ai/artifact/8f8zc54YvfhyboeaBvmNkP).

## Stack

- `apps/shell`: Tauri v2 (Rust). Transparent, borderless, always-on-top window; owns the
  screen, mouse and keyboard; streams the global cursor to the renderer. Decides nothing.
- `apps/renderer`: Vite + TypeScript in the webview. three.js + `@pixiv/three-vrm`.
- `packages/agent`: Node/TS sidecar running Claude Code through the Claude Agent SDK
  (`@anthropic-ai/claude-agent-sdk`, uses the user's Claude Code login). `packages/protocol`:
  the message types between sidecar and UI.
- The shell starts the sidecar on first use (`agent.rs`, dev: `tsx src/index.ts` from the
  repo) and relays JSON lines: UI `agent_send` -> stdin; stdout -> `agent` event. No port.

## Folder map

```
apps/shell/src/main.rs            builder, commands, `--settings` flag (opens settings at launch)
apps/shell/src/settings.rs        Settings (serde camelCase) in <config>/dev.eyecandy.app/settings.json;
                                  get_settings / update_settings (merge patch, save, emit `settings-changed`)
apps/shell/src/windows.rs         avatar window size/on-top/workspaces, settings window, tray, quit/restart/gpu_info
apps/shell/src/characters.rs      user character profiles: list/save/delete, emits `characters-changed`
apps/shell/src/models.rs          user VRMs in <app data>/models: list/import (raw IPC body)/read (raw bytes)/delete
apps/shell/src/cursor.rs          ~30 Hz global cursor feed -> `cursor` event (CSS px, window-relative)
apps/shell/src/platform/          env before GTK starts (X11, GPU choice); hyprland.rs window fixes
apps/renderer/index.html          avatar window          settings.html   settings window (multi-page Vite build)
apps/renderer/src/main.ts         scene, framing, model (re)mount, `frame()` = one animation step, render loop
apps/renderer/src/avatar/         pose.ts (per-frame layered bone offsets), face.ts (expression blending),
                                  idle.ts (Idle: weight shift, breathing, relaxed arms/fingers, fidgets),
                                  lookAt.ts, hit.ts (raycast regions + head circle), reactions.ts
                                  (pat/poke/angry/wave/land), grab.ts (pendulum while carried), load.ts
apps/renderer/src/interaction.ts  pointer state machine (click/hold/drag/double-click/pet/right-click)
apps/renderer/src/ui/             effects, radial menu, holo display, bubble, avatar.css
apps/renderer/src/planner/        Planner window (to-do, reminders, timer)
apps/renderer/src/settings/       settings window UI
apps/renderer/src/shared/         settings.ts (types + IPC, mirrors settings.rs), modelInfo.ts (VRM licence meta)
apps/renderer/src/debug/          fps.ts (optional overlay), demo.ts (dev-only pose demo, see below)
assets/models, assets/animations  served at / by Vite (publicDir); dev-sample.vrm is stripped from builds
```

## Characters

A character = model + persona + behaviour. Built-ins live in `characters/<id>/character.json`
+ `persona.md` (bundled into the renderer with `import.meta.glob`). User profiles are JSON in
`<app data>/characters/<id>.json` via `characters.rs`; a user file with a built-in's id is the
user's edited copy ("Reset" deletes it). The schema, defaults and clamping live in
`apps/renderer/src/shared/characters.ts` (`normalize`); the shell stores JSON as given.
Settings only hold the active id (`character`). Behaviour knobs: energy, expressiveness,
headFollow, fidgetEvery + fidget toggles, patMood, pokeTolerance, waveSize, greeting. They are
applied through `Idle.setBehaviour`, `Reactions.setBehaviour`, `Face.expressiveness` and the
look-at head weight. Built-ins: Nyx (calm) and Momo (cheerful); both are original characters,
models built in VRoid from `docs/characters/`. Never add characters based on existing
franchises; models must be original or properly licensed.

## Poses, IK and sitting

- `avatar/ik.ts` (ArmIK): two-bone arm IK on the normalized rig, run after `Pose.apply`.
  Goals are hand targets in a body bone's frame (hips/chest/head), scaled by arm length.
  A `BodyProfile` measured from the model's mesh pushes targets out of the torso (`exit`
  picks the direction) and `layer` stacks one hand in front of the other, so hands never
  clip into each other or the body on any model. Reactions and the grab mark arms busy and
  IK yields.
- Stances (relaxed/folded/behind/hip/crossed) live in `idle.ts`, crossfaded, weighted per
  character (`behaviour.stances`). Fidgets yawn and hairTouch also use IK.
- `avatar/sit.ts`: seated pose (3 hand styles, leg swing). `perch.rs` + `hyprland::find_surface`
  move the window so the seat line rests on a window top edge or the screen bottom, follow
  that window, and emit `perch-lost` when it closes or leaves the workspace.
- Pop in/out: the rig scales about her feet (the grab resets its pivot once settled).
- Furniture (`avatar/furniture.ts`): procedural toon couch + side table under `popper`
  (not the grab rig), sized from `Sit.seatY` and coloured by `character.couchColor`.
  `settings.couch` = she owns a couch. "Lounging" (main.ts) pops it in and sits her on it:
  by herself after `behaviour.sitsAfter` s without pointer interaction, or from the menu;
  she gets up when picked up, from the menu, or after `standsAfter`. `sideTable` widens the
  window by 260 px (`windows.rs`).
- VRM 0.x: models face -Z in their own space. `Pose.apply` negates X/Z rotation and ArmIK
  flips goal/pole X/Z and measures the body in a facing frame (same convention three-vrm's
  VRMA loader uses). Test with `?demo=...&model=models/dev-vrm0.vrm` (dev-only file).
- Reach (`avatar/reach.ts`): cursor projected onto a plane in front of her chest; the nearer
  hand reaches within 1.35 arm lengths (IK 'world' frame goal), takes hold when the cursor
  rests by the hand, lets go when yanked. `settings.reachCursor`. Demo: `&cursor=x,y`.
- Radial menu (`ui/radial.ts`): right-click or M; ring track + highlight arc; submenus
  replace the ring (≤3 items on a top arc); right-press-flick-release selects; keys 1–9,
  arrows+Enter, Backspace, Esc; Quit needs two clicks; centre shows the character name in
  their colour. Scroll over her to resize. Demo: `?demo=idle&menu[=index]&couch&table`.

## Assistant (coding mode)

- `packages/agent/src/index.ts`: one long-lived `query()` fed by an async inbox; system
  prompt = Claude Code preset + `append` (character persona, short holo replies, end with one
  emotion tag). Streams `text` deltas, `reply` (tag stripped) + `emote`, `tool` start/end,
  `status`, `result`, `session` (persisted in settings.agentSession to resume).
- Permissions (`canUseTool`): read-only tools auto-allowed; everything else (Bash, Write,
  Edit, desktop tools, screenshots) shows a card on the holo display: Allow once / this
  session / Deny. Desktop input tools are refused outright unless settings.desktopControl.
- `packages/agent/src/desktop.ts`: in-process MCP server `desktop`: screenshot (grim, scaled
  to 1366 px, coordinates mapped back), click/move/scroll (hyprctl movecursor + ydotool),
  type_text/press_keys (wtype), list/focus windows, open_url (xdg-open), open_app
  (hyprctl exec, single program name), notify. execFile only, no shell.
- Renderer: `settings.codingMode` widens the window by 460 px (`windows.rs`); hover chair +
  holo keyboard (`furniture.ts`, normal blending: the window is transparent), she sits and
  types (`avatar/typing.ts`, IK on the keyboard, faster while the agent works); the display
  is `ui/holo.ts` (DOM). Demo: `?demo=idle&coding` (W=860).
- Desk life (`avatar/codingLife.ts`): per agent state: idle acts (spin, swivel, hands behind
  head, stretch, drum, glance), thinking (hand on chin, eyes up), working (typing bursts +
  glances), waiting for permission (eyes on you, wave + bounce + "!" bubble every ~5 s).
  Returns focus (user/panel/keys/up; the cursor is ignored in coding mode), typing level,
  chair yaw (applied to `popper`), per-hand busy (typing yields that hand).
- Focus gear (`avatar/gear.ts`): visor or red headband sized from the model's head mesh and
  moved with the head bone's rotation since rest; shown while thinking/working.
- Layout: the display is on the left; she sits on the right turned `DESK_YAW` (-0.42 rad)
  toward it. Her screen position comes from the camera's view offset (`viewShift`), never
  from moving her body: moving the body through space swings skirts and hair.
- Cloth (`avatar/cloth.ts`): skirt spring joints are found by rest position (knee to just
  above hips, central, not under the head). Adds a thigh capsule collider per leg to them
  (re-adding the joints so the manager re-sorts and updates collider matrices; without that
  added colliders silently do nothing). While seated: gentle forward/down gravity on the
  front panels; while the chair turns or she sits/stands: extra damping (skirts get no extra
  stiffness). Demo: `&nocolliders[&nothighs]&clothlog` logs skirt joints inside the thighs.
- Screenshot tool for the demo: `W=860 node apps/renderer/scripts/shoot.mjs "<url>" out.png`.
- `ui/bubble.ts` (speech bubble above the head).
- Holo cards (`avatar/holoCards.ts`): each tool call is classified (run/test/install/download/
  copy/git/search/read/edit/desktop, from the tool name + raw command the agent sends as
  `detail`) and gets 3D cards in `popper` space around her chest that she handles via IK:
  tap (run), reach-up-and-pull (download/install), carry a chip between two cards (copy),
  push two cards together (git), swipe a fan (search), scroll (read). Busy hands are passed
  to typing. Demo: `&tool=run|download|copy|git|search|read`.
- Dragging her at the desk moves the window only (she stays seated); she bobs with the chair
  (`popper.position.y`). "Boss mode" idle: feet up on the keyboard. Headband only (no visor).
- Chat mode (`settings.chatMode`, +380 px window): the same agent and panel (`compact`),
  no desk; she stands turned toward it. Coding and chat mode replace each other. The panel
  can be collapsed to a tab ("–" / "Hide chat").
- Demo: `?demo=idle&coding&agent=thinking|working|waiting&gear=visor|headband` (W=860).
- TODO: bundle the sidecar for release builds (it runs from the repo in dev).

## Planner (to-dos, reminders, alarms, timers)

`planner.rs` stores `<config>/planner.json` and emits `planner-changed`; `notify` runs
notify-send. Planner window = `planner.html` (`src/planner/`), opened with `open_planner(tab)`.
The avatar window fires due reminders (bubble, wave, chime via WebAudio, notification) and
answers the agent's planner tools (`packages/agent/src/planner.ts`: list, add_todo,
complete_todo, add_reminder) through `planner-request` / `planner-result` messages.

## Edge hiding

Dropped with most of her window off the screen's side, she slides in to show ~38% and peeks
(turned in, leaning out). The cursor near her (after it first moved away) pops her back out.

## Strolling

`avatar/stroll.ts`: when idle and standing (not coding, lounging, perched, held, menu open),
every ~35–80 s (scaled by energy) she walks 160–520 px along the screen: walk cycle on the
pose, body turned ~65° toward the walk, window moved at stride speed via `avatar_move_to`
(Hyprland socket). Stops when the pointer comes over her or she is grabbed. Demo `&walk=1`.

## Emotions

- `avatar/emotions.ts`: 15 emotions (= persona emotion tags) as recipes: VRM preset mix +
  eyelid level + gaze (down/up/away, overrides the cursor for the eyes) + a small gesture.
  `Emotions.show(tag, now, intensity)`; one at a time. Triggered from the Feelings ring or
  the `avatar-emote` event `{tag, intensity?}` (the agent will emit this).
- `avatar/mood.ts`: valence / annoyance / boredom / sleepy (night 23–6h), pushed by pats,
  pokes, carrying and holding the cursor; drifts to a per-character baseline (energy). Tints
  the resting face every frame and plays the odd sigh / sleepy eyes.
- `Face`: timed `show`, per-frame `want`, eyelid `wantLid`, winks (blinkLeft/Right).
  Look-at adds small random eye darts (saccades).
- Demo: `&emote=<tag>`.

## Animation model

Every frame `main.ts#frame` builds a `Pose` from layers in order: idle → look-at → reactions →
grab, then `pose.apply` writes normalized bones (untouched bones return to rest), then
`Face.update`, `vrm.update`. Layers only ever *add* offsets; never set bone rotations directly.
Grab swings `rig` (a pivot at the grab point) as a damped pendulum driven by window acceleration
from `onMoved`; native drags never deliver pointerup, so release = no move for 0.7 s or a
button-less pointermove.

Check poses without clicking: with `pnpm dev` running, open
`http://127.0.0.1:1420/?demo=<wave|pat|poke|angry|grab|carry>&freeze=<s>[&trace]` (steps the
animation deterministically at 60 fps, then freezes). Headless Chromium throttles rAF, which is
why the demo steps frames itself; drive it via the DevTools protocol, not `--screenshot`.

## Commands

- `pnpm dev`: run the app (starts Vite on 127.0.0.1:1420, then the Tauri shell).
- `pnpm dev:nvidia`: same, forcing the NVIDIA dGPU (overrides the settings GPU choice).
- `pnpm dev:web`: renderer only, in a browser (cursor from mousemove, no window tricks).
- `pnpm typecheck`; `cargo build` in `apps/shell` (set `CARGO_BUILD_JOBS=6` or lower if RAM is tight).
- `pnpm build`: release bundles (AppImage, .deb, NSIS, MSI).
- Never `pkill -f <pattern>` from a shell whose own command line contains the pattern: it kills
  itself. Use `pkill -x eyecandy` and `fuser -k 1420/tcp`.

## Rules

- **No non-CC0 asset is ever committed.** `assets/models/*` and `assets/animations/*` are
  gitignored; un-ignore a single file only after confirming its licence is CC0 or self-made.
  Read VRM meta licence fields before using any model.
- The avatar only reacts to events; the agent decides; the shell executes.
- Memory, behaviour and reasoning (M2+) sit behind `MemoryStore`, `BehaviourEngine` and
  `Reasoner` in `packages/agent`. Everything else talks only to those interfaces.
- Tools are tiered auto / ask / never; permissions live outside the model's reach.

## Linux notes (learned the hard way)

- The MVP runs under XWayland. Hyprland exports `GDK_BACKEND=wayland,...`, so
  `platform::prepare_env` forces `x11` whenever `DISPLAY` is set. `EYECANDY_NATIVE_WAYLAND=1` opts out.
- NVIDIA: WebKitGTK's DMA-BUF renderer fails on the NVIDIA render node ("Failed to create
  GBM buffer", blank window). The settings `gpu` field (or `EYECANDY_GPU`, which wins) picks the path:
  - `integrated` (default): `WEBKIT_WEB_RENDER_DEVICE_FILE` = first non-NVIDIA
    `/dev/dri/renderD*`. Hardware WebGL on the iGPU, ~15% of one core idle at 30 fps.
  - `nvidia`: `WEBKIT_DISABLE_DMABUF_RENDERER=1` + PRIME offload vars
    (`__NV_PRIME_RENDER_OFFLOAD`, `__GLX_VENDOR_LIBRARY_NAME`, `__EGL_VENDOR_LIBRARY_FILENAMES`).
    Renders on the dGPU but copies frames through the CPU, ~24% of one core idle.
    Also the fallback on NVIDIA-only machines.
  User-set `WEBKIT_*` variables skip all of this.
- Hyprland tiles XWayland windows and ignores always-on-top: `platform/hyprland.rs` floats,
  sizes, pins (all workspaces) and un-decorates windows via `hyprctl`, selecting by pid + exact
  title (both windows share a pid). GTK re-centres a new X11 window after our first move, so the
  avatar placement is retried until it holds. `pin` is a toggle: read state before dispatching.
  Window props in Hyprland 0.56 are `border_size`, `rounding`, `no_shadow`, `no_blur`.
- Cursor tracking: through XWayland, X11 only sees the cursor while it is over an X11 window
  (it freezes over native Wayland apps). On Hyprland, `cursor.rs` reads `cursorpos` and our
  window's `at` from Hyprland's IPC socket (`$XDG_RUNTIME_DIR/hypr/$SIG/.socket.sock`,
  ~0.02 ms per request). The startup log prints `cursor source: ...`.
- WebKit reports its GPU as "Apple GPU" (masked); the dev overlay asks the shell
  (`gpu_label` command) instead. To verify, `nvidia-smi` lists the WebKitWebProcess, or `/proc/<pid>/fdinfo` for
  `drm-engine-gfx` to see which GPU a WebKitWebProcess really uses.
