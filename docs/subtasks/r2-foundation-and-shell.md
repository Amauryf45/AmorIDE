---
id: r2
title: Foundation and shell
status: in-review
---

# R2 Foundation and shell

**Milestone:** M1, redesign. **Size:** M.

## Goal

Bring in Tailwind v4, the design's colours, sizes and corners as tokens for light and dark, the Geist fonts bundled with the app, and Radix. Build the new frame: top bar, centre, thread dock on the right.

## Done when

- Tokens in one place; dark follows macOS.
- Fonts load from the app, never from the network.
- The frame of the mockup is in place; the old screens sit inside it until R3 to R7 replace them.

## Where it stands

Done on 2026-12-14.

- Tailwind v4 through its Vite plugin; tokens in `assets/app.css` for light and dark (dark follows macOS), named for Tailwind (`bg-card`, `text-quiet`...). `main.css` (1,900 lines) is gone.
- Geist and Geist Mono bundled with the app (`@fontsource-variable`); Atkinson Hyperlegible and Commit Mono removed. Nothing loads from the network.
- Radix primitives (`radix-ui`) for the dialogs and menus; `cmdk` for the palette.
- The frame: top bar (brand, workspaces, palette, app menu), centre, thread dock on the right.
