/**
 * Structural & security-hygiene verification runner for Adamant.
 * Algorithmic & Worker tests live in `tests/core.test.ts` (run via `npm test`)
 * so nothing duplicates or drifts from the production modules.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const requiredFiles = [
  '.gitignore',
  'README.md',
  'docs/PRD.md',
  'docs/DESIGN_SYSTEM.md',
  'docs/DATABASE.md',
  'docs/SECURITY.md',
  'docs/CODE_STYLE.md',
  'docs/TESTING.md',
  'docs/AGENTS.md',
  'docs/ARCHITECTURE.md',
  'worker/src/index.ts',
  'worker/wrangler.toml',
  'frontend/src/App.tsx',
  'frontend/src/components/Oscilloscope.tsx',
  'frontend/src/components/MonitorTab.tsx',
  'frontend/src/components/PrivacyTab.tsx',
  'frontend/src/components/VaultTab.tsx',
  'frontend/src/components/AuthPage.tsx',
  'frontend/src/components/ProfilePage.tsx',
  'frontend/src/lib/redactedText.tsx',
  'frontend/src/lib/piiScrubber.ts',
  'frontend/src/lib/acousticAnalyzer.ts',
  'frontend/src/lib/bayesianRiskEngine.ts',
  'frontend/src/lib/liveTranscriber.ts',
  'frontend/src/lib/localPreFilter.ts',
  'frontend/src/lib/fusionEngine.ts',
  'frontend/src/lib/scenarios.ts',
  'tests/core.test.ts',
];

for (const rel of requiredFiles) {
  const full = path.join(root, rel);
  assert.ok(fs.existsSync(full), `Missing required file: ${rel}`);
  assert.ok(fs.statSync(full).size > 80, `File unexpectedly small: ${rel}`);
}

const workerSrc = fs.readFileSync(path.join(root, 'worker/src/index.ts'), 'utf8');
assert.ok(workerSrc.includes('gemini-3.5-flash-lite'), 'Worker must default to gemini-3.5-flash-lite');
assert.ok(workerSrc.includes('checkRateLimit'), 'Worker must enforce per-IP rate limiting');
assert.ok(workerSrc.includes('sha256Hex'), 'Worker must support SHA-256 redacted edge caching');
assert.ok(workerSrc.includes('detectPromptInjection'), 'Worker must detect spoken prompt injection');
assert.ok(!workerSrc.includes('console.log(body'), 'Worker must never log raw transcript payloads');

const wranglerToml = fs.readFileSync(path.join(root, 'worker/wrangler.toml'), 'utf8');
assert.ok(!wranglerToml.includes('ALLOWED_ORIGIN = "*"'), 'Worker ALLOWED_ORIGIN must not be wildcard "*"');

const appSrc = fs.readFileSync(path.join(root, 'frontend/src/App.tsx'), 'utf8');
assert.ok(!appSrc.includes('priorContextSummary: transcriptRef.current'), 'App must never send un-redacted priorContextSummary');

console.log('ALL ADAMANT STRUCTURAL & SECURITY INVARIANT CHECKS PASSED (100%)');
