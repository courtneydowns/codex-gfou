const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path");
const fs = require("fs");
require("dotenv").config();

const OpenAI = require("openai");

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

let mainWindow;
let projectPath = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.loadURL("http://localhost:3001");
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});


// ========================
// 📁 PROJECT FOLDER
// ========================
ipcMain.handle("gfou:select-project-folder", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openDirectory"],
  });

  if (!result.canceled) {
    projectPath = result.filePaths[0];
    return projectPath;
  }
});

ipcMain.handle("gfou:open-project-folder", async () => {
  if (projectPath) {
    shell.openPath(projectPath);
  }
});


// ========================
// 🧠 OPENAI GENERATION
// ========================
ipcMain.handle("gfou:generate", async (_, { prompt }) => {
  try {
    const model = process.env.OPENAI_MODEL || "gpt-5.3";
    const temperature = parseFloat(process.env.TEMPERATURE || "0.7");
    const maxTokens = parseInt(process.env.MAX_OUTPUT_TOKENS || "6000");

    const response = await openai.responses.create({
      model,
      input: prompt,
      temperature,
      max_output_tokens: maxTokens,
    });

    return response.output_text || "";
  } catch (err) {
    console.error(err);
    throw err;
  }
});


// ========================
// 💾 SAVE SCENE
// ========================
ipcMain.handle("gfou:save-scene", async (_, { sceneId, content }) => {
  if (!projectPath) return;

  const sceneDir = path.join(projectPath, "manuscript/rewritten-scenes");
  const versionDir = path.join(sceneDir, "versions");
  const workingDir = path.join(projectPath, "manuscript/working-manuscript");

  fs.mkdirSync(sceneDir, { recursive: true });
  fs.mkdirSync(versionDir, { recursive: true });
  fs.mkdirSync(workingDir, { recursive: true });

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  // latest
  fs.writeFileSync(path.join(sceneDir, `${sceneId}.txt`), content);

  // version
  fs.writeFileSync(
    path.join(versionDir, `${sceneId}.${timestamp}.txt`),
    content
  );

  // working manuscript
  const workingFile = path.join(
    workingDir,
    "Good-for-One-Use-working-manuscript.txt"
  );

  fs.appendFileSync(workingFile, `\n\n${content}`);
});