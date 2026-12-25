/**
 * Acoustic measurement tool — regenerates `bench/fixtures/acoustic.json`.
 *
 * Usage (requires ffmpeg on PATH):
 *   node --experimental-strip-types bench/tools/measureAcoustic.ts
 *
 * What it does, per bundled recording:
 *   1. ffmpeg decodes the MP3 to 16 kHz mono float32 PCM.
 *   2. The PCM is cut into 4096-sample (256 ms) frames.
 *   3. Every frame goes through the project's OWN analyzer
 *      (`frontend/src/lib/acousticAnalyzer.ts`) — no re-implementation.
 *   4. Near-silent frames (rms < 0.02) are dropped so a pause between words
 *      cannot dominate the statistic.
 *
 * A second, deliberately degraded pass decodes each file through an 8 kHz
 * G.711 A-law telephony codec to measure how much the acoustic score moves
 * when the signal is band-limited the way a real phone call is.
 *
 * The generated JSON is committed so `npm run benchmark` works without ffmpeg.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { analyzeAcousticChunk } from '../../frontend/src/lib/acousticAnalyzer.ts';

const AUDIO_DIR = resolve(process.cwd(), 'frontend/public/audio');
const OUT_FILE = resolve(process.cwd(), 'bench/fixtures/acoustic.json');
const FRAME = 4096; // 256 ms @ 16 kHz
const RMS_FLOOR = 0.02;

interface FrameStats {
  frames: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  p10: number;
  p90: number;
  zcrStability: number;
  spectralFlatness: number;
  highFreqRolloff: number;
  pitchJitterRisk: number;
  silenceStepRisk: number;
  rmsLevel: number;
}

function readF32(path: string): Float32Array {
  const buf = readFileSync(path);
  const out = new Float32Array(buf.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = buf.readFloatLE(i * 4);
  return out;
}

function decodeToF32(file: string, out: string, extraArgs: string[] = []): void {
  execFileSync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, ...extraArgs, '-f', 'f32le', '-acodec', 'pcm_f32le', '-ar', '16000', '-ac', '1', out],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
}

function analyse(pcm: Float32Array): FrameStats {
  const scores: number[] = [];
  let zcr = 0;
  let flat = 0;
  let roll = 0;
  let jitter = 0;
  let step = 0;
  let rms = 0;
  let n = 0;

  for (let off = 0; off + FRAME <= pcm.length; off += FRAME) {
    const frame = pcm.subarray(off, off + FRAME);
    const m = analyzeAcousticChunk(frame);
    if (m.rmsLevel < RMS_FLOOR) continue;
    scores.push(m.score);
    zcr += m.zcrStability;
    flat += m.spectralFlatness;
    roll += m.highFreqRolloff;
    jitter += m.pitchJitterRisk;
    step += m.silenceStepRisk;
    rms += m.rmsLevel;
    n += 1;
  }

  const sorted = [...scores].sort((a, b) => a - b);
  const pick = (p: number): number =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
  const mean = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const median =
    sorted.length % 2 === 0 && sorted.length > 0
      ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
      : sorted[(sorted.length - 1) / 2] ?? 0;

  return {
    frames: n,
    mean: round(mean),
    median: round(median),
    min: round(sorted[0] ?? 0),
    max: round(sorted[sorted.length - 1] ?? 0),
    p10: round(pick(0.1)),
    p90: round(pick(0.9)),
    zcrStability: round(zcr / (n || 1)),
    spectralFlatness: round(flat / (n || 1)),
    highFreqRolloff: round(roll / (n || 1)),
    pitchJitterRisk: round(jitter / (n || 1)),
    silenceStepRisk: round(step / (n || 1)),
    rmsLevel: round(rms / (n || 1)),
  };
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const tmp = mkdtempSync(join(tmpdir(), 'adamant-acoustic-'));
const files = readdirSync(AUDIO_DIR).filter((f) => f.endsWith('.mp3')).sort();
const results: Record<string, unknown> = {};

try {
  for (const file of files) {
    const src = join(AUDIO_DIR, file);
    const plain = join(tmp, `${file}.plain.f32`);
    const degraded = join(tmp, `${file}.degraded.f32`);
    const degradedSrc = join(tmp, `${file}.alaw.wav`);

    decodeToF32(src, plain);
    // 8 kHz mono G.711 A-law — the codec a real phone call actually uses.
    execFileSync(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-ar', '8000', '-ac', '1', '-c:a', 'pcm_alaw', degradedSrc],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    decodeToF32(degradedSrc, degraded);

    const original = analyse(readF32(plain));
    const telephony = analyse(readF32(degraded));
    results[file] = {
      original,
      telephony8kAlaw: telephony,
      deltaMean: round(telephony.mean - original.mean),
    };
    console.log(
      `${file.padEnd(24)} original mean=${String(original.mean).padStart(6)}  8k-alaw mean=${String(telephony.mean).padStart(6)}  delta=${(telephony.mean - original.mean).toFixed(1)}`,
    );
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const payload = {
  generatedBy: 'bench/tools/measureAcoustic.ts',
  method:
    'ffmpeg decode to 16 kHz mono f32le, 4096-sample frames, analyzeAcousticChunk from frontend/src/lib/acousticAnalyzer.ts, frames with rmsLevel < 0.02 dropped',
  frameSamples: FRAME,
  rmsFloor: RMS_FLOOR,
  files: results,
};

writeFileSync(OUT_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
console.log(`\nWrote ${OUT_FILE}`);
