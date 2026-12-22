# AGENTS.md — Developer & AI Assistant Guide

Road Trip 3D is a pure client-side 3D open-world driving game (**React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + Three.js**). No backend or API keys are required for runtime gameplay.

## Quick Commands

- Install: `npm install` (repo uses `bun.lock`, no `package-lock.json` by default)
- Dev server: `npm run dev` (serves on port `3000`)
- Typecheck: `npm run lint` (`tsc --noEmit`)
- Production build: `npm run build` (outputs static bundle to `dist/`)

Always run `npm run lint && npm run build` after code changes.

## Project Map

- `src/App.tsx` — Entry wrapper rendering `RoadTripGame`
- `src/components/RoadTripGame.tsx` — Canvas host, controls bar, HUD overlays, settings, hotbar
- `src/components/Minimap.tsx` — Top-left SVG GPS radar minimap
- `src/game/engine.ts` — Main Three.js loop, player car & on-foot controller, traffic AI, pedestrian AI, traffic signal 6-phase state machine, Quick Mart shopping basket & checkout, refueling hose/nozzle, police AI, weather/time-of-day, chunk streaming
- `src/game/worldBuilder.ts` — Procedural chunk generator for Suburbs and Small City (roads, sidewalks, parks, cul-de-sacs, buildings, full-block Gas Station & walk-in Quick Mart, signage, props, colliders, static `InstancedMesh` batching)
- `src/game/worldLogic.ts` — Grid math, biome selection, road topology helpers, deterministic hashing, GPS pathfinding
- `src/game/types.ts` — Shared types, `STORE_ITEMS` food/drink catalog, `WorldInteractable`, HUD state
- `src/game/textures.ts` — Procedural canvas textures, traffic/pedestrian signal textures, `createRectSignTexture` aspect-matched sign generator
- `src/game/materials.ts` — Shared Three.js geometries and materials (`createSharedAssets`)
- `src/game/characters.ts` — Procedural pedestrians, kids, seated NPCs, police officers, birds
- `src/game/vehicles.ts` — Player car, police cars, traffic vehicles (sedan, pickup, van, bus, bike, etc.)
- `src/game/ragdoll.ts` — Impact ragdoll physics
- `src/game/audio.ts` — Procedural Web Audio synthesizer (engine, horn, rain, siren, chimes, door toggle)

## Deployment (GitHub Pages)

- `.github/workflows/deploy.yml` typechecks, builds with `VITE_BASE=/<repo-name>/`, adds `dist/.nojekyll`, and publishes to GitHub Pages.
- `vite.config.ts` uses `base: process.env.VITE_BASE || '/'` so local dev stays at `/` while GitHub Pages resolves assets properly.

## Key Invariants & Design Decisions

1. **Signs must never stretch text**: Use `createRectSignTexture(aspectW, aspectH, drawFn, maxAnisotropy)` from `src/game/textures.ts` for any non-square board and fit text dynamically inside borders.
2. **Sidewalks & roads**: Keep road surfaces and sidewalk light-gray concrete (`0x9c9f9b`) free of z-fighting by keeping layered surfaces vertically separated (curbs, sidewalks, aprons, lawn strips, road markings).
3. **Chunk batching**: `batchChunkStaticMeshes()` in `src/game/worldBuilder.ts` merges static props into `InstancedMesh`es and prunes empty groups. Always set `userData.keep = true` on marker `THREE.Group`s referenced by `interactables` or animation lists.
4. **Traffic lights & pedestrians**: Signals only spawn at real 3-way/4-way intersections (`armCount >= 3`) and run a 6-phase cycle (`nsGreen` → `nsYellow` → `allRedToEw` → `ewGreen` → `ewYellow` → `allRedToNs`) synchronized with pedestrian Walk / Don't Walk lights.
5. **Gas station & Quick Mart**: Keep canopy columns centered strictly inside the raised pump islands (never in driving lanes), keep Island 3 accessible, keep the checkout lane clear of NPCs so lines aren't blocked, and define all buyable foods/drinks in `STORE_ITEMS` (`src/game/types.ts`).
6. **NPC behavior**: Avoid adding random proximity waving to pedestrians, standing NPCs, bench sitters, cashiers, or porch residents—stick to subtle natural idle motions (looking around, chatting, phone checking, pacing).
7. **Three.js cleanup & performance**: Reuse shared assets where possible, never introduce blocking shadow maps unnecessarily, and keep `engine.ts` pure (no direct `window.alert` or blocking browser dialogs).
8. **TypeScript**: No unused imports/locals, keep `tsc --noEmit` passing with zero errors.
