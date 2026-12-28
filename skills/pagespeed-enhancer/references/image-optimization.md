# Image optimisation
> Written for this pack (MIT), not the original upstream file. Check current official docs (web.dev, MDN) before applying.

1. Resize to the largest size actually displayed (include 2x screens).
2. Export AVIF or WebP with a JPEG or PNG fallback.
3. Use srcset and sizes; set width and height.
4. Lazy-load images below the fold only.

```bash
cwebp -q 80 input.jpg -o output.webp
avifenc --min 20 --max 32 input.jpg output.avif
```
Keep the originals.
