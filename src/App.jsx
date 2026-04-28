import React, { useEffect, useMemo, useState } from "react";

const fallbackScenes = ["NEW-4", "PROLOGUE", "PROLOGUE-B", "NEW-1A", "NEW-1B", "NEW-2", "1-A", "1-B", "1-C", "1-D", "1-E"];

const modes = [
  { value: "polish", label: "Polish" },
  { value: "moderate", label: "Moderate" },
  { value: "heavy_transform", label: "Heavy Transform" },
  { value: "full_transform", label: "Full Transform" },
];

function wordCount(value) {
  return String(value || "").trim().split(/\s+/).filter(Boolean).length;
}

export default function App() {
  const [project, setProject] = useState(null);
  const [sceneIds, setSceneIds] = useState(fallbackScenes);
  const [sceneId, setSceneId] = useState("NEW-2");
  const [mode, setMode] = useState("heavy_transform");
  const [sourceText, setSourceText] = useState("");
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState("Select your project folder to begin.");
  const [isBusy, setIsBusy] = useState(false);
  const [lastSave, setLastSave] = useState(null);
  const [generationMeta, setGenerationMeta] = useState(null);

  const canUseProject = Boolean(window.gfouProject);

  const outputStats = useMemo(() => ({
    words: wordCount(output),
    chars: output.length,
  }), [output]);

  async function refreshProject() {
    if (!canUseProject) return;
    try {
      const result = await window.gfouProject.get();
      setProject(result);
      if (result?.exists) {
        setStatus(`Project ready: ${result.rootDir}`);
        await loadSceneList();
      }
    } catch (err) {
      console.error(err);
      setStatus(`Project check failed: ${err.message}`);
    }
  }

  async function loadSceneList() {
    if (!canUseProject) return;
    try {
      const result = await window.gfouProject.listSourceScenes();
      if (result?.ok && Array.isArray(result.scenes) && result.scenes.length) {
        setSceneIds(result.scenes);
        if (!result.scenes.includes(sceneId)) setSceneId(result.scenes[0]);
      }
    } catch (err) {
      console.warn("Could not load scene IDs from source file:", err.message);
    }
  }

  async function loadSourceScene(id = sceneId) {
    if (!canUseProject) return;
    try {
      setStatus(`Loading source for ${id}...`);
      const result = await window.gfouProject.loadSourceScene(id);
      setSourceText(result?.text || "");
      setStatus(result?.text ? `Loaded source for ${id}.` : `No source block found for ${id}.`);
    } catch (err) {
      console.error(err);
      setSourceText("");
      setStatus(`Could not load source: ${err.message}`);
    }
  }

  useEffect(() => {
    refreshProject();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (project?.exists) loadSourceScene(sceneId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneId, project?.exists]);

  async function selectProjectFolder() {
    if (!canUseProject) {
      setStatus("Electron bridge unavailable. Run with npm run electron.");
      return;
    }
    try {
      const result = await window.gfouProject.selectFolder();
      if (result?.ok) {
        setProject(result);
        setStatus(`Project selected: ${result.rootDir}`);
        await loadSceneList();
        await loadSourceScene(sceneId);
      } else {
        setStatus("Project selection cancelled.");
      }
    } catch (err) {
      console.error(err);
      setStatus(`Project selection failed: ${err.message}`);
    }
  }

  async function openProjectFolder() {
    try {
      await window.gfouProject.reveal("");
    } catch (err) {
      console.error(err);
      setStatus(`Could not open project folder: ${err.message}`);
    }
  }

  async function rewriteScene() {
    if (!project?.exists) {
      setStatus("Select your project folder first.");
      return;
    }
    setIsBusy(true);
    setOutput("");
    setLastSave(null);
    setGenerationMeta(null);
    try {
      setStatus(`Generating ${sceneId} with truncation-safe continuation...`);
      const generation = await window.gfouProject.generateRewrite({ sceneId, mode, sourceOverride: sourceText });
      if (!generation?.ok) throw new Error("Generation failed.");
      setOutput(generation.text || "");
      setGenerationMeta(generation);

      const passSummary = (generation.passes || []).map((p) => `pass ${p.pass}: ${p.chars} chars`).join(", ");
      setStatus(`Generated ${sceneId}. ${generation.completed ? "Complete" : "Stopped after max continuation passes"}. ${passSummary}`);

      setStatus(`Saving ${sceneId} and updating working manuscript...`);
      const save = await window.gfouProject.saveScene({
        sceneId,
        mode,
        output: generation.text || "",
        metadata: {
          continuation_used: generation.continuation_used,
          completed: generation.completed,
          passes: generation.passes,
        },
      });
      setLastSave(save);
      setStatus(`Saved ${sceneId} v${save.version}. Working manuscript updated.`);
    } catch (err) {
      console.error(err);
      setStatus(`Rewrite failed: ${err.message}`);
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <main style={{ minHeight: "100vh", background: "#111", color: "#f4efe8", padding: 24, fontFamily: "Inter, system-ui, -apple-system, BlinkMacSystemFont, sans-serif" }}>
      <section style={{ maxWidth: 1500, margin: "0 auto" }}>
        <header style={{ display: "flex", justifyContent: "space-between", gap: 16, alignItems: "flex-start", marginBottom: 20 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 32 }}>Good for One Use</h1>
            <p style={{ margin: "6px 0 0", color: "#c9bfb3" }}>Local rewrite workstation with source auto-load and truncation-safe continuation.</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
            <button onClick={selectProjectFolder} disabled={isBusy} style={buttonStyle}>Select Project Folder</button>
            <button onClick={openProjectFolder} disabled={isBusy || !project?.exists} style={buttonStyle}>Open Project Folder</button>
          </div>
        </header>

        <section style={panelStyle}>
          <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 260px) minmax(180px, 260px) 1fr", gap: 12, alignItems: "end" }}>
            <label style={labelStyle}>Scene
              <select value={sceneId} onChange={(e) => setSceneId(e.target.value)} disabled={isBusy} style={selectStyle}>
                {sceneIds.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>

            <label style={labelStyle}>Rewrite mode
              <select value={mode} onChange={(e) => setMode(e.target.value)} disabled={isBusy} style={selectStyle}>
                {modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button onClick={() => loadSourceScene(sceneId)} disabled={isBusy || !project?.exists} style={buttonStyle}>Reload Source</button>
              <button onClick={rewriteScene} disabled={isBusy || !project?.exists} style={{ ...buttonStyle, background: "#f4efe8", color: "#111" }}>
                {isBusy ? "Working..." : "Rewrite Scene"}
              </button>
            </div>
          </div>

          <div style={{ marginTop: 14, padding: 12, borderRadius: 12, background: "#1a1a1a", border: "1px solid #333", color: "#d9d0c5" }}>
            <strong>Status:</strong> {status}
            {generationMeta && (
              <div style={{ marginTop: 8, fontSize: 13 }}>
                Continuation used: <strong>{generationMeta.continuation_used ? "yes" : "no"}</strong> · Complete: <strong>{generationMeta.completed ? "yes" : "not confirmed"}</strong> · Output: <strong>{outputStats.words}</strong> words
              </div>
            )}
            {lastSave?.ok && (
              <div style={{ marginTop: 8, fontSize: 13 }}>
                Saved files: latest scene, versioned scene, JSON backup, and working manuscript snapshot.
              </div>
            )}
          </div>
        </section>

        <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginTop: 16 }}>
          <div style={panelStyle}>
            <h2 style={h2Style}>Original / Source Scene</h2>
            <textarea value={sourceText} onChange={(e) => setSourceText(e.target.value)} spellCheck={false} style={textareaStyle} />
          </div>
          <div style={panelStyle}>
            <h2 style={h2Style}>Rewritten Output</h2>
            <textarea value={output} onChange={(e) => setOutput(e.target.value)} spellCheck={false} style={textareaStyle} />
          </div>
        </section>
      </section>
    </main>
  );
}

const panelStyle = { background: "#171717", border: "1px solid #2d2d2d", borderRadius: 18, padding: 16, boxShadow: "0 12px 40px rgba(0,0,0,0.22)" };
const buttonStyle = { border: "1px solid #4a4a4a", background: "#242424", color: "#f4efe8", borderRadius: 12, padding: "10px 14px", cursor: "pointer", fontWeight: 650 };
const labelStyle = { display: "grid", gap: 6, color: "#c9bfb3", fontSize: 13, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em" };
const selectStyle = { width: "100%", borderRadius: 12, border: "1px solid #444", background: "#101010", color: "#f4efe8", padding: "10px 12px", fontSize: 15 };
const h2Style = { margin: "0 0 10px", fontSize: 18 };
const textareaStyle = { width: "100%", height: "62vh", resize: "vertical", borderRadius: 14, border: "1px solid #333", background: "#0d0d0d", color: "#f4efe8", padding: 14, lineHeight: 1.55, fontSize: 14, boxSizing: "border-box" };
