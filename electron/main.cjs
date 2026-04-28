'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu, globalShortcut } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
require('dotenv').config();
const OpenAI = require('openai');

const DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'gfou', 'data');
const SUBDIRS = ['stored', 'rc', 't2r', 'oracle_hist', 'flat'];

const GFOU_DIR = path.join(os.homedir(), 'Desktop', 'GFOU');
const FILE_ROUTES = [
  [/^REWRITE_/,                                  'REWRITES/with_notes'],
  [/^STORED_/,                                   'REWRITES/with_notes'],
  [/^SCENE_/,                                    'REWRITES/approved'],
  // rewrite_progress_tracker.txt intentionally omitted — goes to Downloads.
  [/^THE_CONSUMABLE_APPROVED_/,                  'REWRITES/approved'],
  [/^THE_CONSUMABLE_MANUSCRIPT_/,                'MANUSCRIPT'],
  [/^flags_/,                                    'REWRITE_TRACKER'],
  [/^REUPLOAD_CHECKLIST_/,                       'REWRITE_TRACKER'],
  [/^session_log_/,                              'SESSION_LOGS'],
  [/^scratchpad_/,                               'SESSION_LOGS'],
  [/^BACKUP_/,                                   'SESSION_BACKUPS'],
  [/^oracle_/,                                   'STRATEGY_DOCS'],
  [/^[A-Z0-9][A-Z0-9-]*(_v\d+)?_\d{8}\.txt$/,  'REWRITES/approved'],
];

function ensureDirs() {
  for (const dir of SUBDIRS) {
    fs.mkdirSync(path.join(DATA_DIR, dir), { recursive: true });
  }
}

function keyToPath(key) {
  if (key.startsWith('stored:')) return path.join(DATA_DIR, 'stored', key.slice(7) + '.json');
  if (key.startsWith('rc:'))     return path.join(DATA_DIR, 'rc',     key.slice(3) + '.json');
  if (key.startsWith('t2r:'))    return path.join(DATA_DIR, 't2r',    key.slice(4) + '.json');
  if (key.startsWith('oracle_hist_')) return path.join(DATA_DIR, 'oracle_hist', key.slice(12) + '.json');
  return path.join(DATA_DIR, 'flat', key + '.json');
}

function pathToKey(dir, filename) {
  const base = filename.replace(/\.json$/, '');
  if (dir === 'stored')      return `stored:${base}`;
  if (dir === 'rc')          return `rc:${base}`;
  if (dir === 't2r')         return `t2r:${base}`;
  if (dir === 'oracle_hist') return `oracle_hist_${base}`;
  return base;
}


// ─────────────────────────────────────────────────────────────────────────────
// GFOU Project File System Layer
// Local-first project persistence for rewritten scenes, session JSON, and backups.
// This layer is intentionally separate from the app's existing window.storage API.
// ─────────────────────────────────────────────────────────────────────────────
const PROJECT_CONFIG_PATH = path.join(DATA_DIR, 'project-config.json');
const PROJECT_MANIFEST_NAME = 'gfou.project.json';

const PROJECT_DIRS = [
  'manuscript/source',
  'manuscript/rewritten-scenes',
  'manuscript/rewritten-scenes/versions',
  'manuscript/working-manuscript',
  'sessions',
  'backups/scenes',
  'backups/sessions',
  'exports',
  'logs',
];

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function safeSegment(value, fallback = 'untitled') {
  const raw = String(value || fallback).trim();
  const cleaned = raw
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return cleaned || fallback;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ensureProjectRoot(rootDir) {
  if (!rootDir || typeof rootDir !== 'string') {
    throw new Error('A valid project root folder is required.');
  }
  const resolved = path.resolve(rootDir);
  fs.mkdirSync(resolved, { recursive: true });
  for (const dir of PROJECT_DIRS) {
    fs.mkdirSync(path.join(resolved, dir), { recursive: true });
  }
  const manifestPath = path.join(resolved, PROJECT_MANIFEST_NAME);
  if (!fs.existsSync(manifestPath)) {
    const manifest = {
      project_name: 'Good for One Use',
      project_slug: 'gfou',
      schema_version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      directories: PROJECT_DIRS,
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  }
  return resolved;
}

function readProjectConfig() {
  try {
    const raw = fs.readFileSync(PROJECT_CONFIG_PATH, 'utf8');
    return JSON.parse(raw) || {};
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    console.warn('[gfou:config] read failed:', e.message);
    return {};
  }
}

function writeProjectConfig(config) {
  fs.mkdirSync(path.dirname(PROJECT_CONFIG_PATH), { recursive: true });
  fs.writeFileSync(PROJECT_CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  return config;
}

function getProjectRootOrThrow() {
  const config = readProjectConfig();
  if (!config.rootDir) {
    throw new Error('No GFOU project folder selected. Choose a project folder first.');
  }
  return ensureProjectRoot(config.rootDir);
}

function assertInsideProject(projectRoot, targetPath) {
  const root = path.resolve(projectRoot) + path.sep;
  const target = path.resolve(targetPath);
  if (target !== path.resolve(projectRoot) && !target.startsWith(root)) {
    throw new Error('Blocked path outside the selected GFOU project folder.');
  }
  return target;
}

function atomicWriteFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function nextVersionNumber(versionsDir, sceneSlug) {
  try {
    const files = fs.readdirSync(versionsDir);
    let max = 0;
    const re = new RegExp(`^${escapeRegExp(sceneSlug)}\\.v(\\d{3,})\\.`);
    for (const file of files) {
      const m = file.match(re);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return max + 1;
  } catch (_) {
    return 1;
  }
}


const CANONICAL_SCENE_ORDER = [
  'NEW-4','PROLOGUE','PROLOGUE-B','NEW-1A','NEW-1B','NEW-2',
  'ROGER-A','ROGER-B','ROGER-C','1-A','1-C','1-E','1-B','1-D',
  '2-B','2-C','3-A','2-A','2-D','4-A','4-B','5-A','5-B','5-E','5-C','5-D','8-A',
  '5-F','5-G','5-H','6-A','6-B','7-B','7-A','8-C','8-E','8-F','9-A','9-B','9-C','9-D','9-E',
  'NEW-3','10-A','10-B','10-C','10-D','10-E','10-G','10-H','11-B','11-C','11-E','12-B','12-C','12-D','12-E',
  '14-A','14-B','15-A','15-B','13-A','13-B','16-A','16-D','17-B','17-C'
];

function stripSceneHeader(text) {
  const raw = String(text || '');
  if (raw.startsWith('---\n')) {
    const end = raw.indexOf('\n---\n', 4);
    if (end !== -1) return raw.slice(end + 5).trim();
  }
  return raw.trim();
}

function buildWorkingManuscript(projectRoot) {
  const scenesDir = assertInsideProject(projectRoot, path.join(projectRoot, 'manuscript', 'rewritten-scenes'));
  const workingDir = assertInsideProject(projectRoot, path.join(projectRoot, 'manuscript', 'working-manuscript'));
  const timestamp = nowStamp();
  const sceneFiles = fs.readdirSync(scenesDir)
    .filter(file => file.endsWith('.txt'))
    .map(file => ({ file, sceneId: file.replace(/\.txt$/, '') }));

  const order = new Map(CANONICAL_SCENE_ORDER.map((id, index) => [id, index]));
  sceneFiles.sort((a, b) => {
    const ai = order.has(a.sceneId) ? order.get(a.sceneId) : 9999;
    const bi = order.has(b.sceneId) ? order.get(b.sceneId) : 9999;
    if (ai !== bi) return ai - bi;
    return a.sceneId.localeCompare(b.sceneId);
  });

  const parts = ['Good for One Use', 'Working Manuscript', `Updated: ${new Date().toISOString()}`, ''];
  for (const { file, sceneId } of sceneFiles) {
    const fullPath = assertInsideProject(projectRoot, path.join(scenesDir, file));
    const prose = stripSceneHeader(fs.readFileSync(fullPath, 'utf8'));
    if (!prose) continue;
    parts.push('='.repeat(72), `SCENE ${sceneId}`, '='.repeat(72), '', prose, '');
  }

  const content = parts.join('\n').replace(/\n{4,}/g, '\n\n\n').trim() + '\n';
  const latestPath = assertInsideProject(projectRoot, path.join(workingDir, 'Good-for-One-Use-working-manuscript.txt'));
  const datedPath = assertInsideProject(projectRoot, path.join(workingDir, `Good-for-One-Use-working-manuscript.${timestamp}.txt`));
  atomicWriteFile(latestPath, content);
  atomicWriteFile(datedPath, content);
  return { latestPath, datedPath, sceneCount: sceneFiles.length };
}

function textSceneHeader(payload, version, timestamp) {
  const lines = [
    '---',
    `project: Good for One Use`,
    `scene_id: ${payload.scene_id || payload.sceneId || 'unknown'}`,
    `version: ${version}`,
    `saved_at: ${timestamp}`,
  ];
  if (payload.mode) lines.push(`mode: ${String(payload.mode).replace(/\n/g, ' ')}`);
  if (payload.model) lines.push(`model: ${String(payload.model).replace(/\n/g, ' ')}`);
  if (payload.source_hash) lines.push(`source_hash: ${payload.source_hash}`);
  lines.push('---', '');
  return lines.join('\n');
}

function normalizeScenePayload(payload) {
  if (!payload || typeof payload !== 'object') throw new Error('Scene payload is required.');
  const sceneId = payload.scene_id || payload.sceneId || payload.id;
  const output = payload.output ?? payload.rewritten_text ?? payload.text ?? payload.prose;
  if (!sceneId) throw new Error('scene_id is required.');
  if (typeof output !== 'string' || !output.trim()) throw new Error('Scene output text is required.');
  return { ...payload, scene_id: String(sceneId), output };
}

function saveSceneToProject(payload) {
  const projectRoot = getProjectRootOrThrow();
  const data = normalizeScenePayload(payload);
  const sceneSlug = safeSegment(data.scene_id, 'scene');
  const timestamp = nowStamp();
  const versionsDir = assertInsideProject(projectRoot, path.join(projectRoot, 'manuscript', 'rewritten-scenes', 'versions'));
  const version = String(nextVersionNumber(versionsDir, sceneSlug)).padStart(3, '0');

  const txtFilename = `${sceneSlug}.v${version}.${timestamp}.txt`;
  const jsonFilename = `${sceneSlug}.v${version}.${timestamp}.json`;
  const txtPath = assertInsideProject(projectRoot, path.join(versionsDir, txtFilename));
  const latestTxtPath = assertInsideProject(projectRoot, path.join(projectRoot, 'manuscript', 'rewritten-scenes', `${sceneSlug}.txt`));
  const backupPath = assertInsideProject(projectRoot, path.join(projectRoot, 'backups', 'scenes', jsonFilename));
  const indexPath = assertInsideProject(projectRoot, path.join(projectRoot, 'manuscript', 'rewritten-scenes', `${sceneSlug}.index.json`));

  const record = {
    schema_version: 1,
    project: 'Good for One Use',
    project_slug: 'gfou',
    scene_id: data.scene_id,
    version,
    saved_at: new Date().toISOString(),
    mode: data.mode || null,
    model: data.model || null,
    token_usage: data.token_usage || data.tokens_used || null,
    source_hash: data.source_hash || null,
    source_excerpt: data.source_excerpt || data.input_excerpt || null,
    output: data.output,
    metadata: data.metadata || {},
    files: {
      text: path.relative(projectRoot, txtPath),
      latest_text: path.relative(projectRoot, latestTxtPath),
      backup_json: path.relative(projectRoot, backupPath),
      index: path.relative(projectRoot, indexPath),
    },
  };

  atomicWriteFile(txtPath, textSceneHeader(record, version, record.saved_at) + data.output.trim() + '\n');
  atomicWriteFile(latestTxtPath, textSceneHeader(record, version, record.saved_at) + data.output.trim() + '\n');
  atomicWriteFile(backupPath, JSON.stringify(record, null, 2));

  let index = { scene_id: data.scene_id, latest_version: null, versions: [] };
  try {
    index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (!Array.isArray(index.versions)) index.versions = [];
  } catch (_) {}
  index.scene_id = data.scene_id;
  index.latest_version = version;
  index.updated_at = record.saved_at;
  index.versions.push({
    version,
    saved_at: record.saved_at,
    mode: record.mode,
    model: record.model,
    text: record.files.text,
    latest_text: record.files.latest_text,
    backup_json: record.files.backup_json,
  });
  atomicWriteFile(indexPath, JSON.stringify(index, null, 2));

  const working = buildWorkingManuscript(projectRoot);

  return {
    ok: true,
    projectRoot,
    scene_id: data.scene_id,
    version,
    saved_at: record.saved_at,
    textPath: txtPath,
    latestTextPath: latestTxtPath,
    backupPath,
    indexPath,
    workingManuscriptPath: working.latestPath,
    workingManuscriptVersionPath: working.datedPath,
    workingManuscriptSceneCount: working.sceneCount,
    relative: {
      ...record.files,
      working_manuscript: path.relative(projectRoot, working.latestPath),
      working_manuscript_version: path.relative(projectRoot, working.datedPath),
    },
  };
}

function saveSessionToProject(payload) {
  const projectRoot = getProjectRootOrThrow();
  const timestamp = nowStamp();
  const sessionId = safeSegment(payload?.session_id || payload?.sessionId || `session-${timestamp}`, 'session');
  const record = {
    schema_version: 1,
    project: 'Good for One Use',
    project_slug: 'gfou',
    session_id: sessionId,
    saved_at: new Date().toISOString(),
    completed_at: payload?.completed_at || new Date().toISOString(),
    scenes: payload?.scenes || [],
    outputs: payload?.outputs || {},
    metadata: payload?.metadata || {},
  };

  const filename = `${sessionId}.${timestamp}.json`;
  const sessionPath = assertInsideProject(projectRoot, path.join(projectRoot, 'sessions', filename));
  const backupPath = assertInsideProject(projectRoot, path.join(projectRoot, 'backups', 'sessions', filename));
  atomicWriteFile(sessionPath, JSON.stringify(record, null, 2));
  atomicWriteFile(backupPath, JSON.stringify(record, null, 2));

  return {
    ok: true,
    projectRoot,
    session_id: sessionId,
    saved_at: record.saved_at,
    sessionPath,
    backupPath,
    relative: {
      session: path.relative(projectRoot, sessionPath),
      backup_json: path.relative(projectRoot, backupPath),
    },
  };
}

async function exportSessionJson(payload) {
  const projectRoot = getProjectRootOrThrow();
  const timestamp = nowStamp();
  const sessionId = safeSegment(payload?.session_id || payload?.sessionId || `session-${timestamp}`, 'session');
  const defaultPath = path.join(projectRoot, 'exports', `${sessionId}.${timestamp}.json`);
  const { canceled, filePath } = await dialog.showSaveDialog({
    title: 'Export GFOU session JSON',
    defaultPath,
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };
  const record = {
    schema_version: 1,
    project: 'Good for One Use',
    project_slug: 'gfou',
    exported_at: new Date().toISOString(),
    session_id: sessionId,
    payload: payload || {},
  };
  atomicWriteFile(path.resolve(filePath), JSON.stringify(record, null, 2));
  return { ok: true, exportPath: path.resolve(filePath) };
}

function listProjectScenes() {
  const projectRoot = getProjectRootOrThrow();
  const dir = path.join(projectRoot, 'manuscript', 'rewritten-scenes');
  const scenes = [];
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.index.json')) continue;
    try {
      scenes.push(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
    } catch (_) {}
  }
  scenes.sort((a, b) => String(a.scene_id).localeCompare(String(b.scene_id)));
  return { ok: true, projectRoot, scenes };
}



// GFOU Knowledge + Source Loading + Truncation-Safe Generation
function readTextIfExists(filePath) {
  try { if (fs.existsSync(filePath)) return fs.readFileSync(filePath, 'utf8'); } catch (_) {}
  return '';
}
function readKnowledgeFile(projectRoot, relativeNoExt) {
  return readTextIfExists(path.join(projectRoot, 'knowledge', relativeNoExt + '.txt')) || readTextIfExists(path.join(projectRoot, 'knowledge', relativeNoExt + '.md'));
}
function stripCompletionMarkers(text) {
  return String(text || '').replace(/<<<GFOU_SCENE_COMPLETE>>>/g, '').replace(/<<<GFOU_CONTINUE_NEEDED>>>/g, '').trim();
}
function getOutputText(response) {
  if (!response) return '';
  if (typeof response.output_text === 'string') return response.output_text;
  try { return (response.output || []).flatMap(item => item.content || []).map(part => part.text || '').join('\n').trim(); }
  catch (_) { return ''; }
}
function getSourceReference(projectRoot) {
  const sourceDir = path.join(projectRoot, 'manuscript', 'source');
  return {
    sceneReferenceText: readTextIfExists(path.join(sourceDir, 'scene_starter_prompts_reference.txt')),
    manuscriptText: readTextIfExists(path.join(sourceDir, 'manuscript.txt')),
  };
}
function extractSceneBlock(sceneReferenceText, sceneId) {
  const id = String(sceneId || '').trim();
  if (!id || !sceneReferenceText) return '';
  const marker = new RegExp('SCENE:\s*' + escapeRegExp(id) + '\b', 'i');
  const found = marker.exec(sceneReferenceText);
  if (!found) return '';
  const start = found.index;
  const rest = sceneReferenceText.slice(start + found[0].length);
  const next = /\n[-=]{10,}[\s\S]{0,260}?SCENE:\s*[A-Z0-9-]+\b/i.exec(rest);
  const end = next ? start + found[0].length + next.index : sceneReferenceText.length;
  return sceneReferenceText.slice(start, end).trim();
}
function listSourceSceneIds(projectRoot) {
  const { sceneReferenceText } = getSourceReference(projectRoot);
  const ids = [];
  const seen = new Set();
  const re = /SCENE:\s*([A-Z0-9-]+)\b/g;
  let m;
  while ((m = re.exec(sceneReferenceText))) {
    if (!seen.has(m[1])) { seen.add(m[1]); ids.push(m[1]); }
  }
  return ids;
}
function buildCodexPrompt(projectRoot, { sceneId, mode, sourceOverride = '' }) {
  const source = getSourceReference(projectRoot);
  const sceneBlock = sourceOverride || extractSceneBlock(source.sceneReferenceText, sceneId);
  const fileOrder = [
    ['core/system_rules', 'SYSTEM RULES'],
    ['core/narrative_canon', 'NARRATIVE CANON'],
    ['core/transformation_rules', 'TRANSFORMATION RULES'],
    ['core/token_strategy', 'TOKEN STRATEGY'],
    ['context/scene_architecture', 'SCENE ARCHITECTURE'],
    ['context/motif_rules', 'MOTIF RULES'],
    ['context/echo_rules', 'ECHO RULES'],
    ['context/cup_arc', 'CUP ARC'],
    ['roles/rewrite_engine', 'REWRITE ENGINE ROLE'],
    ['wrappers/scene_rewrite_wrapper', 'SCENE REWRITE WRAPPER'],
    ['safeguards/anti_drift', 'ANTI-DRIFT'],
    ['safeguards/truncation_control', 'TRUNCATION CONTROL'],
    ['safeguards/continuity_lock', 'CONTINUITY LOCK'],
  ];
  const knowledge = fileOrder.map(([rel, label]) => {
    const content = readKnowledgeFile(projectRoot, rel).trim();
    return content ? '\n\n## ' + label + '\n' + content : '';
  }).join('');
  return knowledge + `\n\n## ACTIVE REWRITE MODE\n${mode || 'heavy_transform'}\n\n## ACTIVE SCENE\n${sceneId}\n\n## SCENE SOURCE / STARTER PROMPT\n${sceneBlock || '[No scene block found. Use manuscript source only if provided.]'}\n\n## OUTPUT CONTRACT\n- Output only the rewritten scene prose.\n- Do not include analysis, notes, markdown headings, or explanation.\n- Preserve Good for One Use / gfou naming.\n- If the scene is fully complete, end with exactly: <<<GFOU_SCENE_COMPLETE>>>\n- If you are running out of space and need continuation, stop at a clean sentence boundary and end with exactly: <<<GFOU_CONTINUE_NEEDED>>>\n\n## TASK\nRewrite the selected scene according to the knowledge system, scene source, rewrite mode, and output contract.`;
}
async function callOpenAIWithEnv(input) {
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is missing from .env');
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const model = process.env.OPENAI_MODEL || 'gpt-5.3';
  const temperature = parseFloat(process.env.TEMPERATURE || '0.7');
  const maxTokens = parseInt(process.env.MAX_OUTPUT_TOKENS || '6000', 10);
  const response = await openai.responses.create({ model, input, temperature, max_output_tokens: maxTokens });
  return getOutputText(response);
}
async function generateSceneWithContinuation(payload = {}) {
  const projectRoot = getProjectRootOrThrow();
  const sceneId = payload.sceneId || payload.scene_id || 'NEW-2';
  const mode = payload.mode || 'heavy_transform';
  const maxPasses = Math.max(1, parseInt(process.env.CONTINUATION_MAX_PASSES || '3', 10));
  let prompt = buildCodexPrompt(projectRoot, { sceneId, mode, sourceOverride: payload.sourceOverride || '' });
  let combined = '';
  const passes = [];
  let completed = false;
  for (let pass = 1; pass <= maxPasses; pass++) {
    const raw = await callOpenAIWithEnv(prompt);
    const wantsContinue = raw.includes('<<<GFOU_CONTINUE_NEEDED>>>');
    const hasComplete = raw.includes('<<<GFOU_SCENE_COMPLETE>>>');
    const clean = stripCompletionMarkers(raw);
    combined = [combined.trim(), clean].filter(Boolean).join(pass === 1 ? '' : '\n');
    passes.push({ pass, chars: clean.length, wants_continue: wantsContinue, completed: hasComplete });
    completed = hasComplete && !wantsContinue;
    if (completed) break;
    const tail = combined.slice(-2200);
    prompt = `You are continuing a rewritten scene for Good for One Use.\n\nContinue from the exact last sentence. Do not restart. Do not summarize. Do not repeat already-written prose. Maintain all scene rules, canon, tone, register, and continuity.\n\nPreviously generated ending/context:\n${tail}\n\nContinue the scene. If fully complete, end with <<<GFOU_SCENE_COMPLETE>>>. If more continuation is needed, end with <<<GFOU_CONTINUE_NEEDED>>>.`;
  }
  return { ok: true, scene_id: sceneId, mode, completed, passes, continuation_used: passes.length > 1, text: combined.trim() };
}

function setupProjectHandlers() {
  ipcMain.handle('gfou:project:get', () => {
    const config = readProjectConfig();
    return { ok: true, ...config, exists: !!(config.rootDir && fs.existsSync(config.rootDir)) };
  });

  ipcMain.handle('gfou:project:select', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose or create your Good for One Use project folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true };
    const rootDir = ensureProjectRoot(result.filePaths[0]);
    const config = writeProjectConfig({ rootDir, selected_at: new Date().toISOString(), schema_version: 1 });
    return { ok: true, ...config };
  });

  ipcMain.handle('gfou:project:init', (_e, rootDir) => {
    const resolved = ensureProjectRoot(rootDir);
    const config = writeProjectConfig({ rootDir: resolved, selected_at: new Date().toISOString(), schema_version: 1 });
    return { ok: true, ...config };
  });

  ipcMain.handle('gfou:project:reveal', (_e, relativePath = '') => {
    const { shell } = require('electron');
    const projectRoot = getProjectRootOrThrow();
    const target = assertInsideProject(projectRoot, path.join(projectRoot, relativePath || ''));
    shell.openPath(target);
    return { ok: true, path: target };
  });

  ipcMain.handle('gfou:scene:save', (_e, payload) => saveSceneToProject(payload));
  ipcMain.handle('gfou:session:save', (_e, payload) => saveSessionToProject(payload));
  ipcMain.handle('gfou:session:export', (_e, payload) => exportSessionJson(payload));
  ipcMain.handle('gfou:scenes:list', () => listProjectScenes());
  ipcMain.handle('gfou:source:scenes', () => {
    const projectRoot = getProjectRootOrThrow();
    return { ok: true, projectRoot, scenes: listSourceSceneIds(projectRoot) };
  });
  ipcMain.handle('gfou:source:scene', (_e, sceneId) => {
    const projectRoot = getProjectRootOrThrow();
    const { sceneReferenceText } = getSourceReference(projectRoot);
    return { ok: true, projectRoot, sceneId, text: extractSceneBlock(sceneReferenceText, sceneId) };
  });
  ipcMain.handle('gfou:rewrite:generate', async (_e, payload) => generateSceneWithContinuation(payload || {}));
}


function setupStorageHandlers() {
  ipcMain.handle('storage:get', (_e, key) => {
    try {
      const value = fs.readFileSync(keyToPath(key), 'utf8');
      return { key, value };
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  });

  ipcMain.handle('storage:set', (_e, key, value) => {
    const filePath = keyToPath(key);
    const tmpPath  = filePath + '.tmp';
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    try {
      fs.writeFileSync(tmpPath, str, 'utf8');
      fs.renameSync(tmpPath, filePath);
      return { key, value: str };
    } catch (e) {
      console.error('[storage:set] write failed:', key, e.message);
      return { key, error: e.message };
    }
  });

  ipcMain.handle('storage:delete', (_e, key) => {
    try { fs.unlinkSync(keyToPath(key)); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    return { key, deleted: true };
  });

  ipcMain.handle('storage:list', (_e, prefix) => {
    const pfx = prefix || '';
    const keys = [];

    // Determine which subdirs are relevant for this prefix
    const prefixDirMap = [
      ['stored:',      'stored'],
      ['rc:',          'rc'],
      ['t2r:',         't2r'],
      ['oracle_hist_', 'oracle_hist'],
    ];

    const dirsToScan = new Set();
    let namespacedMatch = false;
    for (const [p, d] of prefixDirMap) {
      if (!pfx || pfx.startsWith(p) || p.startsWith(pfx)) {
        dirsToScan.add(d);
        if (pfx.startsWith(p)) namespacedMatch = true;
      }
    }
    if (!namespacedMatch) dirsToScan.add('flat');

    for (const dir of dirsToScan) {
      try {
        const files = fs.readdirSync(path.join(DATA_DIR, dir));
        for (const file of files) {
          if (!file.endsWith('.json') || file.endsWith('.tmp.json')) continue;
          const key = pathToKey(dir, file);
          if (!pfx || key.startsWith(pfx)) keys.push(key);
        }
      } catch (_) { /* dir may not exist yet */ }
    }

    return { keys };
  });

  ipcMain.handle('file:save', (_e, { filename, content }) => {
    let subdir = null;
    for (const [pattern, dir] of FILE_ROUTES) {
      if (pattern.test(filename)) { subdir = dir; break; }
    }
    if (!subdir) return { saved: false };
    const dir = path.join(GFOU_DIR, subdir);
    try {
      fs.mkdirSync(dir, { recursive: true });
      const filePath = path.join(dir, filename);
      fs.writeFileSync(filePath, content, 'utf8');
      return { saved: true, path: filePath };
    } catch (e) {
      console.error('[file:save] write failed:', filename, e.message);
      return { saved: false, error: e.message };
    }
  });

  // API proxy for production (dev uses Vite proxy)
  ipcMain.handle('api:call', async (_e, { apiKey, body }) => {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        'x-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    const text = await resp.text();
    return { ok: resp.ok, status: resp.status, text };
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#111111',
  });

  if (!app.isPackaged) {
    win.loadURL('http://localhost:3001');
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Bypass web-level beforeunload (silently blocks close in Electron) and
  // show a native confirmation dialog instead.
  win.on('close', (e) => {
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      buttons: ['Cancel', 'Quit'],
      defaultId: 1,
      cancelId: 0,
      title: 'Quit Good for One Use?',
      message: 'Any unsaved rewrite outputs will be lost.',
    });
    if (choice === 1) win.destroy();
  });
}

app.whenReady().then(() => {
  ensureDirs();
  setupStorageHandlers();
  setupProjectHandlers();
  createWindow();

  // Cmd+R — reload, Cmd+Shift+R — hard reload
  globalShortcut.register('CommandOrControl+R', () => {
    const win = BrowserWindow.getFocusedWindow();
    if (win) win.webContents.reload();
  });
  globalShortcut.register('CommandOrControl+Shift+R', () => {
    const win = BrowserWindow.getFocusedWindow();
    if (win) win.webContents.reloadIgnoringCache();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
