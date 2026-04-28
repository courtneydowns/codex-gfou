import React, { useState } from "react";
import { buildPrompt } from "./promptBuilder";

export default function App() {
  const [sceneId, setSceneId] = useState("NEW-2");
  const [mode, setMode] = useState("heavy_transform");
  const [output, setOutput] = useState("");
  const [status, setStatus] = useState("Idle");

  const handleRewrite = async () => {
    try {
      setStatus("Building prompt...");

      const prompt = buildPrompt({ sceneId, mode });

      setStatus("Generating...");

      const result = await window.gfouProject.generate({ prompt });

      setOutput(result);

      setStatus("Saving...");

      await window.gfouProject.saveScene({
        sceneId,
        content: result,
      });

      setStatus("✓ Scene saved + manuscript updated");
    } catch (err) {
      console.error(err);
      setStatus("Error");
    }
  };

  return (
    <div style={{ padding: 20 }}>
      <h1>Good for One Use</h1>

      <div>
        <select value={sceneId} onChange={(e) => setSceneId(e.target.value)}>
          <option>NEW-2</option>
          <option>1-A</option>
          <option>1-B</option>
        </select>

        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          <option value="polish">Polish</option>
          <option value="moderate">Moderate</option>
          <option value="heavy_transform">Heavy</option>
          <option value="full_transform">Full</option>
        </select>

        <button onClick={handleRewrite}>Rewrite</button>
      </div>

      <div style={{ marginTop: 10 }}>
        <strong>Status:</strong> {status}
      </div>

      <textarea
        style={{ width: "100%", height: 400, marginTop: 10 }}
        value={output}
        readOnly
      />
    </div>
  );
}