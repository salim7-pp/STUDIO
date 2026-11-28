const { contextBridge } = require("electron");
// Deliberately expose no Node.js APIs to the renderer.
contextBridge.exposeInMainWorld("geniusDesktop", Object.freeze({
  isDesktop: true,
  appName: "Genius Video Studio PRO"
}));
