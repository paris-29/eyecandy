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
apps/renderer/src/voice/          player.ts (speech playback, lip-sync mouth)
packages/agent/src/voice/         offline voice: models, listener (mic/VAD/ASR/wake), speaker (TTS), Voice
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
- Panel readability (end of `avatar.css`): solid background, 13.5 px sans-serif for prose
  (monospace for code, tools, paths), your messages as right-aligned bubbles, hers as plain
  left-aligned text, quiet tool rows, a boxed input; coding-mode tilt is only 3 degrees.
- `ui/bubble.ts` (speech bubble above the head).
- Holo cards (`avatar/holoCards.ts`): each tool call is classified (run/test/install/download/
  copy/git/search/read/edit/desktop, from the tool name + raw command the agent sends as
  `detail`) and gets 3D cards in `popper` space around her chest that she handles via IK:
  tap (run), reach-up-and-pull (download/install), carry a chip between two cards (copy),
  push two cards together (git), swipe a fan (search), scroll (read). Busy hands are passed
  to typing. Demo: `&tool=run|download|copy|git|search|read`.
- Dragging her at the desk moves the window only (she stays seated); she bobs with the chair
  (`popper.position.y`). "Boss mode" idle: feet up on the keyboard.
- The panel's room (460 / 380 px) is NOT multiplied by `settings.scale` (the HTML panel is
  drawn at its normal size); everything 3D is. `windows.rs panel_width` and `main.ts
  panelPx` (view shift) must agree, or she and the chair slide off the window's edge.
- Chat window (`settings.chatWindow`, default on): chat mode opens `chat.html` (`src/chat/`,
  the same holo panel styled as a rectangular terminal: title bar,
  `name@eyecandy:folder`, `❯` prompts, monospace; `chat.css`) standing on the ground to her left
  (`open_chat`, Hyprland `setup_chat`: floating, pinned), she jumps onto its top right
  (80% along) (`hopOntoWindow(true)`; perch targets include the chat window, other own
  windows are never seats) and the chat is raised in front (`raise_chat`; both pinned, so
  z-order works): her legs dangle behind it and all of it stays clickable. It follows her
  agent events itself; `chat-hook` events (sent, typing, talk, hush, resume) go to main.
  Closing it ends chat mode; she falls when it goes (`perch-lost`).
- Chat mode with the panel instead (`chatWindow` off): +380 px window: the same agent and panel (`compact`),
  no desk; she stands turned toward it. Coding and chat mode replace each other. The panel
  can be hidden ("–" / "Hide chat", `settings.chatCollapsed`): the window narrows (chat: by
  380 px; coding: to +140 px x scale, room for the keyboard), keeping its right edge (where she is)
  still, and a small dock (chat + mic buttons) floats beside her chest (`holo.anchorDock`).
- Demo: `?demo=idle&coding&agent=thinking|working|waiting` (W=860).
- Status: Claude Code sends `system/init` only once the first message arrives (streaming
  input), so `start()` reports `idle` when `q.initializationResult()` resolves (and an error if
  it rejects); init during a turn reports `thinking`. `codingLife` treats `starting` as quiet
  (looking at the display), never typing. The sidecar remembers the last status and open
  permission cards; a window that opens later sends `status-query` to get them (the chat
  window does; holo dedupes cards by `data-perm`). Switching chat -> coding closes the chat
  window; `perch-lost` is ignored in coding mode.
- Ground shadow (`groundShadow` in main.ts, under `popper`; demo `&bg=#fff` to see it on a light page): soft ellipse at the feet; wider
  under the chair/couch; fades while held/jumping; hidden when perched or hiding.
- Continue (`packages/agent/src/sessions.ts`): sessions live in Claude Code's store; Eyecandy's
  are tagged `eyecandy` (`tagSession` after the first turn, and on resume). `sessions` lists
  Eyecandy's (12) then other recent Claude Code sessions (6); `history` turns a transcript into
  panel lines (user / assistant / tool; `[voice]` marked). Opening coding/chat mode loads the
  current session's history (dimmed, then a "continued" line) or, with none, a "Pick up where
  you left off" card; the panel's clock button opens the picker. Picking one sets
  `agentSession` + `agentCwd` (its project folder); a different `resume` restarts the query.
  Dial: "Continue" (normal ring, when a session is saved) opens coding mode. Demo `&continue[=picker]`.
- Her own body (`packages/agent/src/avatar.ts`, MCP `avatar`, auto-allowed): `state`, `emote`,
  `action` (wave, nod, hearts, sparkle, fidgets, antics, sit/stand/lounge, hide/come_out,
  walk_left/right, standing poses), `mode` (normal/chat/coding, panel show/hide). Requests go
  to the UI as `avatar-request` and `main.ts#answerAvatar` answers (`avatar-result`).
- Memory (`packages/agent/src/memory.ts`, MCP `memory`, auto-allowed): `MemoryStore` keeps
  facts about the user in `<config>/memory.json`; `remember` / `forget` / `recall`; the facts are
  put into the system prompt when a session starts.
- Context: every message to Claude starts with `<eyecandy-context>time; mode; music; away
  for</eyecandy-context>` (`withContext`; the UI sends `context` when mode/music change). The
  prompt says to use it and never quote it; `sessions.ts` strips it from history.
- Identity prompt (`harnessPrompt`): she is the character first (honest that her mind is
  Claude via Claude Code if asked), memory section, body section (use it like a person, now
  and then), context, then replies / voice / planner / desktop.
- TODO: bundle the sidecar for release builds (dev and local release builds start it from the
  repo: `agent.rs agent_dir()` is the compile-time repo path).

## Mood poses (`avatar/moodPoses.ts`)

12 held whole-body poses on ArmIK + layered body/face offsets: peace, cheer, shy (bashful),
behindHead, hipsBoth, pout (arms crossed), thinker, rubEyes, hug, cheeks (a gasp, hands at
the mouth), scratch, lean (slouch). `POSE_FOR_EMOTION` maps the 15 emotion tags to them:
`emote()` in main.ts strikes the matching pose when intensity >= 0.6 (reply tags, Feelings
ring). `maybeFromMood` picks one from mood.ts when she is left alone (annoyed -> pout, sleepy
-> rubEyes, bored -> lean, low -> hug, sunny -> peace/behindHead), at most every ~60-120 s.
`strikePose()` refuses in coding mode, held, hiding, walking, during antics; shy/lean/hipsBoth/
cheer are standing only (`MoodPoses.fits`). The agent: `avatar.action strike_*`. Settings
Character page buttons emit `avatar-pose` (mirrored on the desktop); radial Pose › "Strike a
pose" (`POSE_RING` + `MORE_POSES`). `settings.moodPoses`.
Hands go through IK goals (frames head/chest/hips); finger shapes via `HANDS` (curl per
finger, 1 = resting). Demo: `?demo=idle&pose=<kind>&freeze=2`; shoot one at a time (parallel
headless Chromiums come out blank).

## Stage and gallery (other windows)

- `src/stage/stage.ts`: `Stage` = a live three.js preview on any canvas (idle, face, IK,
  emotions, mood poses; ~40 fps, paused off screen); `portrait(model, pose)` renders a still
  (head to mid-thigh) on one shared offscreen renderer, queued one model at a time, cached in
  localStorage (`eyecandy-portrait:v1:...`; bump `PORTRAIT_VERSION` when framing changes;
  `clearPortraits()`).
- Settings › Character (`settings/gallery.ts`) opens with: the active character on a stage +
  "Strike a pose" chips (+ "Also on the desktop"), "Your characters" cards (portrait, name,
  tagline, model; click = switch; "+ New character"), "Models (VRM)" (every bundled/imported
  model: portrait, size, users, title/author/licence; stand-in note when a file is missing).
  The old form sections follow. Home shows her portrait instead of a colour square.

## Routines (scheduled jobs, like cron)

- Data: `planner.json` `jobs[]` (`shared/planner.ts` `Job`, `JobSchedule` daily{time,days}
  | every{minutes>=5} | once{at}); `nextRun`, `describeSchedule`, `parseSchedule` ("daily
  09:00", "weekdays 18:30", "mon,wed,fri 07:15", "every 30m|2h", "once <ISO>", or cron
  "M H * * DOW", "*/20 * * * *", "0 */3 * * *").
- The avatar window checks every 5 s (`runRoutine`): sets lastRun/nextRun (once -> disabled; a
  run missed while asleep runs once), sends `{type:'job', id, name, prompt, config}`; the shell
  adds secrets to `job` like `config`. The sidecar (`runJob`) runs a separate one-shot
  `query()` (maxTurns 40, max 3 at once) with `jobCanUseTool`: anything that would ask is
  refused (no one to approve), desktop input and `avatar.mode` never. Reports `job-started` /
  `job-result` (+ emote from its tag); `routineDone` shows bubble + notification + chime,
  speaks it if `job.speak` and voice on, notes it on the panel, saves lastOk/lastResult.
- Planner window tab "Routines" (`open_planner("routines")`): templates, form (at a time + day
  chips / every N / once), list (pause, Run now = `routine-run` event, delete, last result).
- Agent tools (planner MCP): `list_jobs`, `add_job {name, prompt, schedule, speak}`,
  `remove_job`, `run_job`.

## Chat interface: commands, mentions, themes, windows

- `ui/commandBar.ts`: "/" (first word) and "@" (after a space) suggestions above the input
  (arrows, Tab/Enter, Esc). `SLASH_COMMANDS`: help, new/clear, resume, stop, status/cost,
  compact (passed to Claude Code), model, cd, theme, talk, mute/unmute, routines, max, popout.
  Unknown "/x" goes to Claude Code as typed (its own commands and skills). Holo handles the
  panel-only ones; `hooks.command(name, arg)` the rest (`shared/chatCommands.ts` for model /
  cd / theme / routines). "@" asks the sidecar `{type:'files', query, cwd}` ->
  `packages/agent/src/files.ts` (git ls-files or a bounded walk, ranked, cached 15 s).
- Session line under the header: model · turns · cost · session id (from `session`/`result`).
- Chat window: maximise/restore (`chat_maximize` -> `hyprland::maximize`, work area minus a
  margin; restores the saved rect). Coding mode "pop out" (`.holo-pop`, `/popout`) opens the
  chat window beside her desk and collapses the panel; closing it (`chat-hook closed`) or
  showing the panel brings it back; leaving coding mode closes it.
- Themes (`settings.theme`, `shared/theme.ts`, `data-theme` on <html>): holo (default),
  terminal (Claude Code look), sakura, paper (light), midnight. Panel + chat window colours in
  `ui/avatar.css` / `chat/chat.css`, Settings + Planner in `settings/settings.css`. Picker in
  Settings › Display; `/theme`. Dev: `?theme=<id>` wins; `&type=/` fills the panel input.

## Profiles, brains and setup

- A profile (`Profile` in settings.rs / shared/settings.ts) = name + character + brain
  (`provider`: claude | anthropic | custom, `baseUrl`, `model`) + `systemPrompt`; the project
  folder is shared. Switching copies them into the live settings (`profilePatch`, fresh
  session); editing the active one updates both. Dial: Character › Profiles. Settings:
  Profiles + This profile sections.
- API keys: `secrets.rs` keeps them in `<config>/secrets.json` (0600); windows can set or ask
  `has_api_key`, never read; `agent_send` adds the active profile's key to `config` messages.
- Sidecar `providerEnv`: claude = unchanged; anthropic = `ANTHROPIC_API_KEY`; custom =
  `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` (any token for local servers) and the model
  as every default model. The profile's instructions go into the prompt ("How the user wants
  you to be").
- Setup window (`setup.html`, `src/setup/`): first run (until `setupDone`) and tray "New
  profile…" / Settings "New profile…" (`open_setup(mode)`): name, character, brain (local:
  Ollama / LM Studio presets, "Find models" via /api/tags or /v1/models), instructions,
  options (start at login, voice, desktop control, music), summary. `?step=N&brain=custom`
  opens a page directly.
- Start at login: `tauri-plugin-autostart`, applied when `settings.autostart` changes.

## Settings app (`settings.html`, `src/settings/`)

A sidebar app (900x700): Home, Profiles & brain, Character, Voice, Connectors, Memory, Access,
Behaviour, Display, About. `layoutApp` sorts the existing sections onto pages by their h2
(`SECTION_PAGE`); new pages live in `pages.ts` (shared helpers via `Ctx`). `#page` in the URL
opens a page.
- Connectors: built-in tool sets (`settings.tools`: web, desktop, planner, memory, avatar) and
  MCP servers (`settings.mcpServers`: stdio command+args, or http/sse URL; enabled; policy).
  Their env vars / headers are secrets (`mcp:<id>` in secrets.json, `set_secret`,
  `secret_names` shows only names); `agent_send` merges them into `config.mcpServers`. The
  sidecar names them `c_<id>` (`mcpServers()`); `tools.web` off = `disallowedTools`.
- Access (`settings.access`: commands, edits, web, screen, desktop = ask | allow | never; per
  connector `policy`): `policyFor` in the sidecar; a rule beats the auto-allow list.
- Memory: `memory.rs` `get_memory` / `save_memory` edit the same memory.json the sidecar's
  `MemoryStore` reads fresh on every use.
- Gateway: provider "custom" is labelled Gateway / local; extra headers are the secret
  `headers:<profile>` -> `ANTHROPIC_CUSTOM_HEADERS`.
- Wake words: `settings.wakeNames` are added to her name in `voice-config`.

## Settings app, connectors, access, memory

- Settings window = an app (`src/settings/`, 900x700): sidebar pages Home, Profiles & brain,
  Character, Voice, Connectors, Memory, Access, Behaviour, Display, About. `layoutApp` sorts the
  existing sections into pages by heading (`SECTION_PAGE`); new pages are in `pages.ts`
  (`homePage`, `connectorsPage`, `memoryPage`, `accessPage`, `aboutPage`, sharing helpers via
  `Ctx`). `#<page>` in the URL opens a page (screenshots: `settings.html#connectors`).
- Connectors: `settings.mcpServers` (`McpServer`: stdio command+args, or http/sse url; enabled;
  policy). Secret env vars / headers: `secrets.json` key `mcp:<id>` = {"env","headers"}
  (`set_secret`, `secret_names` shows only names); `agent_send` merges them into the config.
  The sidecar mounts them as `c_<id>` servers beside her built-ins; `settings.tools` switches
  built-ins (web off = `disallowedTools`). Presets: Files, Playwright browser, GitHub.
- Access (`settings.access`: commands, edits, web, screen, desktop = ask | allow | never; plus
  each connector's policy): `policyFor` in the sidecar; a rule wins over the built-in
  auto-allow list; `desktopControl` off still blocks desktop input.
- Gateway: provider "custom" = any Anthropic-compatible endpoint; headers in secrets
  `headers:<profile>` -> `ANTHROPIC_CUSTOM_HEADERS`.
- Memory page: `memory.rs` (`get_memory` / `save_memory`) edits the same memory.json the
  sidecar's `MemoryStore` reads fresh each time.
- Extra wake names: `settings.wakeNames` (added to `VoiceConfig.names`).
- Settings with no saved profile (fresh install) use a default profile from the live fields.

## Voice

Offline, CPU only, in the agent sidecar (`packages/agent/src/voice/`), via `sherpa-onnx-node`
**pinned to 1.13.8** (2.x dropped espeak-ng, so words missing from a lexicon were skipped).
Models download on first use into `<data>/dev.eyecandy.app/voice` (~460 MB; `models.ts`):
Silero VAD, Moonshine base (speech recognition), Kokoro v1.0 fp32 (voice; espeak-ng for
pronunciation, `lang: 'en-us'`). Kokoro fp32 is faster than its int8 build on this CPU
(~0.6x real time). Loaded: ~750 MB RSS; freed when voice is turned off.
- `listener.ts`: `pw-record --raw` (16 kHz mono s16; without `--raw` stdout is an AU file,
  big-endian = loud static; a `.snd`/`RIFF` header is still detected and skipped) -> DC filter -> VAD (0.6 s silence ends a phrase) ->
  Moonshine (fails above ~9 s, so `transcribe` cuts longer speech at pauses into <= 8 s). `matchWake`: "Hey <name>" with sound-alike matching ("Nix", "Knicks"; a looser
  match like "next" only right after a greeting). `isEcho` (speech heard while she plays
  that is mostly her own recent words = speaker echo), `isStop` ("wait, never mind, stop").
- `speaker.ts`: `SentenceStream` turns streamed reply text into speakable sentences
  (skips code, strips Markdown and emotion tags, first piece may break at a comma, ~420
  chars a turn then "The rest is on the panel."); `Speaker` trims silence and adds a
  pause after each sentence (longer after ? and !).
- `index.ts` (`Voice`): states off/downloading/loading/idle/wake/listening/hearing/
  transcribing/replying/speaking/error; `voice-state` carries `mic` (the UI shows a red dot
  whenever the mic is open). Conversation (`settings.voiceConversation`): after she answers
  she listens 8 s for your reply (no wake word); talking over her stops her (`speech-stop`)
  and the assistant's answer (`interrupt`), and your words become the next request.
  Spoken requests reach Claude as `[voice] <text>`; the harness prompt asks for short,
  spoken-style answers starting with a quick first sentence. `say` speaks text directly
  (reminders, settings preview). Typed replies are spoken only with `speakReplies`.
- Renderer: `voice/player.ts` schedules sentences back to back (WebAudio) and gives the
  mouth (open from loudness; aa/ee/ih/ou/oh from spectrum bands) + an "ack" blip; captions
  in the bubble when the panel is hidden; listening = hand cupped to her ear, nods while
  you talk. Talk: radial "Talk", T key, mic buttons; Esc hushes her.
- Each character has `voice: {id, speed}` (Kokoro speaker id; English voices listed in
  `shared/voices.ts`): Nyx = Emma (UK, 21), Momo = Bella (US, 2).
- Demo: `&voice=listening|hearing|speaking|wake` shows the state; `&chat&collapsed` the dock.
- One mic button (input row `.holo-mic` + dock `.dock-mic`): red while the mic is open
  (`voice-state.mic`); tap while open = switch off (`settings.micMuted`, `VoiceConfig.muted`:
  no wake word, no conversation listening; muting stops a pending listen); tap while closed =
  unmute + Talk. An explicit Talk works even when muted (one request, no follow-up).
- `eyecandy --talk` / `--hush` (single-instance relay -> `avatar-talk` / `avatar-hush`): push-
  to-talk from any hotkey or a headset button bound in Hyprland.
- TODO: Windows mic capture (pw-record is Linux only).

## Planner (to-dos, reminders, alarms, timers)

`planner.rs` stores `<config>/planner.json` and emits `planner-changed`; `notify` runs
notify-send. Planner window = `planner.html` (`src/planner/`), opened with `open_planner(tab)`.
The avatar window fires due reminders (bubble, wave, chime via WebAudio, notification) and
answers the agent's planner tools (`packages/agent/src/planner.ts`: list, add_todo,
complete_todo, add_reminder) through `planner-request` / `planner-result` messages.

## Edge hiding

Dropped with less than 65% of her window on the work area (monitor minus bars) at a side,
more than 30% below the bottom edge, or both (a bottom corner), she tucks in and peeks
(`tuckIfOffEdge` -> `tuckAt`); "Hide at the edge" (More menu) or the H key does it on
purpose (nearest side; the corner if she stands low). Tuck positions come from her body,
not the window: at a side the screen edge runs just past her middle (head + near shoulder
show); from the bottom only down to under the upper chest shows, forearms on the edge like a
windowsill; in a corner both, turned up and in. The cursor near the part that shows (after it
first moved away), a click on her, H again or "Come out" slides her back fully onto the screen
(diagonally from a corner) and she waves. `avatar_geometry` uses the monitor under the
window's centre (not the focused one) and its work area. Demo: `&peek=left|right|bottom|corner-left|corner-right`.

## Music (headphones)

`media.rs` polls MPRIS players with `playerctl -a metadata` every 1.5 s and emits `media`
{playing, player, artist, title} on change (Linux only; no playerctl = no detection).
`avatar/headphones.ts`: headphones built from the head mesh (ear height, width incl. hair,
crown on the middle line), trim in the character colour, following the head bone. Music on
(`settings.music`; pauses under 15 s keep them on): she puts them on with both hands (head
frame IK, both hands busy), then grooves on a fixed 112 BPM beat (nods, sway, eyes closed now
and then) and sings short phrases (mouth on the beat, notes via `effects.notes`); a new song
shows "♪ title" in the bubble. Off: she takes them off. Demo: `&music`.

## Antics

`avatar/antics.ts`: blowKiss (hand to lips, wink, hearts), hum (eyes closed, sway, notes),
peekaboo (hands over eyes, "Peekaboo!"), dance (standing only), sneeze ("Achoo!"). On her own
every ~50-110 s (energy scales it) when nothing else is going on; the agent can play them
(`avatar.action`). Starts on the next frame's clock. Demo: `&antic=<kind>&freeze=<s>`.

## Her own life (main.ts `life()`)

- Window hops (`settings.hops` + `perchOnWindows`): every ~2.5-6 min when idle, standing, in
  normal mode, she picks a nearby window top edge (`perch_targets`: visible, not fullscreen,
  active workspace), crouches, flies there on an arc (`arcWindow`) and sits (`perch` "near",
  which follows the window). Dial More › "Hop onto a window", or J. A window that closes,
  goes fullscreen/maximised or leaves the workspace = `perch-lost`: she falls to the bottom of
  the work area (`fallToBottom`) and lands.
- Wandering (`settings.wanders`): every ~25-50 min when you are at the computer but not
  playing with her, she waves "brb", walks off the nearer side (`stroll.walkTo`, off-screen),
  stays away 1-4 min, walks back in ("I'm back!", hearts). A reply or permission request
  brings her back at once.
- Care (`settings.care`, `care` + `life()` in main.ts; spoken too when voice is on): break +
  stretch after ~55 min of activity, water every ~90 min, eye rest every ~40 min, lunch
  (12:30-14:30) and dinner (19:30-21:30) once a day, after 00:30 "go to sleep" then gentler
  repeats every 45 min (rub-eyes pose), a heads-up 5 min before reminders/alarms. Welcome back
  after 8+ min away: the first one in the morning lists today's reminders; after 2 h+ "missed
  you" + hearts. `careAfterTurn`: 2 failed turns within 15 min -> comfort + hug pose; 3 long
  successful ones within 30 min -> cheer pose.
- Voice care (sidecar): a permission card with voice on is also asked out loud
  (`askByVoice` -> `Voice.ask`): "yes/okay/go ahead" = once, "always/this session" = session,
  "no/stop/wait" = deny; the windows mark the card (`permission-answered`); a click cancels
  the question. A spoken request with no reply text for 7 s gets a filler ("Hmm, one sec…").
- Work feelings: a turn that fails -> sad; a long one (45 s+) that succeeds -> excited +
  sparkle (+ wave outside coding mode).
- Talking first (`settings.talksFirst`): every ~45-90 min when you are present, quiet for 15+
  min and the assistant is idle, the UI sends `self`; the sidecar asks her (no tools) for one
  short line worth saying, or exactly [neutral]. Self turns are not streamed; the reply shows
  (and is spoken) only if there is one.
- Character creator (`src/setup/creator.ts`): drop/choose a .vrm (imported with
  `import_model`; the setup window disables Tauri's drop handler), name, about, personality
  presets (fill persona, voice, colour, energy), voice + "Hear it", colour. In the setup
  wizard ("+ New character") and Settings › Character › "New…" (`open_setup("character")`).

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
- Local install (Arch, per user): `CARGO_BUILD_JOBS=6 pnpm --filter @eyecandy/shell tauri build
  --no-bundle`, then `install -m 755 apps/shell/target/release/eyecandy ~/.local/bin/` (a
  launcher entry is in `~/.local/share/applications/eyecandy.desktop`). The binary embeds the
  UI but starts the agent from this repo. Single instance (`tauri-plugin-single-instance`):
  starting it again opens Settings. Release builds ship no sample VRMs; with none, the loader
  borrows the user's first imported model as a stand-in.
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
- The avatar window must stay `resizable: true` (tauri.conf.json): with `false`, GTK pins
  min = max size hints to the first size, and later resizes (scale, coding mode) are refused.
  `windows::set_fixed_size` sets min = max to each size the app picks instead.
- Radial flicks are measured from the right-press point, not the ring centre (the ring is
  pushed inward near window edges; a plain right click must never pick an item).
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
