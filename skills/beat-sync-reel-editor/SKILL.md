---
name: beat-sync-reel-editor
description: Analyze uploaded MP3 songs for BPM, energy, and beat drops, auto-trim the strongest 28-30 second hook for Reels/Shorts, and edit tight beat-synced transitions with mastered loudness.
---
# Beat-Sync Reel Editor

## Audio Analysis & Hook Trim
- Extract duration, loudness, RMS energy envelope, and onset/beat peaks from the uploaded MP3.
- Support both full-song output and optional Reels/Shorts smart-trim (strongest 28-30s hook/chorus unless custom timestamps are provided).
- Master audio cleanly (`highpass`, gentle compression, `loudnorm` around `-13` to `-14 LUFS`, `AAC 192-256 kbps`, zero distortion).

## Tempo-Matched Editing
- Slow songs: smooth gliding motion and atmospheric transitions.
- Medium songs: balanced rhythm cuts and subtle beat-reactive micro-zooms.
- Fast songs: punchy beat-synced whip/directional motion-blur cuts and restrained flash-bloom transitions.
- Never rely on slow, repetitive crossfades across every scene.
