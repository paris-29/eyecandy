# Eyecandy launch video: plan

Built the way the ZEXVRO films were (`~/Documents/ZEXVRO/presentation/zexvro-promo`):
Remotion 4 + `@remotion/three` + `@pixiv/three-vrm` for the 3D character shots, a beat sheet
JSON that drives cuts and sound effects, real screen captures for the product, Kokoro
voiceover (Eyecandy already ships Kokoro: Momo = Bella, Nyx = Emma), and a Python mix
script. Reuse that repo's `kit.tsx`, `scripts/capture`, `make_*_vo_kokoro.py`,
`make_audio.py` and `master.sh` as the starting point, in a new
`~/Documents/project-ec/promo/` (Remotion project; keep it out of the app's workspace).

## The one idea

**"Your desktop has someone living on it now."** Not "an AI assistant with an avatar": a
character first, who also happens to be Claude Code. Every shot shows her *doing*
something on a real desktop, and the joke lands because she reacts like a person.

Formats: 1920×1080 master (~60 s, X / YouTube / Product Hunt), 1080×1920 cut (~30 s,
Reels / Shorts), 6 s loop (GitHub README hero GIF). 30 fps, 120 BPM (a beat = 15 frames),
same as `era.json`.

## Beat sheet (master, 60 s = 1800 frames)

| Frames | Scene | Picture | Sound |
|---|---|---|---|
| 0–120 | **Cold open** | Empty Hyprland desktop, a terminal. Cursor blinks. A sparkle: she pops in on the taskbar edge, looks at the camera, waves. | Room tone, then a pop + chime on the sparkle (`pops`). |
| 120–240 | **Title drop** | "eyecandy" in her colour, letters bounce in on the beat; she does the peace-sign pose beside it. | Drop (`impacts` at 120). |
| 240–480 | **She's alive** | Montage on the beat, 1 shot every 30 frames: she looks at your cursor, you pat her head (hearts), poke (pout + arms crossed), carry her (pendulum swing), she hops onto a window, strolls, peeks from the screen edge, puts on headphones when music plays. | Whooshes per cut; a song snippet under the headphones shot. |
| 480–720 | **"Hey Momo"** | Voice: you say "Hey Momo, remind me to stretch at 5." The hand-to-ear listening pose, the bubble, the Planner pops a reminder. VO line from her. | Real Kokoro voice (Bella), captions burned in. |
| 720–1080 | **Coding mode** | She pops into the hover chair, the holo display opens; you type "fix the failing test"; she types, holo cards fly (run → read → edit → test), a permission card ("Allow once"), green "done in 42 s", she spins in the chair and sparkles. | Keyboard clacks synced to her typing level; a riser into the "done" (`riser`). |
| 1080–1260 | **She cares** | Quick cuts: 2 AM, "go to sleep" bubble and rubbing her eyes; a routine fires at 9:00 "Morning brief ✓"; the mic switch (privacy) with the red dot going off. | Softer bed, the chime. |
| 1260–1440 | **Make her yours** | Settings › Character: the live stage, buttons striking poses (stutter edit on 6 poses, `stutter` markers), the character cards, "+ New character" with a VRM dropped in. | Stutter SFX on each pose. |
| 1440–1650 | **The point** | Three lines on her colour: "Runs on Claude Code." · "Offline voice." · "Your VRM, your rules." She stands beside them, nodding on each. | Slams on each line. |
| 1650–1800 | **End card** | Logo, `github.com/paris-29/eyecandy` (if public), "Linux · Windows soon". She blows a kiss and hides at the edge, peeking. | Outro sting; the peekaboo giggle. |

Vertical cut (30 s): 0–120, 480–720 (voice), 720–1080 (coding, sped up 1.5×), 1260–1440
(poses), end card. Loop GIF: the pose stutter, 6 s.

## Shots and how to get them

- **Product shots (real)**: record the real app with `wf-recorder -g "$(slurp)" -f shot.mp4`
  at 1920×1080 on a clean wallpaper workspace, `hyprctl keyword decoration:rounding 0` off.
  One shot per row above; keep each 3–6 s, more than needed. Name them `public/clips/eyecandy/<scene>-<n>.mp4`.
- **Deterministic character shots**: the renderer's demo mode already steps frames
  (`?demo=idle&pose=peace&freeze=…`, `&coding&agent=working`, `&tool=run`, `&music`,
  `&peek=right&lean`). For clean renders on a transparent background, port the `Stage`
  (`apps/renderer/src/stage/stage.ts`) idea into a Remotion `<ThreeCanvas>` component:
  load Nyx/Momo's VRM with three-vrm, drive `MoodPoses` / `Emotions` from `useCurrentFrame()`
  instead of the clock. ZEXVRO's `PoseLab` / `ModelLab` compositions show the pattern.
- **Models**: only Nyx and Momo (original, self-made in VRoid). No third-party VRMs in
  marketing, even CC-BY ones, unless the licence allows advertising use.
- **Voice**: `make_skit_vo_kokoro.py` with voice 2 (Bella, Momo) or 21 (Emma, Nyx);
  lines below. Captions from the script, not ASR.
- **Music**: an original or royalty-free 120 BPM track (ZEXVRO's `fit_song.py` trims to
  the beat grid). Document its licence in `promo/README.md`.

## Script (her lines)

1. (wave) "Oh! Hi. I live here now."
2. (listening) "Stretch at five. Got it."
3. (coding, after done) "Tests pass. You're welcome."
4. (2 AM) "It's two. Bed. Now."
5. (end card, peeking) "...see you on your desktop."

## Work plan

1. Scaffold `promo/` from zexvro-promo (copy `remotion.config.ts`, `kit.tsx`, scripts;
   `npm i`); write `src/launch/launch.json` (the beat sheet above).
2. Record the product shots (half a day; a checklist per row above).
3. `VrmStage` component for Remotion + the pose stutter and title scenes.
4. VO + music + `make_launch_mix.py`, then `npx remotion render Launch out/eyecandy-launch.mp4`;
   vertical: `LaunchVertical` composition with the same scenes.
5. Review pass: captions readable on mobile, her face never cut by text, every claim true
   for the shipped build (Windows "soon", not "now").
