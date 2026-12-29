'use strict';

/**
 * HISAB preload bridge — exposes a minimal, locked-down API to the renderer.
 * Renderer never gets Node or Electron primitives, only invoke() + whitelisted events.
 */

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_EVENTS = new Set(['hisab:data-restored']);

contextBridge.exposeInMainWorld('hisab', {
  invoke: (method, payload) => ipcRenderer.invoke('hisab:invoke', method, payload),
  on: (channel, cb) => {
    if (!ALLOWED_EVENTS.has(channel) || typeof cb !== 'function') return () => {};
    const listener = (_event, ...args) => {
      try { cb(...args); } catch (_err) { /* keep renderer errors isolated */ }
    };
    ipcRenderer.on(channel, listener);
    return () => {
      try { ipcRenderer.removeListener(channel, listener); } catch (_err) { /* ignore */ }
    };
  },
});
