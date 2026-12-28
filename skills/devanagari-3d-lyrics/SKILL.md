---
name: devanagari-3d-lyrics
description: Render sharp Hindi, Devanagari, Punjabi, and Hinglish 3D extruded or beveled lyric captions synced to music inside 9:16 and 16:9 safe zones without broken matras or overlapping faces.
---
# Devanagari 3D Lyrics

## Mandatory Text Shaping
- Always render Hindi and Devanagari using HarfBuzz / libraqm shaping (`PIL.features.check('raqm') == True` or libass/Pango equivalent).
- Use conjunct-safe bold fonts such as `NotoSansDevanagari-Bold.ttf` so matras and half-letters never break.

## 3D Caption Styling
- Build multi-layer 3D depth extrusion (8-12 oblique steps), bevel highlight rim, soft dark ambient shadow, and subtle mood-matched outer glow.
- Keep speaker/mood color themes distinct (e.g., rose, teal, gold, silver, duet).
- Add subtle beat-reactive pop/bounce, smooth spring fade-in/out, and light camera parallax.

## Placement & Verification
- Keep all text inside mobile 9:16 or 16:9 safe margins (away from platform UI buttons and never covering character faces).
- Visually inspect sampled frames to confirm zero clipped lines, spelling errors, or broken Devanagari glyphs.
