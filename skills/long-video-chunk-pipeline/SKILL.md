---
name: long-video-chunk-pipeline
description: Render and assemble long-form videos (1 to 15+ minutes) safely in modular scene chunks with FFmpeg concat, H.264/AAC export, and ffprobe + contact-sheet QA checks.
---
# Long Video Chunk Pipeline

## Chunked Rendering (No 5-10s Cap)
- Support any target duration (Reels/Shorts 15-60s or long-form 9-15+ minutes) without hard duration caps.
- Render each scene/chapter independently into intermediate `.mp4` clips, then stitch seamlessly with FFmpeg `concat` + `-movflags +faststart` to keep memory stable and sync frame-accurate.

## Clean Export & Quality Gate
- Do not strip ownership or AI-provenance watermarks; use watermark-free exports you are licensed for.
- Target H.264 (`yuv420p`) + AAC stereo (`160-256 kbps`): `1080x1920` (9:16 Reels/Shorts) or `1280x720` / `1920x1080` (16:9 YouTube), no UI buttons or black borders.
- Verify output with `ffprobe` (duration, resolution, FPS, codecs, bitrate) and inspect a multi-frame contact sheet before delivery.
