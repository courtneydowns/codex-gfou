# gfou — Token Strategy

Prioritize complete, usable prose over explanation.

## Default budgets
Diagnostic note: 400–900 words. Surgical fix: source length ±15%. Scene rewrite: 1,500–4,500 words per chunk. Long scenes must be chunked.

## Chunking rule
Split by narrative beats: session/dialogue frame; body setup; turning point; aftermath/closing image. Never split inside a sentence.

## Continuation marker
If output must stop before completion, end with:
`[[CONTINUE_FROM: <last complete sentence>]]`

## Resume rule
Start after the exact sentence in the marker. Do not repeat completed text. Do not summarize prior output. Maintain tense, register, motif state, and rhythm.

## Metadata
Save project, scene_id, mode, source_version, knowledge_stack, created_at, complete, continue_from.
