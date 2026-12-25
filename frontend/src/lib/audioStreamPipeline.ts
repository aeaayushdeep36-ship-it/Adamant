/**
 * Real-Time 3-Branch Web Audio Streaming Pipeline & 16 kHz RIFF WAV Encoder
 *
 * Unifies bundled demo audio files, user-uploaded audio files, and Live
 * Microphone input into one pipeline:
 * - Branch 1: Speaker output (audioCtx.destination)
 * - Branch 2: Live AnalyserNode (fftSize 2048) -> oscilloscope + DSP + RAM ring buffer
 * - Branch 3: Rolling 5-second 16 kHz mono 16-bit PCM WAV chunk -> Base64 -> Worker/Gemini
 *
 * FIX v4: AudioContext is created fresh each session (no cross-session caching),
 *   crossOrigin set BEFORE src, play() awaited before RAF starts, resume() after play().
 */

import { AudioRingBuffer, analyzeAcousticChunk, type AcousticMetrics } from './acousticAnalyzer';

export const TARGET_SAMPLE_RATE = 16000;
export const FIRST_CHUNK_MS = 1000;
export const CHUNK_INTERVAL_MS = 2800;

// Cache MediaElementAudioSourceNode once per <audio> element (W3C Web Audio single-wrap rule).
// IMPORTANT: We only cache the SOURCE node — we always create a fresh AnalyserNode + AudioContext per session.
const elementSourceCache = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
const elementContextCache = new WeakMap<HTMLAudioElement, AudioContext>();

/**
 * Downsamples a Float32Array from `inputRate` to `targetRate` (16 kHz) via linear interpolation.
 */
export function resampleTo16k(samples: Float32Array, inputRate: number): Float32Array {
  if (inputRate === TARGET_SAMPLE_RATE || samples.length === 0) {
    return samples;
  }
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const idx0 = Math.floor(srcIdx);
    const idx1 = Math.min(samples.length - 1, idx0 + 1);
    const frac = srcIdx - idx0;
    out[i] = samples[idx0] * (1 - frac) + samples[idx1] * frac;
  }
  return out;
}

/**
 * Encodes a 16 kHz mono Float32Array into a valid 44-byte RIFF `audio/wav` Base64 string.
 */
export function encodePcmToWavBase64(samples: Float32Array, sampleRate = TARGET_SAMPLE_RATE): string {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string): void => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface DecodedAudioRam {
  pcm16k: Float32Array;
  durationSeconds: number;
}

/**
 * Fetches and decodes an audio URL into 16 kHz mono Float32 PCM in browser RAM
 * so WAV chunks sent to Gemini are sample-accurate (zero RAF frame jitter).
 */
export async function decodeAudioInRam(
  audioUrl: string,
  signal?: AbortSignal,
): Promise<DecodedAudioRam | null> {
  try {
    const res = await fetch(audioUrl, { signal });
    if (!res.ok) return null;
    const arrayBuf = await res.arrayBuffer();
    if (signal?.aborted) return null;

    const decodeCtx = new AudioContext();
    try {
      const audioBuf = await decodeCtx.decodeAudioData(arrayBuf);
      const ch0 = audioBuf.getChannelData(0);
      const pcm16k = resampleTo16k(ch0, audioBuf.sampleRate);
      return {
        pcm16k,
        durationSeconds: pcm16k.length / TARGET_SAMPLE_RATE,
      };
    } finally {
      void decodeCtx.close();
    }
  } catch {
    return null;
  }
}

export function sliceWavChunkFromRam(
  decoded: DecodedAudioRam,
  startSeconds: number,
  endSeconds: number,
): { wavBase64: string; durationSeconds: number; metrics: AcousticMetrics } | null {
  const startIdx = Math.max(0, Math.floor(startSeconds * TARGET_SAMPLE_RATE));
  const endIdx = Math.min(decoded.pcm16k.length, Math.floor(endSeconds * TARGET_SAMPLE_RATE));
  if (endIdx - startIdx < 3200) return null; // < 0.2s
  const slice = decoded.pcm16k.subarray(startIdx, endIdx);
  return {
    wavBase64: encodePcmToWavBase64(slice, TARGET_SAMPLE_RATE),
    durationSeconds: slice.length / TARGET_SAMPLE_RATE,
    metrics: analyzeAcousticChunk(slice),
  };
}

export interface StreamCallbacks {
  onFrame: (
    timeDomain: Float32Array,
    freqDomain: Uint8Array,
    metrics: AcousticMetrics,
    bufferSeconds: number,
  ) => void;
  onWavChunk: (wavBase64: string, durationSeconds: number, metricsSnapshot: AcousticMetrics) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
}

/**
 * How the live microphone is positioned relative to the phone call.
 * - `headset`: user wears earbuds/headphones; the mic hears only the user.
 * - `speakerphone`: the phone is on speaker and the mic captures the room.
 */
export type CaptureMode = 'headset' | 'speakerphone';

export interface LiveMicOptions {
  captureMode?: CaptureMode;
}

export class AudioStreamPipeline {
  private ringBuffer = new AudioRingBuffer();
  private micCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private rafId: number | null = null;
  private firstChunkTimerId: number | null = null;
  private chunkTimerId: number | null = null;
  private activeAudioEl: HTMLAudioElement | null = null;
  private lastMetrics: AcousticMetrics | null = null;
  private recentChunkSamples: Float32Array[] = [];
  private runId = 0;

  public getRingBuffer(): AudioRingBuffer {
    return this.ringBuffer;
  }

  public async startAudioElement(
    audioEl: HTMLAudioElement,
    srcUrl: string,
    callbacks: StreamCallbacks,
    options?: { skipInitialChunkSeconds?: number; decodedRam?: DecodedAudioRam | null },
  ): Promise<void> {
    this.stop();
    const myRunId = ++this.runId;
    this.activeAudioEl = audioEl;
    const skipInitialChunkSeconds = options?.skipInitialChunkSeconds ?? 0;
    const decodedRam = options?.decodedRam ?? null;
    let lastSentRamSec = skipInitialChunkSeconds;

    // ── Step 1: Set crossOrigin BEFORE src to avoid CORS taint on cached element ──
    audioEl.crossOrigin = 'anonymous';
    audioEl.preload = 'auto';
    audioEl.src = srcUrl;
    audioEl.currentTime = 0;
    audioEl.load();

    // ── Step 2: Reuse or create AudioContext (one per audio element lifetime) ──
    let ctx = elementContextCache.get(audioEl);
    // If previous context is closed or in a bad state, create a fresh one
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioContext();
      elementContextCache.set(audioEl, ctx);
      // Clear any stale source node since context changed
      elementSourceCache.delete(audioEl);
    }

    // ── Step 3: Reuse source node (W3C single-wrap rule) ──
    let source = elementSourceCache.get(audioEl);
    if (!source) {
      source = ctx.createMediaElementSource(audioEl);
      elementSourceCache.set(audioEl, source);
    }

    // ── Step 4: Create a FRESH AnalyserNode for every session ──
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;

    // Disconnect source from any previous analyser, reconnect to new one
    try { source.disconnect(); } catch { /* ignore */ }
    source.connect(analyser);
    analyser.connect(ctx.destination);

    // ── Step 5: Set up ended handler BEFORE play ──
    audioEl.onended = () => {
      if (myRunId !== this.runId) return;
      if (decodedRam) {
        const tail = sliceWavChunkFromRam(decodedRam, lastSentRamSec, decodedRam.durationSeconds);
        if (tail) {
          lastSentRamSec = decodedRam.durationSeconds;
          callbacks.onWavChunk(tail.wavBase64, tail.durationSeconds, tail.metrics);
        }
      } else {
        this.flushPendingChunk(callbacks);
      }
      this.stopTimersOnly();
      callbacks.onEnded?.();
    };

    // ── Step 6: If context is suspended, resume it BEFORE play (Chrome autoplay warm-up) ──
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore, play() will trigger it */ }
    }
    if (myRunId !== this.runId) return;

    // ── Step 7: Play audio ──
    try {
      await audioEl.play();
    } catch (err) {
      if (myRunId !== this.runId) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      callbacks.onError?.(
        err instanceof Error ? err.message : 'Unable to play audio stream.',
      );
      return;
    }

    if (myRunId !== this.runId) return;

    // ── Step 8: Guarantee AudioContext is running AFTER user-gesture play() ──
    // Chrome autoplay policy: ctx.resume() only works reliably after play() resolves
    if (ctx.state === 'suspended') {
      try { await ctx.resume(); } catch { /* ignore */ }
    }
    if (myRunId !== this.runId) return;

    // ── Step 9: Verify context is actually running before starting RAF ──
    // Poll up to 500ms if still not running (rare race condition)
    if (ctx.state !== 'running') {
      let waited = 0;
      await new Promise<void>((resolve) => {
        const check = (): void => {
          if (ctx!.state === 'running' || waited >= 500 || myRunId !== this.runId) {
            resolve();
            return;
          }
          waited += 50;
          setTimeout(check, 50);
        };
        check();
      });
    }
    if (myRunId !== this.runId) return;

    // ── Step 10: NOW start RAF loop and chunk timers — context is confirmed running ──
    if (decodedRam) {
      this.startAnalysisLoop(ctx, analyser, callbacks, audioEl, skipInitialChunkSeconds, () => {
        const targetSec = Math.min(decodedRam.durationSeconds, Math.max(lastSentRamSec, audioEl.currentTime));
        if (targetSec - lastSentRamSec >= 1.5) {
          const chunk = sliceWavChunkFromRam(decodedRam, lastSentRamSec, targetSec);
          if (chunk) {
            lastSentRamSec = targetSec;
            callbacks.onWavChunk(chunk.wavBase64, chunk.durationSeconds, chunk.metrics);
          }
        }
      });
    } else {
      this.startAnalysisLoop(ctx, analyser, callbacks, audioEl, skipInitialChunkSeconds);
    }
  }

  public async startLiveMic(
    callbacks: StreamCallbacks,
    options: LiveMicOptions = {},
  ): Promise<void> {
    this.stop();
    const speakerphone = options.captureMode === 'speakerphone';
    // Capture constraints matter a lot for the acoustic channel.
    //
    // - headset (default): the caller is on earbuds/headphones, so the mic only
    //   hears the user's own voice. Echo cancellation / noise suppression /
    //   AGC are safe and improve the signal.
    // - speakerphone: the user puts the *phone* on speaker and the mic captures
    //   the room. Echo cancellation then treats the caller's voice as "echo" of
    //   a device output it never saw, and aggressively gates it; AGC pumps the
    //   noise floor. Both destroy the ZCR / spectral-flatness / rolloff cues the
    //   analyzer depends on, so we turn the whole DSP chain off for this mode.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: speakerphone
        ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        : { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    this.micStream = stream;

    const ctx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.micCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    // Note: mic source does NOT connect to destination (no feedback loop)

    this.startAnalysisLoop(ctx, analyser, callbacks);
  }

  /**
   * Analyse a REMOTE audio stream (the Guardian Link) instead of the local
   * microphone.
   *
   * This is the sibling of `startLiveMic`: the same DSP, the same chunking,
   * the same ring buffer, the same WAV encoder. The only difference is the
   * source — a `MediaStream` that arrived over WebRTC from a caregiver's
   * device rather than from `getUserMedia()`.
   *
   * The remote stream is *not* connected to the speakers, so the guardian
   * cannot hear the protected user's room unless the protected user plays
   * it. It is analysed only.
   */
  public async startRemoteStream(
    remote: MediaStream,
    callbacks: StreamCallbacks,
  ): Promise<void> {
    this.stop();
    const ctx = new AudioContext({ sampleRate: TARGET_SAMPLE_RATE });
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.micCtx = ctx;

    const source = ctx.createMediaStreamSource(remote);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.6;
    source.connect(analyser);
    // Intentionally NOT connected to ctx.destination — analysis only.

    this.startAnalysisLoop(ctx, analyser, callbacks);
  }

  private startAnalysisLoop(
    ctx: AudioContext,
    analyser: AnalyserNode,
    callbacks: StreamCallbacks,
    audioEl?: HTMLAudioElement,
    skipInitialChunkSeconds = 0,
    onCustomChunkFlush?: () => void,
  ): void {
    const timeData = new Float32Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);
    const inputRate = ctx.sampleRate;
    const frameDurationMs = (analyser.fftSize / inputRate) * 1000;
    let nextSamplePushMs = performance.now();

    // Send an immediate first frame with silence so the oscilloscope shows baseline INSTANTLY
    callbacks.onFrame(new Float32Array(analyser.fftSize), new Uint8Array(analyser.frequencyBinCount), analyzeAcousticChunk(new Float32Array(analyser.fftSize)), 0);

    const tick = (): void => {
      analyser.getFloatTimeDomainData(timeData);
      analyser.getByteFrequencyData(freqData);

      const resampled = resampleTo16k(timeData, inputRate);
      const now = performance.now();
      if (now >= nextSamplePushMs) {
        nextSamplePushMs = Math.max(now - frameDurationMs, nextSamplePushMs + frameDurationMs);
        this.ringBuffer.push(resampled);
        if (!onCustomChunkFlush) {
          const currentAudioTime = audioEl ? audioEl.currentTime : Infinity;
          if (currentAudioTime >= skipInitialChunkSeconds) {
            this.recentChunkSamples.push(new Float32Array(resampled));
          }
        }
      }

      const metrics = analyzeAcousticChunk(resampled, freqData);
      this.lastMetrics = metrics;

      callbacks.onFrame(timeData, freqData, metrics, this.ringBuffer.getFilledSeconds());
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);

    const flush = (): void => {
      if (onCustomChunkFlush) onCustomChunkFlush();
      else this.flushPendingChunk(callbacks);
    };

    const initialDelayMs =
      skipInitialChunkSeconds > 0 ? CHUNK_INTERVAL_MS : FIRST_CHUNK_MS;
    this.firstChunkTimerId = window.setTimeout(() => {
      flush();
      this.chunkTimerId = window.setInterval(flush, CHUNK_INTERVAL_MS);
    }, initialDelayMs);
  }

  private flushPendingChunk(callbacks: StreamCallbacks): void {
    if (this.recentChunkSamples.length === 0) return;
    const totalLen = this.recentChunkSamples.reduce((acc, s) => acc + s.length, 0);
    if (totalLen < 3200) return; // < 0.2s of audio

    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const seg of this.recentChunkSamples) {
      merged.set(seg, offset);
      offset += seg.length;
    }
    this.recentChunkSamples = [];

    const wavBase64 = encodePcmToWavBase64(merged, TARGET_SAMPLE_RATE);
    const fallbackMetrics = this.lastMetrics ?? analyzeAcousticChunk(merged);
    callbacks.onWavChunk(wavBase64, totalLen / TARGET_SAMPLE_RATE, fallbackMetrics);
  }

  private stopTimersOnly(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.firstChunkTimerId !== null) {
      window.clearTimeout(this.firstChunkTimerId);
      this.firstChunkTimerId = null;
    }
    if (this.chunkTimerId !== null) {
      window.clearInterval(this.chunkTimerId);
      this.chunkTimerId = null;
    }
  }

  public stop(): void {
    this.runId += 1;
    this.stopTimersOnly();
    if (this.activeAudioEl) {
      this.activeAudioEl.pause();
      this.activeAudioEl.onended = null;
      this.activeAudioEl = null;
    }
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    if (this.micCtx) {
      void this.micCtx.close();
      this.micCtx = null;
    }
    this.recentChunkSamples = [];
    this.lastMetrics = null;
    this.ringBuffer.wipe();
  }
}
