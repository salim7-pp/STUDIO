const { app, BrowserWindow, shell, dialog } = require("electron");
const path = require("path");
const fs = require("fs");

let mainWindow;
let backend;

function prepareUserConfig() {
  const userDir = app.getPath("userData");
  fs.mkdirSync(userDir, { recursive: true });
  const envPath = path.join(userDir, ".env");
  if (!fs.existsSync(envPath)) {
    fs.writeFileSync(envPath,
`# Genius Video Studio PRO Hybrid - local private settings
# Add your API keys here. Never share this file.
OPENAI_API_KEY=
GEMINI_API_KEY=
OPENAI_VISION_MODEL=gpt-4.1-mini
OPENAI_TRANSCRIPTION_MODEL=gpt-4o-mini-transcribe
GEMINI_MODEL=gemini-2.5-flash
`, { mode: 0o600 });
  }
  process.env.GVS_ENV_PATH = envPath;
  return envPath;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: "#0b1020",
    title: "Genius Video Studio PRO",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.loadURL("http://127.0.0.1:3000");
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(() => {
  prepareUserConfig();
  // The Express API binds only to loopback; credentials remain in the user's app-data folder.
  backend = require("../server");
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on("window-all-closed", () => {
  if (backend?.server) backend.server.close();
  if (process.platform !== "darwin") app.quit();
});
