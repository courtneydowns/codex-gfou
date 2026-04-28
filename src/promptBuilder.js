import fs from "fs";
import path from "path";

const ROOT = process.cwd();

function read(filePath) {
  return fs.readFileSync(path.join(ROOT, filePath), "utf-8");
}

export function buildPrompt({ sceneId, mode }) {
  // CORE
  const system = read("knowledge/core/system_rules.txt");
  const canon = read("knowledge/core/narrative_canon.txt");
  const transform = read("knowledge/core/transformation_rules.txt");
  const tokens = read("knowledge/core/token_strategy.txt");

  // ROLE + WRAPPER
  const role = read("knowledge/roles/rewrite_engine.txt");
  const wrapper = read("knowledge/wrappers/scene_rewrite_wrapper.txt");

  // SAFEGUARDS
  const antiDrift = read("knowledge/safeguards/anti_drift.txt");
  const truncation = read("knowledge/safeguards/truncation_control.txt");

  // SCENE SOURCE
  const sceneFile = read("manuscript/source/scene_starter_prompts_reference.txt");

  return `
${system}

${canon}

${transform}

MODE: ${mode}

${tokens}

${role}

${wrapper}

${antiDrift}

${truncation}

SCENE ID: ${sceneId}

SCENE SOURCE:
${sceneFile}

TASK:
Rewrite the scene using the system above.
  `;
}