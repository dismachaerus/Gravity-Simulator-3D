(function (root) {
  "use strict";
  var FILE_NAME = "Gravity-Simulator-3D-presets.json";
  var DB_NAME = "gravitySimulatorPresetFileAccess";
  var STORE_NAME = "handles";
  var HANDLE_KEY = "preset-folder";
  var directoryHandle = null;
  var writeQueue = Promise.resolve();

  function openDatabase() {
    return new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(new Error("This browser cannot remember the selected folder.")); return; }
      var request = root.indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = function () {
        if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error("Could not open preset-folder settings.")); };
    });
  }

  async function saveHandle(handle) {
    var db = await openDatabase();
    try {
      await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(handle, HANDLE_KEY);
        tx.oncomplete = resolve;
        tx.onerror = function () { reject(tx.error || new Error("Could not remember the selected folder.")); };
        tx.onabort = function () { reject(tx.error || new Error("Could not remember the selected folder.")); };
      });
    } finally { db.close(); }
  }

  async function readHandle() {
    var db = await openDatabase();
    try {
      return await new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, "readonly");
        var request = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
        request.onsuccess = function () { resolve(request.result || null); };
        request.onerror = function () { reject(request.error || new Error("Could not read the saved folder setting.")); };
      });
    } finally { db.close(); }
  }

  async function permission(handle, request) {
    if (!handle) throw new Error("Choose a preset folder first.");
    var state = await handle.queryPermission({ mode: "readwrite" });
    if (state !== "granted" && request && typeof handle.requestPermission === "function")
      state = await handle.requestPermission({ mode: "readwrite" });
    if (state !== "granted")
      throw new Error("The browser needs permission to access the preset folder. Press Reconnect folder access and approve it.");
  }

  async function chooseDirectory() {
    if (typeof root.showDirectoryPicker !== "function")
      throw new Error("Direct folder access is not available in this browser. Use Import JSON and Download JSON backup instead.");
    var handle = await root.showDirectoryPicker({
      id: "gravity-simulator-presets",
      mode: "readwrite",
      startIn: "documents"
    });
    await permission(handle, true);
    directoryHandle = handle;
    var remembered = true;
    try { await saveHandle(handle); } catch (e) { remembered = false; }
    return { directory: handle.name || "selected folder", remembered: remembered };
  }

  async function restore() {
    try { directoryHandle = await readHandle(); }
    catch (e) { return null; }
    if (!directoryHandle) return null;
    var state = "prompt";
    try { state = await directoryHandle.queryPermission({ mode: "readwrite" }); }
    catch (e) { state = "prompt"; }
    return { directory: directoryHandle.name || "selected folder", permission: state };
  }

  async function reconnect() {
    await permission(directoryHandle, true);
    return { directory: directoryHandle.name || "selected folder" };
  }

  async function readFile() {
    await permission(directoryHandle, false);
    var fileHandle;
    try { fileHandle = await directoryHandle.getFileHandle(FILE_NAME); }
    catch (e) { if (e && e.name === "NotFoundError") return null; throw e; }
    var file = await fileHandle.getFile();
    var text = await file.text();
    return text.trim() ? text : null;
  }

  function writeFile(text) {
    var task = writeQueue.then(async function () {
      await permission(directoryHandle, false);
      var fileHandle = await directoryHandle.getFileHandle(FILE_NAME, { create: true });
      var writable = await fileHandle.createWritable();
      try {
        await writable.write(text);
        await writable.close();
      } catch (e) {
        try { await writable.abort(); } catch (_) {}
        throw e;
      }
      return { directory: directoryHandle.name || "selected folder", fileName: FILE_NAME };
    });
    writeQueue = task.catch(function () {});
    return task;
  }

  function supported() {
    return typeof root.showDirectoryPicker === "function" && !!root.indexedDB;
  }

  root.GravityPresetFileAccess = {
    fileName: FILE_NAME,
    supported: supported,
    hasDirectory: function () { return !!directoryHandle; },
    directoryName: function () { return directoryHandle && directoryHandle.name || ""; },
    chooseDirectory: chooseDirectory,
    restore: restore,
    reconnect: reconnect,
    readFile: readFile,
    writeFile: writeFile
  };
})(window);
