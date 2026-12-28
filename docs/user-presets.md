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

To move an existing body instead, leave **Place by dragging on the canvas** unchecked and enable **Move selected body by dragging** beneath it. Select the body, then drag that selected body on the canvas to change its x-y position. Its z coordinate is taken from the z box; mass and all velocity components remain unchanged. This moves the existing body rather than adding a new one.

Click a body to select it. Change fields and press **Update selected**; only fields changed since selection are applied. Use **Delete** to remove it. **Drawn body size** changes visual size only; it does not change gravity.

All values use the units defined by the chosen base preset. The simulator does not automatically convert SI values typed into the boxes. Keep mass, distance and velocity values consistent with that preset.

## Save, load, replace and delete
Open **Universe Studio** in the lower-left corner. Save the current body arrangement with a name of up to 40 characters. Open a saved preset from the selector or use the **Open** button beside its name; use **Delete** to remove it.
- Saving an existing name replaces it after confirmation.
- Built-in presets cannot be overwritten or deleted.
- Saved presets retain body values, the selected Newtonian or EIH 1PN physics model, and the units and other physical settings inherited from their base preset. Older version-1 preset files without a model field continue to load using their base preset's default model.
- Trails, simulation time and camera view are not stored.

## Where they are kept

Open **Universe Studio → Your preset file** and choose a folder on your computer (for example, Documents). The simulator creates:

`Gravity-Simulator-3D-presets.json`

inside that folder. It remembers the folder selection in the browser and reconnects to the file when permission is available. New saves and individual preset deletions are written to the file automatically. Copy the file to back it up or move your presets to another computer, then use **Import JSON file** there.

To find it later, open File Explorer (Windows) or Finder (macOS), navigate to the folder you selected in the folder picker, and look for `Gravity-Simulator-3D-presets.json`. Browsers deliberately do not reveal an absolute file path to websites, so Universe Studio shows the selected folder name and exact filename. If the browser asks again, press **Reconnect folder access** and approve it.

On browsers without direct folder access, use **Download JSON backup** and **Import JSON file**. An imported file is copied into the browser's preset library; after making changes, download a fresh backup to update the file you keep on your computer.

The browser also keeps a local working copy. When you connect an existing file, you can load it to replace the current browser-saved list, or save the current browser list to that file. On a later visit, if both copies differ, the simulator will not silently overwrite either one; choose **Load from file** or **Save to file** to decide which copy to keep.

## Limits
A preset made from the Solar System keeps the moons that were loaded when you saved; the moon-level selector is not shown for it.

## For developers
- `presets/user-store.js`: saving and registering.
- `ui/user-presets.js`: the Universe Studio launcher, instructions and preset manager.
- `window.GravitySimulator` in `engine/engine.js`: `snapshot()`, `refreshPresets(name)`, `loadPreset(name)` and `startEmpty(name)`.

## Preset file
Loading or importing a file merges it with your presets; nothing else is removed. Saving or deleting changes only that preset in the file. A preset deleted while no folder is connected can return from an old file.
