# Your own presets

The **My presets** button at the lower left saves and removes your own setups.

## Create one
1. Load the built-in preset closest to what you want. Its units, gravity constant, time step and collision rule are reused.
2. Add, update or delete bodies. Pause first if you want exact positions and velocities.
3. Press **My presets**, type a name (up to 40 characters) and press **Save preset**.

The preset stores every body as it is at that moment. Trails, simulation time and camera view are not stored.

## Load, replace, delete
- **Load:** press **Load** in the panel, or pick it in the preset list next to the built-ins.
- **Replace:** save again with the same name and confirm.
- **Delete:** press **Delete** beside the name and confirm. Built-in presets cannot be deleted or overwritten.

## Where they are kept
In your browser's local storage, on this device only. Other people and other browsers do not see them, and clearing site data removes them.

## Limits
A preset made from the Solar System keeps the moons that were loaded when you saved; the moon-level selector is not shown for it.

## For developers
- `presets/user-store.js`: saving and registering.
- `ui/user-presets.js`: button and panel.
- `window.GravitySimulator` in `engine/engine.js`, passed to `initUserPresetsUI`: `snapshot()`, `refreshPresets(name)`, `loadPreset(name)`.
