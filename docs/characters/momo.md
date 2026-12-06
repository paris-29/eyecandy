# Momo: design sheet

Momo is Eyecandy's second built-in companion: an original character, built in VRoid Studio
and released by us as CC0 so she can ship inside the repo. Her behaviour profile is in
`characters/momo/character.json`; her personality in `characters/momo/persona.md`.

## Who she is

| | |
|---|---|
| Name | Momo |
| Concept | Café barista: sunny, chatty, can't keep still |
| Age look | Young adult |
| Height | 152 cm (VRoid "Height" slider around 0.35): noticeably shorter than Nyx |
| Personality | Warm, upbeat, encouraging; celebrates small wins, gentle when things go wrong |
| Signature details | Short chestnut bob with a small side ponytail, star hair clip, café apron, rolled sleeves |

She should read as Nyx's opposite at a glance: warm colours, short hair, bright eyes, a
compact sporty silhouette.

## Palette

| Part | Colour | Hex |
|---|---|---|
| Hair base | Warm chestnut | `#8A4B2A` |
| Hair shadow | Dark cocoa | `#5A2E1A` |
| Hair highlight | Caramel | `#C07A45` |
| Eyes (iris) | Honey brown | `#C98A2E` |
| Eye highlight | White | `#FFFFFF` |
| Skin | Warm light | `#F8DCC8` |
| Shirt | Cream with rust stripes | `#FFF4E2` / `#C8552D` |
| Apron | Espresso | `#3B2A22` |
| Apron strings / logo | Cream | `#FFF4E2` |
| Shorts | Denim blue | `#4D6A8F` |
| Socks | White | `#FAFAFA` |
| Sneakers | Mint with white soles | `#8FD3B6` |
| Hair clip | Sunny yellow star | `#FFC94A` |

## Building her in VRoid Studio

### Face (Face tab)

1. Start from a round, youthful preset face.
2. **Eyes:** large and round, upturned outer corners slightly ("tsuri-me" kept very mild).
   Wide open at rest.
3. **Iris:** `#C98A2E`, white highlight top-left plus a small sparkle highlight.
4. **Eyebrows:** short, slightly thick, raised: she always looks interested.
5. **Mouth:** default expression with a small open smile; a tiny fang on one side is optional.
6. **Blush:** visible, `#F4A5A0` at about 50% opacity.

### Hair (Hairstyle tab)

1. Front: short choppy bangs, slightly uneven, ending above the eyebrows.
2. Sides: chin-length bob, flicked outward at the ends.
3. Back: short bob plus **one small ponytail high on her left side**, tied with a cream band.
4. Accessory: yellow star clip `#FFC94A` on the right side of the bangs.
5. Colours: base `#8A4B2A`, shadow `#5A2E1A`, highlight `#C07A45`.
6. Turn on hair physics for the ponytail and bob ends with low stiffness: they should bounce
   when she does (her bounce fidget and big wave show this off).

### Body (Body tab)

1. Petite, energetic proportions; height around 0.35.
2. Slightly larger hands than default (she gestures a lot).

### Outfit (Outfit tab)

1. **Shirt:** short-sleeve or rolled-sleeve shirt, cream `#FFF4E2` with thin horizontal rust
   stripes `#C8552D` (paint the stripes on the texture, about 6 px apart at 2048 px).
2. **Apron:** waist or bib apron, espresso `#3B2A22`, cream strings tied in a bow at the back,
   a small cream coffee-cup logo on the chest pocket.
3. **Shorts:** denim `#4D6A8F`, mid-thigh, cuffed.
4. **Socks and shoes:** white ankle socks, mint sneakers `#8FD3B6` with white soles.

### Expressions

Keep every preset expression. Eyecandy uses `happy`, `relaxed`, `angry`, `sad`, `surprised`,
`blink`, `aa` and `oh`. Momo's expressiveness is 100%, so make them strong: `happy` is a
wide closed-eye smile, `angry` is a puffed-cheek pout (her "annoyed" reaction comes after
only two pokes).

## Export

Same settings as Nyx (`docs/characters/nyx.md`, Export): VRM 1.0, title "Momo", licence CC0,
avatar permission Everyone, commercial use allowed, redistribution and modification allowed,
about 40,000 triangles, 2048 texture atlas, 8 materials or fewer.

Save the file as `assets/models/Momo.vrm`, then add `!assets/models/Momo.vrm` to `.gitignore`
next to the Nyx line so it can be committed.

## Checklist before committing Momo.vrm

- [ ] Loads when Momo is selected, and the settings stand-in notice disappears.
- [ ] Clearly shorter than Nyx and readable at 50% window size.
- [ ] Happy and angry expressions are strong; the ponytail bounces during her bounce fidget.
- [ ] File size under 25 MB.
