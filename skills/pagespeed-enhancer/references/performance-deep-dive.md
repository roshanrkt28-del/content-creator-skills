# Performance root causes
> Written for this pack (MIT), not the original upstream file. Check current official docs (web.dev, MDN) before applying.

Good targets (75th percentile): LCP 2.5 s or less, INP 200 ms or less, CLS 0.1 or less.

| Problem | Check | Fix |
|---|---|---|
| Slow LCP | Server response, render-blocking CSS/JS, late hero image | Cache, inline critical CSS, preload the hero, never lazy-load it |
| High CLS | Images or ads without size, late fonts, injected banners | Set width and height, reserve space, font-display |
| High TBT/INP | Long JavaScript tasks, heavy third-party scripts | Split code, defer, remove unused scripts, break up long tasks |

Measure before and after. Lab scores (Lighthouse) and field data can differ.
