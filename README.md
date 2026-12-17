# Frontline Arena

A desktop browser-based 3D first-person arena built with Three.js.

## Controls

- `WASD`: Move
- Mouse: Aim
- Left mouse: Shoot
- `1`: Pistol
- `2`: Rifle
- `R`: Reload
- `Esc`: Release mouse

## Run

Serve the project folder with a local HTTP server, for example:

```powershell
python -m http.server 8000
```

Open `http://localhost:8000/`.

## Assets

The horror forest and cabin scene is loaded from `assets/horror.glb` and scaled to match human-sized characters. Trees and the cabin block movement, while scene geometry blocks bullets and arrows. Weapon and ammo clip models come from Kenney's Blaster Kit 2.1 under CC0. See [assets/ASSETS.md](assets/ASSETS.md).
