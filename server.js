const path = require("path");
require("dotenv").config({ path: process.env.GVS_ENV_PATH || path.join(__dirname, ".env") });
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const os = require("os");
const fs = require("fs");
const { spawn } = require("child_process");
const ffmpegPath = require("ffmpeg-static");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 }
});
const renderDir = path.join(os.tmpdir(), "genius-video-studio-renders");
fs.mkdirSync(renderDir, { recursive: true });
const renderUpload = multer({
  dest: renderDir,
  limits: { fileSize: 500 * 1024 * 1024, files: 1 }
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "18mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }));

const OPENAI_KEY = process.env.OPENAI_API_KEY;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_VISION_MODEL || "gpt-4.1-mini";
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

function requireKey(key, label) {
  if (!key) {
    const err = new Error(`${label} API key is missing. Add it to the server .env file.`);
    err.status = 503;
    throw err;
  }
}
function cleanFrames(frames) {
  if (!Array.isArray(frames) || frames.length < 1 || frames.length > 8) {
    const e = new Error("Send between 1 and 8 sampled frames."); e.status = 400; throw e;
  }
  return frames.map((f, i) => {
    if (!f || typeof f.data !== "string" || !/^data:image\/(jpeg|png|webp);base64,/.test(f.data)) {
      const e = new Error(`Frame ${i + 1} must be a JPEG, PNG or WebP data URL.`); e.status = 400; throw e;
    }
    return { time: Number(f.time || 0), data: f.data };
  });
}
const systemPrompt = `You are a professional short-form video editor and creative producer for Genius Kids Academy in Bejaia, Algeria. Analyze only what is visible in the supplied sampled frames. Do not claim to hear speech or know events between frames. Return concise, practical editing guidance in the user's language (Arabic by default; French if requested). Include: summary, scene observations with timestamps, suggested 9:16 edit structure, suitable on-screen captions for each observed moment, transitions/effects, color suggestions, and any uncertainty. Avoid identifying children or making sensitive inferences.`;
async function openaiAnalyze(frames, language) {
  requireKey(OPENAI_KEY, "OpenAI");
  const content = [{ type: "input_text", text: `${systemPrompt}\nOutput language: ${language || "Arabic"}. Frame timestamps are included in labels.` }];
  frames.forEach((f, i) => {
    content.push({ type: "input_text", text: `Frame ${i + 1}, timestamp ${f.time.toFixed(2)} seconds` });
    content.push({ type: "input_image", image_url: f.data, detail: "low" });
  });
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", headers: { Authorization: `Bearer ${OPENAI_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: OPENAI_MODEL, input: [{ role: "user", content }], max_output_tokens: 1400 })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error?.message || `OpenAI request failed (${r.status})`);
  const text = data.output?.flatMap(x => x.content || []).filter(x => x.type === "output_text").map(x => x.text).join("\n") || "";
  return { provider: "OpenAI", model: OPENAI_MODEL, text };
}
async function geminiAnalyze(frames, language) {
  requireKey(GEMINI_KEY, "Gemini");
  const parts = [{ text: `${systemPrompt}\nOutput language: ${language || "Arabic"}. Analyze the following timestamped frames.` }];
  for (const f of frames) {
    const match = f.data.match(/^data:image\/(jpeg|png|webp);base64,(.+)$/);
    parts.push({ text: `Frame at ${f.time.toFixed(2)} seconds` });
    parts.push({ inline_data: { mime_type: `image/${match[1]}`, data: match[2] } });
  }
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_KEY)}`;
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { temperature: 0.4, maxOutputTokens: 1400 } }) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error?.message || `Gemini request failed (${r.status})`);
  return { provider: "Gemini", model: GEMINI_MODEL, text: data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("\n") || "" };
}
app.post("/api/analyze", async (req, res) => {
  try {
    const frames = cleanFrames(req.body.frames);
    const provider = ["openai", "gemini", "both"].includes(req.body.provider) ? req.body.provider : "both";
    const language = req.body.language === "French" ? "French" : "Arabic";
    const jobs = provider === "both"
      ? [openaiAnalyze(frames, language), geminiAnalyze(frames, language)]
      : [provider === "openai" ? openaiAnalyze(frames, language) : geminiAnalyze(frames, language)];
    const results = await Promise.allSettled(jobs);
    const output = results.map((r, i) => r.status === "fulfilled" ? r.value : ({
      provider: provider === "both" ? (i === 0 ? "OpenAI" : "Gemini") : provider,
      error: r.reason.message
    }));
    res.json({ results: output, partial: output.some(x => x.error) });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});
app.post("/api/transcribe", upload.single("audio"), async (req, res) => {
  try {
    requireKey(OPENAI_KEY, "OpenAI");
    if (!req.file) return res.status(400).json({ error: "Choose an audio file first." });
    const form = new FormData();
    form.append("file", new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname);
    form.append("model", process.env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe");
    if (req.body.language === "ar") form.append("language", "ar");
    if (req.body.language === "fr") form.append("language", "fr");
    const r = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${OPENAI_KEY}` }, body: form });
    const data = await r.json();
    if (!r.ok) return res.status(r.status).json({ error: data.error?.message || "Transcription failed." });
    res.json({ text: data.text || "", provider: "OpenAI" });
  } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
});

function safeNumber(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
app.post("/api/render", renderUpload.single("video"), async (req, res) => {
  const input = req.file?.path;
  if (!input) return res.status(400).json({ error: "Choose a video file first." });
  const output = path.join(renderDir, `${Date.now()}-${Math.random().toString(16).slice(2)}.mp4`);
  const start = safeNumber(req.body.start, 0, 0, 24 * 60 * 60);
  const duration = safeNumber(req.body.duration, 0, 0, 24 * 60 * 60);
  const brightness = safeNumber(req.body.brightness, 0, -0.5, 0.5);
  const contrast = safeNumber(req.body.contrast, 1, 0.5, 2);
  const saturation = safeNumber(req.body.saturation, 1, 0, 2);
  const speed = safeNumber(req.body.speed, 1, 0.5, 2);
  const fit = req.body.fit === "contain" ? "contain" : "cover";
  const scale = fit === "contain"
    ? "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black"
    : "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920";
  const filters = `${scale},eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation},fps=30,setpts=${(1/speed).toFixed(4)}*PTS`;
  const args = ["-y", "-ss", String(start), "-i", input];
  if (duration > 0) args.push("-t", String(duration));
  args.push("-vf", filters, "-af", `atempo=${speed}`, "-c:v", "libx264", "-preset", "medium",
    "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k",
    "-movflags", "+faststart", output);
  const child = spawn(ffmpegPath, args, { windowsHide: true });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString()).slice(-6000); });
  child.on("error", err => {
    fs.rm(input, { force: true }, () => {});
    res.status(500).json({ error: `تعذر تشغيل FFmpeg: ${err.message}` });
  });
  child.on("close", code => {
    fs.rm(input, { force: true }, () => {});
    if (res.headersSent) { fs.rm(output, { force: true }, () => {}); return; }
    if (code !== 0 || !fs.existsSync(output)) {
      fs.rm(output, { force: true }, () => {});
      return res.status(500).json({ error: `فشل تصدير الفيديو. ${stderr.slice(-1200)}` });
    }
    res.download(output, "Genius_Video_Studio_1080x1920.mp4", () => {
      fs.rm(output, { force: true }, () => {});
    });
  });
});
app.get("/api/health", (_req, res) => res.json({
  ok: true, openaiConfigured: Boolean(OPENAI_KEY), geminiConfigured: Boolean(GEMINI_KEY), ffmpegAvailable: Boolean(ffmpegPath)
}));
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message || "Server error" }));
const server = app.listen(PORT, "127.0.0.1", () => console.log(`Genius Video Studio Hybrid running at http://127.0.0.1:${PORT}`));
module.exports = { app, server };
