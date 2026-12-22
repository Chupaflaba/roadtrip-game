# Road Trip 3D

An open-world 3D driving and exploration game built with React, TypeScript, Tailwind CSS, and Three.js. Drive through procedural suburbs and a Small City downtown complete with traffic signals, crossing pedestrians, a walk-in Quick Mart gas station, dynamic weather, time-of-day lighting, police patrols, and neighborhood events.

## Play Online (GitHub Pages)

This repository includes an automatic GitHub Pages deployment workflow at `.github/workflows/deploy.yml`.

1. After pushing/syncing to GitHub, open your repository **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push to `main` (or run the workflow manually from the **Actions** tab).
4. Once it finishes, your game will be playable at:
   `https://<your-username>.github.io/<repo-name>/`

No backend server or API key is required to play.

## Controls

- **Drive**: `W`/`S` or Arrow keys (gas/brake/reverse), `A`/`D` or Left/Right (steer), `H` (horn)
- **Step out / Enter car**: `F` or the **Exit car / Enter car** button
- **On foot**: `WASD`/Arrows to walk, `Shift` to sprint, `Space` to jump, `E` or click to interact
- **Hotbar**: `1`–`9`, `0` to equip food/drinks; press again (or `E`/click) to eat or drink
- **Gas Station & Quick Mart**: Grab a fuel pump to refuel outside, or walk inside the Quick Mart to grab a shopping basket, collect foods and drinks from the coolers/hot food bar/aisles, and check out at the cashier

## Run Locally

**Prerequisites:** Node.js 20+ (or Bun)

```bash
npm install
npm run dev
```

Useful scripts:

- `npm run dev` — Start the Vite dev server on port 3000
- `npm run lint` — Run TypeScript typechecking (`tsc --noEmit`)
- `npm run build` — Build the production bundle into `dist/`
- `npm run preview` — Preview the production build locally

## Working With AI Assistants

See [`AGENTS.md`](./AGENTS.md) for architecture notes, file map, build commands, and key gameplay/rendering invariants designed to help AI coding tools modify this codebase safely.
