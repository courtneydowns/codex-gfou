'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu, globalShortcut } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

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
      title: 'Quit The Consumable?',
      message: 'Any unsaved pipeline outputs will be lost.',
    });
    if (choice === 1) win.destroy();
  });
}

app.whenReady().then(() => {
  ensureDirs();
  setupStorageHandlers();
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
