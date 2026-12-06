# Models

Only CC0 VRM files may be committed here (see CLAUDE.md). Everything in this
folder is gitignored by default; un-ignore a file explicitly once its licence is
confirmed as CC0.

Each character loads, in order: its own model, its placeholder, then the shared defaults.

| Character | Own model (commit when built) | Placeholder until then |
|---|---|---|
| Nyx | `Nyx.vrm` (`docs/characters/nyx.md`) | `AvatarSample_D.vrm` |
| Momo | `Momo.vrm` (`docs/characters/momo.md`) | `seed-san.vrm` (dev only, see below) |

The placeholders are VRoid Studio's CC0 sample avatars from
https://opengameart.org/content/vroid-studio-cc0-models (download in a browser; the site
blocks scripts). Save two different samples under the names above.

Shared defaults, in order:

1. `VITE_EYECANDY_MODEL` (path under `assets/`, e.g. `models/MyModel.vrm`)
2. `models/Nyx.vrm`: Eyecandy's own default character (CC0, committed). Build her from
   `docs/characters/nyx.md`.
3. `models/AvatarSample_D.vrm` (VRoid Studio CC0 sample, from
   https://opengameart.org/content/vroid-studio-cc0-models; download it in a browser)
4. `models/dev-sample.vrm` (three-vrm example model, dev only, never shipped)

Dev-only stand-ins, downloaded from the VRM Consortium / pixiv repos (VRM Public Licence 1.0,
redistribution allowed). Gitignored and stripped from builds (`scripts/strip-dev-assets.mjs`):

- `dev-sample.vrm`: https://github.com/pixiv/three-vrm (VRM1_Constraint_Twist_Sample)
- `seed-san.vrm`: https://github.com/vrm-c/vrm-specification/tree/master/samples/Seed-san
