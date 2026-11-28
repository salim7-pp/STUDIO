# Genius Video Studio PRO — Hybrid Desktop

## Windows desktop packaging project

This project wraps the existing hybrid web interface and Express AI backend in Electron.

### Build the Windows installer
Use Windows 10/11 (64-bit) with Node.js 20+ installed.

1. Extract this ZIP.
2. Open PowerShell in the extracted project folder.
3. Run:
   ```powershell
   npm install
   npm run dist:win
   ```
4. The installer will be created in `dist/Genius_Video_Studio_PRO_Setup_1.0.0.exe`.

### Run in desktop development mode
```powershell
npm install
npm start
```

### Configure API keys
On first launch, the app creates a private `.env` file under Electron's user-data directory. It is not stored in the installation folder and is not packaged into the installer.

To locate the file, in Windows press Win+R and enter:
`%APPDATA%\genius-video-studio-pro-hybrid`

Open `.env` and add:
```env
OPENAI_API_KEY=your_openai_key
GEMINI_API_KEY=your_gemini_key
```
Restart the app after changing keys.

### Security notes
- Electron renderer has `nodeIntegration: false`, `contextIsolation: true`, and a restricted preload.
- The local Express server listens only on 127.0.0.1.
- API keys stay in the user's app-data `.env` file and are only read by the backend.
- Do not commit or share the `.env` file.
- For public distribution, add user authentication, a signed installer, update strategy, stronger local API request authorization/CSRF protection, and a privacy notice.

### FFmpeg MP4 export
The desktop build now includes `ffmpeg-static` and a local `/api/render` endpoint. The export panel supports start/duration trimming, 9:16 1080x1920 framing (cover or contain), brightness, contrast, saturation, speed, H.264 video and AAC audio. Export is performed locally by FFmpeg. Build on Windows so npm installs the matching Windows FFmpeg binary.

## Current scope / honest limitations
- This is a desktop packaging foundation for the current Hybrid v1 web UI and AI backend.
- The AI scene analysis samples up to 8 still frames; it does not analyze every moment of a full-length video.
- OpenAI audio transcription is supported; Gemini is used for sampled-frame visual analysis.
- This package still does not provide a full multi-track timeline, true clip-to-clip transitions, animated titles, or automatic execution of the AI edit plan. FFmpeg export is a basic single-file render, not a complete nonlinear editor.
- The EXE is not built in this environment. Run `npm run dist:win` on a Windows machine to generate the Windows installer.
