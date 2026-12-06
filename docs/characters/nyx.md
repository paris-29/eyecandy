# Nyx: design sheet

Nyx is Eyecandy's default companion: an original character, built in VRoid Studio and
released by us as CC0 so she can ship inside the repo.

## Who she is

| | |
|---|---|
| Name | Nyx |
| Concept | Night librarian: calm, soft-spoken, reads over your shoulder |
| Age look | Young adult |
| Height | 158 cm (VRoid "Height" slider around 0.45) |
| Personality | Quiet, observant, dry warmth. Speaks rarely and briefly; notices when you have been working too long |
| Signature details | Low side braid, round glasses, oversized cardigan with sleeves past the wrists |

## Palette

| Part | Colour | Hex |
|---|---|---|
| Hair base | Silver lavender | `#C9BEDD` |
| Hair shadow | Dusky violet | `#8F82AE` |
| Hair tips (gradient, optional) | Pale lilac | `#E6DEF2` |
| Eyes (iris) | Grey-green | `#7FA08F` |
| Eye highlight | Warm white | `#FFF8EC` |
| Skin | Light neutral | `#F6E3D8` |
| Cardigan | Ink navy | `#2B3150` |
| Cardigan trim / buttons | Antique brass | `#B8945A` |
| Blouse | Ivory | `#F3EEE2` |
| Skirt | Charcoal | `#3A3A42` |
| Tights | Deep plum | `#3B2A3F` |
| Shoes | Dark brown loafers | `#4A3428` |
| Glasses frame | Thin gold | `#C2A15E` |

These colours deliberately stay soft and desaturated so she reads well on both dark and
light desktops.

## Building her in VRoid Studio

Work top to bottom; every step names the VRoid tab.

### Face (Face tab)

1. Start from a soft, rounded preset face (not a sharp one).
2. **Eyes:** slightly drooping outer corners ("tare-me"), medium size. Lower the eyelid
   slider a little so she looks calm, not sleepy.
3. **Iris:** colour `#7FA08F`, highlight `#FFF8EC`, a small second highlight low on the iris.
4. **Eyebrows:** thin, gently arched, set a little high (thoughtful look).
5. **Mouth:** small. Default expression neutral, corners very slightly up.
6. **Blush:** faint, `#F2B8B8` at about 30% opacity.

### Hair (Hairstyle tab)

1. Front: soft side-swept bangs parted on her right, falling past the eyebrows on one side.
2. Sides: two thin strands framing the face down to the chin.
3. Back: long hair gathered into a **single low braid over her left shoulder**, ending at
   the waist. Use a braid hair group (or a hair group with "twist" on) and tie it off with a
   small navy ribbon (`#2B3150`).
4. Colours: base `#C9BEDD`, shadow `#8F82AE`, optional tip gradient `#E6DEF2`.
5. Turn on hair physics (spring bones) for the braid and the side strands; keep stiffness
   medium so the braid swings when she is carried but settles quickly.

### Body (Body tab)

1. Slim, average proportions. Height around 0.45.
2. Shoulders slightly narrow; hands slightly small (she tucks them into her sleeves).

### Outfit (Outfit tab)

1. **Blouse:** plain collared blouse, ivory `#F3EEE2`, collar visible above the cardigan.
2. **Cardigan:** an oversized long-sleeve knit top. Lengthen the sleeves so they cover half
   of the hands. Colour `#2B3150`, brass buttons `#B8945A`. If there is no cardigan
   preset, use a long-sleeve jacket and paint a 2-pixel rib-knit pattern on the texture.
3. **Skirt:** knee-length pleated skirt, charcoal `#3A3A42`.
4. **Legs:** opaque tights `#3B2A3F`, dark brown loafers `#4A3428`.
5. **Glasses:** thin round gold frames `#C2A15E` from Accessories. If your VRoid version has
   no glasses, draw thin round frames onto the face texture instead.

### Expressions (Look tab, then Expression editing on export)

Keep every preset expression enabled. Eyecandy uses `happy`, `relaxed`, `angry`, `sad`,
`surprised`, `blink`, and the mouth shapes `aa` and `oh`. Make sure that `happy`
closes the eyes into arcs (her pat reaction relies on it), and that `surprised` widens
the eyes and opens the mouth slightly.

## Export

File → Export as VRM, then:

| Setting | Value |
|---|---|
| Format | **VRM 1.0** |
| Title / name | Nyx |
| Version | 1.0 |
| Author | your name or handle |
| Avatar permission | Everyone |
| Commercial use | Allowed (corporation) |
| Violent / sexual / political use | Disallowed |
| Redistribution | Allowed |
| Modification | Allowed, including redistribution |
| Licence | **CC0** |
| Polygon reduction | Target about 40,000 triangles; hair reduction "medium" |
| Texture atlas | 2048 × 2048 |
| Bones per mesh / materials | Defaults; reduce material count to 8 or fewer |

Save the file as `assets/models/Nyx.vrm`. The renderer loads it first, and `.gitignore`
lets this one file into the repo because it is our own CC0 work.

## Checklist before committing Nyx.vrm

- [ ] Opens in Eyecandy (`pnpm dev`) and fills the window head to toe.
- [ ] Settings → Avatar shows Licence CC0 (VRM 1.0) and "Everyone".
- [ ] Pat: `happy` closes her eyes. Poke: `surprised` reads clearly.
- [ ] Carry her: the braid swings and settles within about a second.
- [ ] File size under 25 MB.
