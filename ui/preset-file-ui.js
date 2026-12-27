(function (root) {
  "use strict";
  var originalInit = root.initUserPresetsUI;
  root.initUserPresetsUI = function (sim) {
    if (typeof originalInit === "function") originalInit(sim);
    var store = root.GravityUserPresets;
    var access = root.GravityPresetFileAccess;
    var dialog = document.getElementById("myPresetsPanel");
    if (!store || !sim || !access || !dialog) return;

  var body = dialog.querySelector(".us-body");
  if (!body) return;
  var saveHeading = Array.prototype.filter.call(body.querySelectorAll(".us-section-title"), function (node) {
    return node.textContent.indexOf("Save and manage your universes") >= 0;
  })[0];
  if (!saveHeading) return;

  var style = document.createElement("style");
  style.textContent = [
    "#myPresetsPanel .us-file-box{margin:13px 0 15px;padding:14px;border:1px solid rgba(115,213,244,.32);border-radius:11px;background:linear-gradient(120deg,rgba(17,44,68,.76),rgba(25,27,64,.68))}",
    "#myPresetsPanel .us-file-box h3{margin:0 0 5px;color:#eff8ff;font-size:13px}",
    "#myPresetsPanel .us-file-box p{margin:0;color:#b8cce8;font-size:10px;line-height:1.55}",
    "#myPresetsPanel .us-file-location{margin-top:8px;padding:8px 10px;border:1px solid rgba(115,174,218,.2);border-radius:7px;background:rgba(5,15,32,.48);color:#92e5ff;font-size:10px;line-height:1.5;overflow-wrap:anywhere}",
    "#myPresetsPanel .us-file-actions{display:flex;flex-wrap:wrap;gap:7px;margin-top:9px}",
    "#myPresetsPanel .us-file-actions .us-action{min-height:31px;padding:6px 9px;font-size:10px}",
    "#myPresetsPanel .us-file-actions [hidden]{display:none!important}"
  ].join("");
  document.head.appendChild(style);

  var section = document.createElement("section");
  section.className = "us-file-box";
  section.innerHTML =
    '<h3>Your preset file · keep it on your computer</h3>' +
    '<p>' + (access.supported()
      ? 'Choose a folder once. The simulator creates <b>' + access.fileName + '</b> there, remembers the folder in this browser, and updates the file whenever you save or delete a preset. Copy the file to back it up or move your presets to another computer.'
      : 'This browser cannot write directly to a chosen folder. Import a JSON file and download an updated backup whenever you change your presets.') + '</p>' +
    '<div class="us-file-location" id="presetFileLocation" role="status">No folder connected. Choose a folder to create your preset file.</div>' +
    '<div class="us-file-actions">' +
      '<button type="button" class="us-action" id="presetFileChoose">Choose folder</button>' +
      '<button type="button" class="us-action secondary" id="presetFileReconnect" hidden>Reconnect folder access</button>' +
      '<button type="button" class="us-action secondary" id="presetFileLoad">Load from file</button>' +
      '<button type="button" class="us-action secondary" id="presetFileSync">Save to file</button>' +
      '<button type="button" class="us-action secondary" id="presetFileExport">Download JSON backup</button>' +
      '<button type="button" class="us-action secondary" id="presetFileImport">Import JSON file</button>' +
      '<input id="presetFileInput" type="file" accept=".json,application/json" hidden>' +
    '</div>' +
    '<p style="margin-top:8px">To find it later, open File Explorer (Windows) or Finder (macOS), navigate to the folder you selected, and look for the file name above. Browsers do not reveal the full absolute path to websites, so this panel shows the selected folder name instead.</p>';
  body.insertBefore(section, saveHeading);

  var locationLabel = section.querySelector("#presetFileLocation");
  var chooseButton = section.querySelector("#presetFileChoose");
  var reconnectButton = section.querySelector("#presetFileReconnect");
  var loadButton = section.querySelector("#presetFileLoad");
  var syncButton = section.querySelector("#presetFileSync");
  var exportButton = section.querySelector("#presetFileExport");
  var importButton = section.querySelector("#presetFileImport");
  var input = section.querySelector("#presetFileInput");
  var status = dialog.querySelector("#presetGuideStatus");

  function setStatus(message) {
    if (status) status.textContent = message;
  }
  function showLocation(directory) {
    locationLabel.textContent = "Folder: " + directory + "  ·  File: " + access.fileName;
  }
  function refreshSimulatorPresetChoices() {
    sim.refreshPresets();
    if (root.GravityUserPresetsUI && typeof root.GravityUserPresetsUI.refresh === "function")
      root.GravityUserPresetsUI.refresh();
  }
  function downloadBackup() {
    var blob = new Blob([store.exportFile()], { type: "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = access.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    root.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setStatus("Downloaded " + access.fileName + ". Keep it in your backup folder.");
  }
  async function writeConnectedFile() {
    if (!access.hasDirectory()) {
      setStatus("No folder connected. Choose a folder first, or download a JSON backup.");
      return false;
    }
    try {
      await access.writeFile(store.exportFile());
      showLocation(access.directoryName());
      setStatus("Updated " + access.fileName + " in " + access.directoryName() + ".");
      return true;
    } catch (error) {
      setStatus("The browser preset library changed, but the file was not updated: " +
        (error.message || "access denied") + ". Reconnect folder access, then press Save to file.");
      reconnectButton.hidden = false;
      return false;
    }
  }
  async function readConnectedFile(askBeforeReplace) {
    if (!access.hasDirectory()) {
      setStatus("Choose a preset folder first.");
      return false;
    }
    try {
      var text = await access.readFile();
      if (!text) {
        setStatus("The preset file does not exist yet. Press Save to file to create it from this browser's saved presets.");
        return false;
      }
      if (askBeforeReplace && store.names().length &&
          !root.confirm("Load the preset file? Its contents will replace the current browser-saved preset list.")) return false;
      store.importFile(text);
      refreshSimulatorPresetChoices();
      setStatus("Loaded " + store.names().length + " preset(s) from " + access.fileName + ".");
      return true;
    } catch (error) {
      setStatus(error.message || "The preset file could not be loaded.");
      return false;
    }
  }
  async function chooseFolder() {
    try {
      var info = await access.chooseDirectory();
      showLocation(info.directory);
      reconnectButton.hidden = true;
      var text = await access.readFile();
      if (!text) {
        await access.writeFile(store.exportFile());
        setStatus("Created " + access.fileName + " in " + info.directory + " with your existing browser presets.");
      } else {
        var loaded = await readConnectedFile(!!store.names().length);
        if (loaded) setStatus("Connected to " + info.directory + ". Presets are loaded from the file.");
        else setStatus("Folder connected. Your current browser presets were not changed. Choose Load from file or Save to file.");
      }
      if (!info.remembered)
        setStatus("This session can use the folder, but the browser could not remember it. Download a JSON backup as well.");
    } catch (error) {
      if (error && error.name === "AbortError") return;
      setStatus(error.message || "Could not connect the preset folder.");
    }
  }
  async function reconnectFolder() {
    try {
      var info = await access.reconnect();
      showLocation(info.directory);
      reconnectButton.hidden = true;
      var text = await access.readFile();
      if (text) await readConnectedFile(!!store.names().length);
      else {
        await access.writeFile(store.exportFile());
        setStatus("Reconnected and created " + access.fileName + " in " + info.directory + ".");
      }
    } catch (error) {
      setStatus(error.message || "Could not reconnect to the preset folder.");
    }
  }
  async function importBackup(file) {
    try {
      var text = await file.text();
      if (store.names().length &&
          !root.confirm("Import " + file.name + "? Its presets will replace the current browser-saved preset list.")) return;
      store.importFile(text);
      refreshSimulatorPresetChoices();
      if (access.hasDirectory()) await writeConnectedFile();
      else setStatus("Imported " + file.name + ". Download a fresh JSON backup after making changes.");
    } catch (error) {
      setStatus(error.message || "Could not import that preset file.");
    } finally { input.value = ""; }
  }

  if (access.supported()) {
    chooseButton.addEventListener("click", chooseFolder);
    reconnectButton.addEventListener("click", reconnectFolder);
    loadButton.addEventListener("click", function () { readConnectedFile(true); });
    syncButton.addEventListener("click", writeConnectedFile);
    exportButton.addEventListener("click", downloadBackup);
    importButton.addEventListener("click", function () { input.click(); });
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) importBackup(input.files[0]);
    });
    access.restore().then(async function (info) {
      if (!info) return;
      showLocation(info.directory);
      if (info.permission === "granted") {
        try {
          var text = await access.readFile();
          if (text) {
            var fileData = JSON.parse(text);
            var localData = JSON.parse(store.exportFile());
            if (!store.names().length || JSON.stringify(fileData.presets) === JSON.stringify(localData.presets)) {
              store.importFile(text);
              refreshSimulatorPresetChoices();
              setStatus("Automatically reconnected to " + access.fileName + " in " + info.directory + ".");
            } else {
              setStatus("Preset file found in " + info.directory + ", but it differs from this browser's saved presets. Choose Load from file to use the file, or Save to file to replace it with this browser's presets.");
            }
          } else {
            await access.writeFile(store.exportFile());
            setStatus("Reconnected and created " + access.fileName + " in " + info.directory + ".");
          }
        } catch (error) {
          reconnectButton.hidden = false;
          setStatus("The preset folder is remembered, but access needs attention: " + (error.message || "permission required"));
        }
      } else {
        reconnectButton.hidden = false;
        setStatus("The preset folder is remembered. Press Reconnect folder access and approve the browser permission.");
      }
    });
  } else {
    chooseButton.hidden = true;
    reconnectButton.hidden = true;
    loadButton.hidden = true;
    syncButton.hidden = true;
    locationLabel.textContent = "Direct folder access is unavailable in this browser. Use Import JSON file and Download JSON backup to move presets between sessions or computers.";
    importButton.addEventListener("click", function () { input.click(); });
    exportButton.addEventListener("click", downloadBackup);
    input.addEventListener("change", function () {
      if (input.files && input.files[0]) importBackup(input.files[0]);
    });
  }

  // Existing save/delete buttons call these store methods. Sync each successful mutation.
  var originalSave = store.save;
  var originalRemove = store.remove;
  store.save = function () {
    var result = originalSave.apply(store, arguments);
    if (access.hasDirectory()) writeConnectedFile();
    else setStatus("Preset saved in this browser. Connect a folder or download a JSON backup to keep a separate file.");
    return result;
  };
  store.remove = function () {
    var result = originalRemove.apply(store, arguments);
    if (access.hasDirectory()) writeConnectedFile();
    else setStatus("Preset deleted from this browser. Download a new JSON backup to update your separate file.");
    return result;
  };
  };
})(window);
