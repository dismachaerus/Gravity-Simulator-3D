# Your own presets

The **Build your own universe** button opens the preset guide inside the simulator.

## Start a system
- **Start with empty space:** choose a base preset first. The simulator keeps that preset's force model, units, integrator and collision settings, but clears its bodies so you can build a system from scratch.
- **Open a saved preset:** choose one of your own presets and load it directly from the guide.
- You can also choose any available built-in or saved preset in the main preset selector.

Starting empty pauses the simulation. The **Reset** button returns to the same empty setup; choose a preset in the main selector to load its bodies again.

## Add and place bodies
In the **Bodies** section, enter:
- **Mass (m):** the body's mass in the selected base preset's mass units. The minimum accepted value is 0.01.
- **Position (x, y, z):** its three-dimensional starting coordinates.
- **Velocity (vx, vy, vz):** its three-dimensional starting velocity.

Press **Add body** to use the values in the boxes. To place by mouse, enable **Place by dragging on the canvas**. The drag start sets x-y position; the drag vector sets x-y velocity. The z and vz boxes provide the out-of-plane position and velocity.

Click a body to select it. Edit its fields and press **Update selected**; only fields changed since selection are applied. Use **Delete** to remove it. **Drawn body size** changes the visual size only; it does not change gravity.

All values use the units defined by the chosen base preset. The simulator does not automatically convert SI values into preset units. Keep mass, distance and velocity values consistent with that preset.

## Save, load, replace and delete
The **My presets** button at the lower left saves the current body arrangement. Enter a name (up to 40 characters) and press **Save preset**. You can load saved presets from the guide or the main preset selector.
- Saving an existing name replaces it after confirmation.
- Built-in presets cannot be overwritten or deleted.
- Trails, simulation time and camera view are not stored.

## Where they are kept
User presets are saved in this browser's local storage, on this device only. Other browsers do not see them, and clearing site data removes them.

## Limits
A preset made from the Solar System keeps the moons that were loaded when you saved; the moon-level selector is not shown for it.

## For developers
- `presets/user-store.js`: saving and registering.
- `ui/user-presets.js`: the My presets button and panel.
- `ui/preset-guide.js`: the in-simulator guide.
- `window.GravitySimulator` in `engine/engine.js`: `snapshot()`, `refreshPresets(name)`, `loadPreset(name)` and `startEmpty(name)`.
