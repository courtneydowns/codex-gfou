// Renderer-side helper for App.jsx.
// Import or paste these functions into App.jsx wherever you handle completed rewrites.

export async function ensureGfouProjectFolder() {
  if (!window.gfouProject) {
    throw new Error('GFOU project API is only available inside the Electron app.');
  }
  const current = await window.gfouProject.get();
  if (current?.exists && current?.rootDir) return current;
  return await window.gfouProject.selectFolder();
}

export async function saveCompletedScene({
  sceneId,
  output,
  mode,
  model,
  tokenUsage,
  sourceExcerpt,
  metadata = {},
}) {
  await ensureGfouProjectFolder();
  return await window.gfouProject.saveScene({
    scene_id: sceneId,
    output,
    mode,
    model,
    token_usage: tokenUsage,
    source_excerpt: sourceExcerpt,
    metadata,
  });
}

export async function saveCompletedSession({
  sessionId,
  scenes = [],
  outputs = {},
  metadata = {},
}) {
  await ensureGfouProjectFolder();
  return await window.gfouProject.saveSession({
    session_id: sessionId,
    scenes,
    outputs,
    metadata,
  });
}

export async function exportCompletedSessionJson(payload) {
  await ensureGfouProjectFolder();
  return await window.gfouProject.exportSession(payload);
}

export async function listSavedScenes() {
  await ensureGfouProjectFolder();
  return await window.gfouProject.listScenes();
}
