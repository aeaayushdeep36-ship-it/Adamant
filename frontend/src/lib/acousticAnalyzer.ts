/**
 * Core ML Acoustic Artifact Analyzer & 10-Second Rolling RAM Ring Buffer.
 *
 * Extracts 5 real-time acoustic features directly from 16 kHz PCM browser RAM:
 * 1. Spectral Flatness (Wiener entropy) — synthetic vocoders smooth spectral floors
 * 2. ZCR Stability — unnatural frame-to-frame prosody regularity
 * 3. High-Frequency Rolloff (>4 kHz energy drop typical of neural TTS/telephony vocoders)
 * 4. Normalized Autocorrelation Pitch Jitter — real vocal folds show natural micro-jitter
 * 5. Silence-Boundary Energy Step — spliced/buffered TTS drops abruptly to zero noise floor
 *
 * When `frequencyBins` is not supplied (e.g. pre-playback WAV analysis or unit tests),
 * a 256-point Hann-windowed Radix-2 FFT is computed directly from `timeDomain` so all
 * 5 features are always grounded in real signal measurements.
 *
 * Raw audio stays strictly in browser RAM and is zero-filled on call end.
 */

export const SAMPLE_RATE = 16000;
export const BUFFER_SECONDS = 10;
export const RING_CAPACITY = SAMPLE_RATE * BUFFER_SECONDS;

export class AudioRingBuffer {
  private readonly buffer = new Float32Array(RING_CAPACITY);
  private writeIndex = 0;
  private filledSamples = 0;

  push(chunk: Float32Array): void {
    for (let i = 0; i < chunk.length; i += 1) {
      const s = Number.isFinite(chunk[i]) ? chunk[i] : 0;
      this.buffer[this.writeIndex] = s;
      this.writeIndex = (this.writeIndex + 1) % RING_CAPACITY;
    }
    this.filledSamples = Math.min(RING_CAPACITY, this.filledSamples + chunk.length);
  }

  getRecentSeconds(seconds: number): Float32Array {
    const count = Math.min(this.filledSamples, Math.max(0, Math.floor(seconds * SAMPLE_RATE)));
    const out = new Float32Array(count);
    const start = (this.writeIndex - count + RING_CAPACITY) % RING_CAPACITY;
    for (let i = 0; i < count; i += 1) {
      out[i] = this.buffer[(start + i) % RING_CAPACITY];
    }
    return out;
  }

  getFilledSeconds(): number {
    return Number((this.filledSamples / SAMPLE_RATE).toFixed(1));
  }

  wipe(): void {
    this.buffer.fill(0);
    this.writeIndex = 0;
    this.filledSamples = 0;
  }
}

export interface AcousticMetrics {
  score: number;             // 0–100 calibrated synthetic artifact score
  spectralFlatness: number;  // 0–1
  zcrStability: number;      // 0–1
  highFreqRolloff: number;   // 0–1
  pitchJitterRisk: number;   // 0–1 (1 = unnaturally uniform pitch period)
  silenceStepRisk: number;   // 0–1 (1 = abrupt synthetic noise-floor cutoff)
  rmsLevel: number;          // 0–1 signal loudness
  engine: 'webaudio-5f-dsp' | 'onnx-wav2vec2';
}

/**
 * Computes a 256-point Hann-windowed Radix-2 FFT magnitude spectrum (128 bins)
 * directly from time-domain PCM when AnalyserNode frequency bins are not provided.
 */
function computeSpectrumMagnitudes(timeDomain: Float32Array): Float32Array {
  const N = 256;
  const real = new Float32Array(N);
  const imag = new Float32Array(N);

  const offset = Math.max(0, timeDomain.length - N);
  const count = Math.min(N, timeDomain.length);
  for (let i = 0; i < count; i += 1) {
    const s = Number.isFinite(timeDomain[offset + i]) ? timeDomain[offset + i] : 0;
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
    real[i] = s * hann;
  }

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < N; i += 1) {
    let bit = N >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
    }
  }

  // Cooley-Tukey iterative FFT
  for (let len = 2; len <= N; len <<= 1) {
    const half = len >> 1;
    const angleStep = (-2 * Math.PI) / len;
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < half; k += 1) {
        const angle = angleStep * k;
        const cosA = Math.cos(angle);
        const sinA = Math.sin(angle);
        const idx1 = i + k;
        const idx2 = idx1 + half;
        const tre = real[idx2] * cosA - imag[idx2] * sinA;
        const tim = real[idx2] * sinA + imag[idx2] * cosA;
        real[idx2] = real[idx1] - tre;
        imag[idx2] = imag[idx1] - tim;
        real[idx1] += tre;
        imag[idx1] += tim;
      }
    }
  }

  const bins = new Float32Array(N / 2);
  for (let i = 0; i < bins.length; i += 1) {
    bins[i] = Math.hypot(real[i], imag[i]);
  }
  return bins;
}

/**
 * Estimates fundamental pitch period in samples using Normalized Autocorrelation (NACF)
 * with parabolic sub-sample interpolation over 75 Hz – 350 Hz.
 * Returns 0 if the frame is unvoiced (NACF < 0.45).
 */
function estimatePitchPeriodSamples(frame: Float32Array, sampleRate = SAMPLE_RATE): number {
  const minLag = Math.floor(sampleRate / 350);
  const maxLag = Math.min(Math.floor(sampleRate / 75), Math.floor(frame.length * 0.65));
  if (maxLag <= minLag + 1) return 0;

  let bestLag = 0;
  let bestNacf = -1;
  let prevNacf = 0;
  let bestPrevNacf = 0;
  let nextNacf = 0;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let cross = 0;
    let e0 = 0;
    let e1 = 0;
    const limit = frame.length - lag;
    for (let i = 0; i < limit; i += 1) {
      const a = frame[i];
      const b = frame[i + lag];
      cross += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    const denom = Math.sqrt(e0 * e1);
    const nacf = denom > 1e-9 ? cross / denom : 0;

    if (lag === bestLag + 1) {
      nextNacf = nacf;
    }
    if (nacf > bestNacf) {
      bestNacf = nacf;
      bestLag = lag;
      bestPrevNacf = prevNacf;
      nextNacf = nacf;
    }
    prevNacf = nacf;
  }

  // Reject unvoiced / noisy frames
  if (bestNacf < 0.45 || bestLag === 0) return 0;

  // Parabolic interpolation for sub-sample precision
  const denom = bestPrevNacf - 2 * bestNacf + nextNacf;
  if (Math.abs(denom) > 1e-6) {
    const delta = 0.5 * (bestPrevNacf - nextNacf) / denom;
    if (Math.abs(delta) < 1) {
      return bestLag + delta;
    }
  }
  return bestLag;
}

export function analyzeAcousticChunk(
  timeDomain: Float32Array,
  frequencyBins?: Uint8Array,
): AcousticMetrics {
  if (timeDomain.length < 128) {
    return {
      score: 10,
      spectralFlatness: 0,
      zcrStability: 0,
      highFreqRolloff: 0,
      pitchJitterRisk: 0,
      silenceStepRisk: 0,
      rmsLevel: 0,
      engine: 'webaudio-5f-dsp',
    };
  }

  // Sanitize input into a clean buffer
  const clean = new Float32Array(timeDomain.length);
  let totalSq = 0;
  for (let i = 0; i < timeDomain.length; i += 1) {
    const v = Number.isFinite(timeDomain[i]) ? timeDomain[i] : 0;
    clean[i] = v;
    totalSq += v * v;
  }

  const rmsLevel = Math.sqrt(totalSq / clean.length);
  if (rmsLevel < 0.008) {
    return {
      score: 8,
      spectralFlatness: 0.05,
      zcrStability: 0.1,
      highFreqRolloff: 0.1,
      pitchJitterRisk: 0.05,
      silenceStepRisk: 0.05,
      rmsLevel: Number(rmsLevel.toFixed(4)),
      engine: 'webaudio-5f-dsp',
    };
  }

  // 16 sub-frames for ZCR stability & sharp silence-step detection
  const subFrameCount = 16;
  const subFrameLen = Math.max(16, Math.floor(clean.length / subFrameCount));
  const zcrs: number[] = [];
  const frameEnergies: number[] = [];

  for (let f = 0; f < subFrameCount; f += 1) {
    let crossings = 0;
    let energy = 0;
    const offset = f * subFrameLen;
    const sub = clean.subarray(offset, offset + subFrameLen);

    for (let i = 1; i < sub.length; i += 1) {
      const a = sub[i - 1];
      const b = sub[i];
      energy += b * b;
      if ((a >= 0 && b < 0) || (a < 0 && b >= 0)) {
        crossings += 1;
      }
    }

    frameEnergies.push(Math.sqrt(energy / sub.length));
    zcrs.push(crossings / sub.length);
  }

  // Overlapping pitch windows (512 samples, 256-sample hop) so 75 Hz–350 Hz pitch is captured
  const pitchWinLen = Math.min(512, clean.length);
  const pitchHop = Math.max(128, Math.floor(pitchWinLen / 2));
  const pitchPeriods: number[] = [];

  for (let start = 0; start + pitchWinLen <= clean.length; start += pitchHop) {
    const win = clean.subarray(start, start + pitchWinLen);
    let winSq = 0;
    for (let i = 0; i < win.length; i += 1) winSq += win[i] * win[i];
    const winRms = Math.sqrt(winSq / win.length);
    if (winRms > 0.015) {
      const period = estimatePitchPeriodSamples(win);
      if (period > 0) pitchPeriods.push(period);
    }
  }

  // Feature 1: ZCR Stability (low variance = suspiciously uniform prosody)
  const meanZcr = zcrs.reduce((a, b) => a + b, 0) / zcrs.length;
  const zcrStd = Math.sqrt(
    zcrs.reduce((acc, v) => acc + (v - meanZcr) * (v - meanZcr), 0) / zcrs.length,
  );
  const zcrStability = Math.max(0, Math.min(1, 1 - zcrStd * 11));

  // Feature 2: Normalized Autocorrelation Pitch Jitter
  let pitchJitterRisk = 0.25;
  if (pitchPeriods.length >= 3) {
    let diffSum = 0;
    for (let i = 1; i < pitchPeriods.length; i += 1) {
      diffSum += Math.abs(pitchPeriods[i] - pitchPeriods[i - 1]);
    }
    const meanPeriod = pitchPeriods.reduce((a, b) => a + b, 0) / pitchPeriods.length;
    const relJitter = diffSum / Math.max(1, (pitchPeriods.length - 1) * meanPeriod);
    // Natural vocal folds show >1.5% cycle-to-cycle jitter; synthetic vocoders approach 0
    pitchJitterRisk = Math.max(0, Math.min(1, 1 - relJitter * 18));
  }

  // Feature 3: Silence-Boundary Energy Step (sharp transitions to near-zero digital silence)
  let maxDropRatio = 0;
  for (let i = 1; i < frameEnergies.length; i += 1) {
    const hi = Math.max(frameEnergies[i - 1], frameEnergies[i]);
    const lo = Math.min(frameEnergies[i - 1], frameEnergies[i]);
    if (hi > 0.025 && lo < 0.0018) {
      maxDropRatio = Math.max(maxDropRatio, 1 - lo / hi);
    }
  }
  const silenceStepRisk = Math.max(0, Math.min(1, maxDropRatio));

  // Features 4 & 5: Spectral Flatness (Wiener entropy) & High-Frequency Rolloff
  const spectrum =
    frequencyBins && frequencyBins.length >= 32
      ? frequencyBins
      : computeSpectrumMagnitudes(clean);

  let sum = 0;
  let logSum = 0;
  let highEnergy = 0;
  const split = Math.floor(spectrum.length * 0.58);
  const floorEps = frequencyBins ? 1 : 1e-4;

  for (let i = 0; i < spectrum.length; i += 1) {
    const mag = Math.max(floorEps, spectrum[i]);
    sum += mag;
    logSum += Math.log(mag);
    if (i >= split) highEnergy += mag;
  }

  const arith = sum / spectrum.length;
  const geom = Math.exp(logSum / spectrum.length);
  const spectralFlatness = Math.max(0, Math.min(1, geom / Math.max(floorEps, arith)));
  const highFreqRolloff = Math.max(0, Math.min(1, 1 - highEnergy / Math.max(floorEps, sum * 0.35)));

  // Weighted 5-feature acoustic artifact index (conservatively bounded 8–90)
  const weighted =
    zcrStability * 24 +
    spectralFlatness * 22 +
    highFreqRolloff * 20 +
    pitchJitterRisk * 22 +
    silenceStepRisk * 12;

  const score = Math.max(8, Math.min(90, Math.round(weighted)));

  return {
    score,
    spectralFlatness: Number(spectralFlatness.toFixed(2)),
    zcrStability: Number(zcrStability.toFixed(2)),
    highFreqRolloff: Number(highFreqRolloff.toFixed(2)),
    pitchJitterRisk: Number(pitchJitterRisk.toFixed(2)),
    silenceStepRisk: Number(silenceStepRisk.toFixed(2)),
    rmsLevel: Number(rmsLevel.toFixed(4)),
    engine: 'webaudio-5f-dsp',
  };
}
