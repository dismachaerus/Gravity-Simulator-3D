# Your own presets

The single **Universe Studio** button sits directly beneath **Read me** in the side panel. It opens the builder, instructions and saved-preset manager in one place.

## Start a system
- **Load a complete universe:** in section 01, choose a preset from the dropdown. It loads immediately, including all of its bodies.
- **Start with empty space:** choose a preset in that same dropdown, then press **Start with empty space instead**. The simulator retains its force model, units, integrator and collision settings, but clears all bodies and pauses the simulation.
- **Open a saved universe:** select one of your own saved presets in section 02, or use the Open action beside it in the saved list.
- The main preset selector under Simulation also lists the built-in and saved presets.

Reset returns an empty workspace to empty space. Selecting a preset in the main selector loads its bodies again. A new empty system starts paused: after adding bodies and setting their initial values, press **Play** in the Simulation section to start the motion.

## Add and place bodies
In the Bodies section, enter:
- **Mass (m):** the body's mass in the chosen base preset's mass units. The minimum accepted value is 0.01.
- **Position (x, y, z):** its three-dimensional starting coordinates.
- **Velocity (vx, vy, vz):** its three-dimensional starting velocity.

Press **Add body** to use the exact values in the boxes. To place by mouse, enable **Place by dragging on the canvas**. The drag start sets x-y position; drag direction and length set x-y velocity, scaled by the placement tool's 0.1 factor. The z and vz boxes provide the out-of-plane position and velocity.

Click a body to select it. Change fields and press **Update selected**; only fields changed since selection are applied. Use **Delete** to remove it. **Drawn body size** changes visual size only; it does not change gravity.

All values use the units defined by the chosen base preset. The simulator does not automatically convert SI values typed into the boxes. Keep mass, distance and velocity values consistent with that preset.

## Save, load, replace and delete
Open **Universe Studio** in the lower-left corner. Save the current body arrangement with a name of up to 40 characters. Open a saved preset from the selector or use the **Open** button beside its name; use **Delete** to remove it.
- Saving an existing name replaces it after confirmation.
- Built-in presets cannot be overwritten or deleted.
- Saved presets retain body values and use the physical settings inherited from their base preset.
- Trails, simulation time and camera view are not stored.

## Where they are kept
User presets are saved in this browser's local storage, on this device only. Other browsers do not see them, and clearing site data removes them.

## Limits
A preset made from the Solar System keeps the moons that were loaded when you saved; the moon-level selector is not shown for it.

## For developers
- `presets/user-store.js`: saving and registering.
- `ui/user-presets.js`: the Universe Studio launcher, instructions and preset manager.
- `window.GravitySimulator` in `engine/engine.js`: `snapshot()`, `refreshPresets(name)`, `loadPreset(name)` and `startEmpty(name)`.
