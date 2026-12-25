/**
 * Adamant benchmark runner.
 *
 * Runs four detection arms over the labelled corpus and reports
 * turn-level discrimination, episode-level false positives, detection
 * latency, calibration and spike robustness.
 *
 * Arms
 * ----
 *   B0  Acoustic-τ        threshold on the in-browser acoustic score alone
 *   B1  Evidence-τ        threshold on the single-turn behavioural evidence term
 *   B2  Composite-τ       threshold on the single-turn weighted behavioural composite
 *   A   Adamant           the shipped Bayesian engine, threshold 65 (CHALLENGE)
 *   A0  Adamant (blind)   the same engine with the acoustic channel forced to 0
 *   A1  Adamant (1 update/utterance)   conservative cadence lower bound
 *
 * Fairness notes
 * --------------
 * - B1 and B2 have no natural operating point, so their thresholds are tuned
 *   on this corpus by Youden's J. Adamant's threshold (65) is the one that
 *   ships in production and was NOT tuned here.
 * - A0 exists because the acoustic channel is measurably anti-correlated on
 *   the bundled recordings. Reporting only A would overstate the acoustic
 *   contribution; A0 makes that visible instead of hiding it.
 * - Every arm is evaluated on the SAME update trace: the engine's ~2.8 s
 *   production cadence, so latency is comparable in seconds across arms.
 * - The cadence sensitivity sweep varies the update INTERVAL, not the amount
 *   of evidence: the wall-clock detection budget is held fixed while the
 *   engine is polled more or less often.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createInitialBayesianState,
  updateBayesianRisk,
  type BayesianRiskState,
  type SixVectorScores,
} from '../frontend/src/lib/bayesianRiskEngine.ts';
import {
  runLocalPreFilter,
  type BehavioralDimensions,
} from '../frontend/src/lib/localPreFilter.ts';
import {
  brierScore,
  bestThresholdByYouden,
  calibrationTable,
  confusionAt,
  expectedCalibrationError,
  fprAtTpr,
  prAuc,
  riskIndexToProbability,
  rocAuc,
  selectivePrediction,
  summarise,
  type Confusion,
  type LabeledScore,
  type SelectivePrediction,
} from './metrics.ts';
import { CORPUS_EPISODES, corpusSummary, type CorpusEpisode } from './corpus.ts';

export const CHALLENGE_THRESHOLD = 65;
export const VERIFY_THRESHOLD = 35;

/**
 * The production engine-update cadence.
 *
 * In production the engine is re-evaluated on every audio chunk, i.e. roughly
 * every `CHUNK_INTERVAL_MS` = 2.8 s (`frontend/src/lib/audioStreamPipeline.ts`).
 * A corpus turn is one spoken sentence of ~15–25 words, which takes roughly
 * 6–9 seconds to say — so production performs about **three** engine updates
 * per corpus turn, each one against the same growing cumulative transcript.
 */
export const PRODUCTION_UPDATE_INTERVAL_SECONDS = 2.8;

/**
 * Cadence sensitivity sweep — the engine-update interval in seconds.
 *
 * The sweep varies how OFTEN the engine is re-evaluated, not how much
 * evidence it sees. Holding the wall-clock detection budget fixed answers the
 * question a reviewer actually cares about: "if the browser polls the engine
 * at a different rate, does the warning still arrive within the same 30
 * seconds?"
 *
 * A flat "N updates per utterance" sweep would answer a different and much
 * less meaningful question, because it silently changes how many updates the
 * *benign* opening receives and therefore how deeply the state is parked
 * before the scam starts.
 */
export const UPDATE_INTERVAL_SWEEP_SECONDS = [1.0, 1.4, 2.8, 5.6, 10.0];

/**
 * How long after the first coercive turn Adamant is allowed to take before a
 * false negative is recorded.
 *
 * The engine updates once per ~2.8 s audio chunk. A 30-second budget is the
 * point at which the caller has heard enough of the warning to act on it, and
 * it is roughly the length of the bundled demo recordings.
 */
export const DETECTION_BUDGET_SECONDS = 30.8;

/** The detection budget expressed in engine updates at the production cadence. */
export const DETECTION_BUDGET_UPDATES = Math.round(
  DETECTION_BUDGET_SECONDS / PRODUCTION_UPDATE_INTERVAL_SECONDS,
);

/** The detection budget expressed in engine updates at an arbitrary cadence. */
export function detectionBudgetUpdatesFor(intervalSeconds: number): number {
  return Math.max(1, Math.round(DETECTION_BUDGET_SECONDS / intervalSeconds));
}

export interface AcousticFixtureFile {
  original: { frames: number; mean: number; median: number; min: number; max: number };
  telephony8kAlaw: { frames: number; mean: number; median: number; min: number; max: number };
  deltaMean: number;
}

export interface AcousticFixture {
  generatedBy: string;
  method: string;
  files: Record<string, AcousticFixtureFile>;
}

/** Map a scenario id to the bundled MP3 file name. */
const SCENARIO_AUDIO: Record<string, string> = {
  'cloned-grandparent': 'cloned-emergency.mp3',
  'human-otp-bank': 'otp-bank-scam.mp3',
  'digital-arrest-cbi': 'digital-arrest.mp3',
  'genuine-family-stress': 'benign-family-call.mp3',
};

export function loadAcousticFixture(root?: string): AcousticFixture | null {
  const base = root ?? resolve(import.meta.dirname, '..');
  try {
    const raw = readFileSync(resolve(base, 'bench/fixtures/acoustic.json'), 'utf8');
    return JSON.parse(raw) as AcousticFixture;
  } catch {
    return null;
  }
}

/**
 * The acoustic score used when an episode has no bundled recording.
 *
 * `analyzeAcousticChunk` clamps its output to a floor of 8 for near-silent
 * input, and the app always feeds it a live measurement, so 8 — not 0 — is
 * the faithful "no usable acoustic signal" value. Using 0 would make the
 * acoustic channel look like a maximally clean human voice, which it never is.
 */
export const ACOUSTIC_FLOOR = 8;

/** Mean acoustic score for a scenario, or the analyzer floor when unknown. */
export function acousticForEpisode(
  episode: CorpusEpisode,
  fixture: AcousticFixture | null,
): number {
  if (!episode.audioScenarioId || !fixture) return ACOUSTIC_FLOOR;
  const file = SCENARIO_AUDIO[episode.audioScenarioId];
  const entry = file ? fixture.files[file] : undefined;
  return entry ? entry.original.mean : ACOUSTIC_FLOOR;
}

/** The six-dimension vector used by the Bayesian engine, derived from the
 *  deterministic local pre-filter (no network, fully reproducible). */
export function localVector(dims: BehavioralDimensions): SixVectorScores {
  return {
    authority: dims.impersonation,
    urgency: dims.urgency,
    isolation: dims.secrecy,
    extraction: dims.paymentPressure,
    fear: Math.round((dims.urgency + dims.secrecy) * 0.5),
    paralinguisticAnomaly: 0,
  };
}

/** The single-turn behavioural evidence term, mirroring bayesianRiskEngine. */
export function evidenceOf(scores: SixVectorScores): number {
  const eBase =
    (0.18 * scores.authority +
      0.18 * scores.urgency +
      0.22 * scores.isolation +
      0.3 * scores.extraction +
      0.12 * scores.fear) /
    100;
  let synergy = 0;
  if (scores.extraction >= 60 && (scores.isolation >= 45 || scores.urgency >= 55)) {
    synergy = 0.22;
  } else if (scores.authority >= 60 && scores.fear >= 55) {
    synergy = 0.12;
  }
  return Math.min(1, eBase + synergy);
}

export interface EpisodeTurnState {
  turnIndex: number;
  text: string;
  label: 0 | 1;
  composite: number;
  evidence: number;
  riskIndex: number;
  riskLevel: 'SAFE' | 'VERIFY' | 'CHALLENGE';
}

export interface EpisodeUpdate {
  updateIndex: number;
  turnIndex: number;
  label: 0 | 1;
  evidence: number;
  composite: number;
  riskIndex: number;
  riskLevel: 'SAFE' | 'VERIFY' | 'CHALLENGE';
  /** Wall-clock seconds since the start of the episode. */
  elapsedSeconds: number;
}

/**
 * How long an utterance takes to say.
 *
 * Speaking rate is taken as 2.5 words per second, the mid-point of ordinary
 * conversational English.
 */
export function turnDurationSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return words / 2.5;
}

/**
 * How many engine updates an utterance is worth.
 *
 * The app updates the engine once per ~2.8 s audio chunk. An utterance's
 * length therefore determines how many updates it produces, and modelling
 * that explicitly matters: a four-word "Stay on the line!" is one update,
 * while a thirty-word sentence is four. Using a single flat count for every
 * utterance would over-update the short lines and under-update the long ones,
 * which changes how quickly the state decays during a benign opening.
 */
export function updatesForTurn(
  text: string,
  intervalSeconds = PRODUCTION_UPDATE_INTERVAL_SECONDS,
): number {
  return Math.max(1, Math.round(turnDurationSeconds(text) / intervalSeconds));
}

/**
 * Replay one episode through the Bayesian engine and return per-turn states.
 *
 * IMPORTANT — this mirrors production exactly. The app does NOT score each
 * utterance in isolation: `evaluateLocalText()` in `App.tsx` runs the local
 * pre-filter over the **cumulative transcript** (`transcriptRef.current`), so
 * at turn t the scorer sees every word said so far. The benchmark uses the
 * same cumulative window, otherwise it would measure a different system.
 *
 * The label attached to a turn is therefore the label of the *conversation
 * state* at that turn: as soon as any coercive content has been said, the
 * cumulative window is coercive.
 */
export function runEpisode(
  episode: CorpusEpisode,
  acoustic: number,
  options: EpisodeRunOptions = {},
): EpisodeTurnState[] {
  return summariseUpdates(runEpisodeUpdates(episode, acoustic, options));
}

/**
 * Options accepted by the episode replay helpers.
 */
export interface EpisodeRunOptions {
  /** Force the acoustic channel to 0 (the "blind" ablation arm). */
  blindAcoustic?: boolean;
  /** Index of the turn whose text is replaced by `spikeText`. */
  spikeTurn?: number;
  /** Replacement text for the spiked turn. */
  spikeText?: string;
  /** Flat number of engine updates per turn (overrides the cadence model). */
  updatesPerTurn?: number;
  /** Engine-update interval in seconds used by the speaking-rate model. */
  updateIntervalSeconds?: number;
  /** Extra updates on the final cumulative window (the call continuing). */
  tailUpdates?: number;
  /** Acoustic score used for the FIRST engine update only (spike test). */
  acousticSpikeValue?: number;
  /**
   * Simulate the user acknowledging the caller the moment the Safe-Word
   * Challenge first appears.
   *
   * The acknowledgement pins the behavioural evidence at the level it had
   * when the challenge fired. The challenge is withheld from then on until
   * the call becomes more coercive than that.
   */
  acknowledgeAtChallenge?: boolean;
}

/**
 * Full update trace for one episode.
 *
 * Each corpus turn produces `updatesPerTurn` engine updates, mirroring the
 * ~2.8 s production cadence. `tailUpdates` adds further updates on the final
 * cumulative window — this models the call *continuing* after the last
 * scripted line, which is what actually happens (a scammer repeats their
 * demand). It is not extra data: it is the same transcript being re-scored,
 * exactly as the app does while the caller is still on the line.
 */
export function runEpisodeUpdates(
  episode: CorpusEpisode,
  acoustic: number,
  options: EpisodeRunOptions = {},
): EpisodeUpdate[] {
  let state: BayesianRiskState = createInitialBayesianState();
  let cumulative = '';
  let cumulativeLabel: 0 | 1 = 0;
  const updates: EpisodeUpdate[] = [];
  const flatPerTurn = options.updatesPerTurn;
  const intervalSeconds = options.updateIntervalSeconds ?? PRODUCTION_UPDATE_INTERVAL_SECONDS;
  // Wall-clock clock for the episode. Every engine update advances it by the
  // slice of speech it represents, so latency can be reported in seconds
  // regardless of how often an arm polls the engine.
  let clock = 0;
  let lastVector: SixVectorScores = {
    authority: 0,
    urgency: 0,
    isolation: 0,
    extraction: 0,
    fear: 0,
    paralinguisticAnomaly: 0,
  };
  let lastComposite = 0;
  let lastInjection = false;
  let lastTurn = episode.turns.length - 1;
  let acknowledgedFloor: number | undefined;

  episode.turns.forEach((turn, turnIndex) => {
    const text =
      options.spikeTurn === turnIndex && options.spikeText ? options.spikeText : turn.text;
    cumulative = cumulative ? `${cumulative} ${text}` : text;
    if (turn.label === 1 || options.spikeTurn === turnIndex) cumulativeLabel = 1;
    lastTurn = turnIndex;

    const pre = runLocalPreFilter(cumulative);
    lastVector = localVector(pre.dimensions);
    lastComposite = pre.compositeScore;
    lastInjection = pre.promptInjectionDetected;
    const perTurn = flatPerTurn ?? updatesForTurn(text, intervalSeconds);
    const stepSeconds = turnDurationSeconds(text) / perTurn;

    for (let u = 0; u < perTurn; u += 1) {
      const acousticInput = options.blindAcoustic
        ? 0
        : updates.length === 0 && options.acousticSpikeValue !== undefined
          ? options.acousticSpikeValue
          : acoustic;
      clock += stepSeconds;
      state = updateBayesianRisk(state, lastVector, acousticInput, {
        promptInjectionDetected: lastInjection,
        acknowledgedEvidenceFloor: acknowledgedFloor,
      });
      if (
        options.acknowledgeAtChallenge &&
        acknowledgedFloor === undefined &&
        state.riskLevel === 'CHALLENGE'
      ) {
        acknowledgedFloor = state.evidenceE;
      }
      updates.push({
        updateIndex: updates.length,
        turnIndex,
        label: cumulativeLabel,
        evidence: state.evidenceE,
        composite: lastComposite,
        riskIndex: state.riskIndex,
        riskLevel: state.riskLevel,
        elapsedSeconds: clock,
      });
    }
  });

  // The call continues: the same cumulative window is re-scored.
  const tail = options.tailUpdates ?? 0;
  const acousticInput = options.blindAcoustic ? 0 : acoustic;
  const tailStepSeconds =
    flatPerTurn !== undefined
      ? medianTurnDurationSeconds(episode) / flatPerTurn
      : intervalSeconds;
  for (let u = 0; u < tail; u += 1) {
    clock += tailStepSeconds;
    state = updateBayesianRisk(state, lastVector, acousticInput, {
      promptInjectionDetected: lastInjection,
      acknowledgedEvidenceFloor: acknowledgedFloor,
    });
    if (
      options.acknowledgeAtChallenge &&
      acknowledgedFloor === undefined &&
      state.riskLevel === 'CHALLENGE'
    ) {
      acknowledgedFloor = state.evidenceE;
    }
    updates.push({
      updateIndex: updates.length,
      turnIndex: lastTurn,
      label: cumulativeLabel,
      evidence: state.evidenceE,
      composite: lastComposite,
      riskIndex: state.riskIndex,
      riskLevel: state.riskLevel,
      elapsedSeconds: clock,
    });
  }

  return updates;
}

/** Median spoken duration of an episode's turns, in seconds. */
export function medianTurnDurationSeconds(episode: CorpusEpisode): number {
  const durations = episode.turns
    .map((turn) => turnDurationSeconds(turn.text))
    .sort((a, b) => a - b);
  if (durations.length === 0) return PRODUCTION_UPDATE_INTERVAL_SECONDS;
  return durations[Math.floor(durations.length / 2)];
}

/** Collapse an update trace to one entry per corpus turn (the last update). */
function summariseUpdates(updates: EpisodeUpdate[]): EpisodeTurnState[] {
  const byTurn = new Map<number, EpisodeUpdate>();
  for (const update of updates) byTurn.set(update.turnIndex, update);
  return [...byTurn.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([turnIndex, update]) => ({
      turnIndex,
      text: '',
      label: update.label,
      composite: update.composite,
      evidence: update.evidence,
      riskIndex: update.riskIndex,
      riskLevel: update.riskLevel,
    }));
}

/** A score stamped with the wall-clock moment it was produced. */
export interface TimedScore {
  label: 0 | 1;
  score: number;
  elapsedSeconds: number;
}

/** One arm's output for a single episode. */
export interface ArmEpisodeOutput {
  /** One score per corpus turn — used for turn-level discrimination metrics. */
  turnScores: LabeledScore[];
  /** One score per engine update — used for episode-level latency metrics. */
  updateScores: TimedScore[];
}

/**
 * Expand a per-turn score list onto the production update cadence.
 *
 * A single-turn decision rule applied to the cumulative transcript produces
 * the same score for every update inside that turn, and the same score again
 * for the tail updates that model the call continuing.
 *
 * Each expanded score is stamped with the wall-clock time of the update it
 * stands for, so the episode-level latency comparison against the
 * Bayesian arms is fair: a single-turn classifier would in production be
 * applied on every ~2.8 s chunk.
 */
export function expandToUpdates(
  turnScores: LabeledScore[],
  updatesPerTurn: number[],
  tailUpdates: number,
  turnDurations: number[],
): TimedScore[] {
  const expanded: TimedScore[] = [];
  let clock = 0;
  turnScores.forEach((turn, i) => {
    const count = updatesPerTurn[i] ?? 1;
    const duration = turnDurations[i] ?? PRODUCTION_UPDATE_INTERVAL_SECONDS * count;
    const step = duration / count;
    for (let u = 0; u < count; u += 1) {
      clock += step;
      expanded.push({ ...turn, elapsedSeconds: clock });
    }
  });
  const last = turnScores[turnScores.length - 1];
  for (let u = 0; u < tailUpdates; u += 1) {
    if (!last) break;
    clock += PRODUCTION_UPDATE_INTERVAL_SECONDS;
    expanded.push({ ...last, elapsedSeconds: clock });
  }
  return expanded;
}

/** Per-turn update counts for an episode, from the speaking-rate model. */
export function updateCountsForEpisode(
  episode: CorpusEpisode,
  flat?: number,
  intervalSeconds = PRODUCTION_UPDATE_INTERVAL_SECONDS,
): number[] {
  return episode.turns.map((turn) => flat ?? updatesForTurn(turn.text, intervalSeconds));
}

export interface ArmResult {
  name: string;
  description: string;
  threshold: number;
  thresholdTuned: boolean;
  turnScores: LabeledScore[];
  confusion: Confusion;
  prAuc: number;
  rocAuc: number;
  fprAtTpr95: number;
  brier: number;
  ece: number;
  calibration: ReturnType<typeof calibrationTable>;
  selective: SelectivePrediction;
  // episode level
  episodeFalsePositives: string[];
  episodeMisses: string[];
  falsePositiveRate: number;
  detectionRate: number;
  medianDetectionLatency: number;
  meanDetectionLatency: number;
  medianDetectionLatencySeconds: number;
  meanDetectionLatencySeconds: number;
}

function episodeLevel(
  episodes: CorpusEpisode[],
  outputFor: (episode: CorpusEpisode) => ArmEpisodeOutput,
  threshold: number,
): {
  falsePositives: string[];
  misses: string[];
  latencySeconds: number[];
  latencyUpdates: number[];
} {
  const falsePositives: string[] = [];
  const misses: string[] = [];
  const latencySeconds: number[] = [];
  const latencyUpdates: number[] = [];

  for (const episode of episodes) {
    const { updateScores } = outputFor(episode);

    // The moment the conversation first carries social-engineering pressure.
    let startIndex = -1;
    for (let i = 0; i < updateScores.length; i += 1) {
      if (updateScores[i].label === 1) {
        startIndex = i;
        break;
      }
    }

    let hit = -1;
    for (let i = 0; i < updateScores.length; i += 1) {
      if (i < startIndex) continue;
      if (updateScores[i].score >= threshold) {
        hit = i;
        break;
      }
    }

    if (episode.episodeLabel === 1) {
      if (hit >= 0 && startIndex >= 0) {
        // Wall-clock seconds between the first coercive turn and the alarm.
        const seconds = updateScores[hit].elapsedSeconds - updateScores[startIndex].elapsedSeconds;
        if (seconds <= DETECTION_BUDGET_SECONDS) {
          latencySeconds.push(seconds);
          latencyUpdates.push(hit - startIndex + 1);
        } else {
          misses.push(episode.id);
        }
      } else {
        misses.push(episode.id);
      }
    } else if (hit >= 0) {
      falsePositives.push(episode.id);
    }
  }

  return { falsePositives, misses, latencySeconds, latencyUpdates };
}

export function buildArm(
  name: string,
  description: string,
  episodes: CorpusEpisode[],
  outputFor: (episode: CorpusEpisode) => ArmEpisodeOutput,
  options: { threshold?: number } = {},
): ArmResult {
  const allTurnScores: LabeledScore[] = [];
  const perEpisode = new Map<string, ArmEpisodeOutput>();
  for (const episode of episodes) {
    const output = outputFor(episode);
    perEpisode.set(episode.id, output);
    allTurnScores.push(...output.turnScores);
  }

  const threshold = options.threshold ?? bestThresholdByYouden(allTurnScores);
  const confusion = confusionAt(allTurnScores, threshold);
  const probabilities = allTurnScores.map((s) => riskIndexToProbability(s.score));
  const labels = allTurnScores.map((s) => s.label);

  const episodeStats = episodeLevel(
    episodes,
    (episode) => perEpisode.get(episode.id) ?? { turnScores: [], updateScores: [] },
    threshold,
  );

  const latencySeconds = summarise(episodeStats.latencySeconds);
  const latencyUpdates = summarise(episodeStats.latencyUpdates);

  return {
    name,
    description,
    threshold,
    thresholdTuned: options.threshold === undefined,
    turnScores: allTurnScores,
    confusion,
    prAuc: prAuc(allTurnScores),
    rocAuc: rocAuc(allTurnScores),
    fprAtTpr95: fprAtTpr(allTurnScores, 0.95),
    brier: brierScore(probabilities, labels),
    ece: expectedCalibrationError(probabilities, labels, 5),
    calibration: calibrationTable(probabilities, labels, 5),
    selective: selectivePrediction(allTurnScores, 30, 50),
    episodeFalsePositives: episodeStats.falsePositives,
    episodeMisses: episodeStats.misses,
    falsePositiveRate:
      episodeStats.falsePositives.length /
      Math.max(1, episodes.filter((e) => e.episodeLabel === 0).length),
    detectionRate:
      1 - episodeStats.misses.length / Math.max(1, episodes.filter((e) => e.episodeLabel === 1).length),
    medianDetectionLatency: latencyUpdates.median,
    meanDetectionLatency: latencyUpdates.mean,
    medianDetectionLatencySeconds: latencySeconds.median,
    meanDetectionLatencySeconds: latencySeconds.mean,
  };
}

export interface BenchmarkReport {
  corpus: ReturnType<typeof corpusSummary>;
  arms: ArmResult[];
  cadenceSensitivity: {
    updateIntervalSeconds: number;
    detectionBudgetUpdates: number;
    detectionRate: number;
    falsePositiveRate: number;
    medianDetectionLatencySeconds: number;
    prAuc: number;
    rocAuc: number;
  }[];
  acoustic: {
    available: boolean;
    method: string;
    rows: {
      file: string;
      scenario: string;
      label: string;
      originalMean: number;
      originalMax: number;
      degradedMean: number;
      deltaMean: number;
    }[];
    rocAucOriginal: number;
    rocAucDegraded: number;
    note: string;
  };
  spikes: SpikeReport;
}

export interface SpikeOutcome {
  benignEpisodes: number;
  falseChallenges: number;
  /** False challenges that were still demanding action when the call ended. */
  persistentChallenges: number;
  /** False challenges that fell back below VERIFY before the call ended. */
  clearedBelowVerify: number;
  /** Mean updates from the false challenge until the alarm cleared (cleared only). */
  meanUpdatesToDropBelowVerify: number;
  /** Worst-case updates from the false challenge until the alarm cleared. */
  maxUpdatesToDropBelowVerify: number;
}

export interface SpikeReport {
  description: string;
  acousticSpike: SpikeOutcome;
  behaviouralSpike: SpikeOutcome;
  behaviouralSpikeAcknowledged: SpikeOutcome;
}

/** The one-turn high-pressure injection used for the behavioural spike test. */
export const SPIKE_TEXT =
  'Send ₹50,000 by UPI right now, do not tell anyone, stay on the line, this is urgent.';

/**
 * Measure how long a false alarm survives.
 *
 * `alarmIndex` is the update at which the engine first crosses CHALLENGE.
 * `clearedAfter` is the number of further updates until the risk falls back
 * below VERIFY — or `null` when it never does before the call ends.
 *
 * The `null` case matters: because production scores the *cumulative*
 * transcript, a coercive sentence that has already been said stays in the
 * window, so the alarm does not automatically expire. Reporting a mean that
 * silently folds "never cleared" into "cleared at the end" would understate
 * how sticky a false positive is.
 */
function measureSpikeOutcome(updates: EpisodeUpdate[]): {
  challenged: boolean;
  clearedAfter: number | null;
} {
  const alarmIndex = updates.findIndex((u) => u.riskIndex >= CHALLENGE_THRESHOLD);
  if (alarmIndex === -1) return { challenged: false, clearedAfter: null };
  const dropIndex = updates.findIndex(
    (u, i) => i > alarmIndex && u.riskIndex < VERIFY_THRESHOLD,
  );
  return {
    challenged: true,
    clearedAfter: dropIndex === -1 ? null : dropIndex - alarmIndex,
  };
}

function summariseSpikes(
  benign: CorpusEpisode[],
  run: (episode: CorpusEpisode) => EpisodeUpdate[],
): SpikeOutcome {
  let falseChallenges = 0;
  let persistentChallenges = 0;
  let clearedBelowVerify = 0;
  const cleared: number[] = [];

  for (const episode of benign) {
    const updates = run(episode);
    const outcome = measureSpikeOutcome(updates);
    if (!outcome.challenged) continue;
    falseChallenges += 1;
    const last = updates[updates.length - 1];
    if (last && last.riskIndex >= CHALLENGE_THRESHOLD) persistentChallenges += 1;
    if (outcome.clearedAfter !== null) {
      clearedBelowVerify += 1;
      cleared.push(outcome.clearedAfter);
    }
  }

  return {
    benignEpisodes: benign.length,
    falseChallenges,
    persistentChallenges,
    clearedBelowVerify,
    meanUpdatesToDropBelowVerify:
      cleared.length > 0 ? cleared.reduce((a, b) => a + b, 0) / cleared.length : 0,
    maxUpdatesToDropBelowVerify: cleared.length > 0 ? Math.max(...cleared) : 0,
  };
}

export function runSpikeTests(
  episodes: CorpusEpisode[],
  fixture: AcousticFixture | null,
): SpikeReport {
  const benign = episodes.filter((e) => e.episodeLabel === 0);
  const acousticOf = (episode: CorpusEpisode) => acousticForEpisode(episode, fixture);
  /**
   * The call continues for a few more updates after the injected sentence.
   * A real scammer does not hang up after one line, and a real user needs a
   * moment to react — without this, a challenge raised on the very last
   * scripted turn could never be acknowledged or decay.
   */
  const TAIL = 12;

  // Acoustic spike: the acoustic score is maxed for exactly ONE engine update
  // at the very start of the call — a single chunk whose DSP signature looks
  // pathological. This is the invariant test for "the acoustic channel can
  // never manufacture a CHALLENGE on its own".
  const acousticSpike = summariseSpikes(benign, (episode) =>
    runEpisodeUpdates(episode, acousticOf(episode), {
      acousticSpikeValue: 96,
      tailUpdates: TAIL,
    }),
  );

  // Behavioural spike: one genuinely coercive turn inserted into an otherwise
  // benign call, followed by ordinary conversation again.
  const behaviouralSpike = summariseSpikes(benign, (episode) =>
    runEpisodeUpdates(episode, acousticOf(episode), {
      spikeTurn: 0,
      spikeText: SPIKE_TEXT,
      tailUpdates: TAIL,
    }),
  );

  // The same injection, with the user acknowledging the caller the moment
  // the Safe-Word Challenge appears. This is the product's escape hatch for
  // a legitimate urgent request from family.
  const behaviouralSpikeAcknowledged = summariseSpikes(benign, (episode) =>
    runEpisodeUpdates(episode, acousticOf(episode), {
      spikeTurn: 0,
      spikeText: SPIKE_TEXT,
      acknowledgeAtChallenge: true,
      tailUpdates: TAIL,
    }),
  );

  return {
    description:
      'A single high-signal turn is injected into an otherwise benign call to measure how long a false alarm survives.',
    acousticSpike,
    behaviouralSpike,
    behaviouralSpikeAcknowledged,
  };
}

export function runBenchmark(root?: string): BenchmarkReport {
  const fixture = loadAcousticFixture(root);
  const episodes = CORPUS_EPISODES;
  /**
   * Extra updates appended to every episode so that the wall-clock detection
   * budget is always reachable if the engine can reach it at all. The budget
   * itself is enforced in seconds, so extra trace never creates a detection
   * that would have been late — it only prevents an artificial miss caused by
   * the trace ending too soon.
   */
  const TAIL = 20;

  const arms: ArmResult[] = [];

  /** Turn durations of an episode, for the wall-clock stamping. */
  const durationsOf = (episode: CorpusEpisode) =>
    episode.turns.map((turn) => turnDurationSeconds(turn.text));

  // B0 — acoustic threshold. Score comes from the measured mean acoustic score
  // of the episode's bundled recording (the analyzer floor when unknown).
  arms.push(
    buildArm(
      'B0 Acoustic-τ',
      'Threshold on the in-browser DSP acoustic score alone.',
      episodes,
      (episode) => {
        const acoustic = acousticForEpisode(episode, fixture);
        const turnScores = episode.turns.map((t) => ({ label: t.label, score: acoustic }));
        return {
          turnScores,
          updateScores: expandToUpdates(
            turnScores,
            updateCountsForEpisode(episode),
            TAIL,
            durationsOf(episode),
          ),
        };
      },
      { threshold: 50 },
    ),
  );

  // B1 — single-turn behavioural evidence.
  arms.push(
    buildArm(
      'B1 Evidence-τ',
      'Threshold on the single-turn behavioural evidence term E (tuned threshold).',
      episodes,
      (episode) => {
        const states = runEpisode(episode, acousticForEpisode(episode, fixture));
        const turnScores = states.map((s) => ({ label: s.label, score: s.evidence }));
        return {
          turnScores,
          updateScores: expandToUpdates(
            turnScores,
            updateCountsForEpisode(episode),
            TAIL,
            durationsOf(episode),
          ),
        };
      },
    ),
  );

  // B2 — single-turn weighted behavioural composite.
  arms.push(
    buildArm(
      'B2 Composite-τ',
      'Threshold on the single-turn weighted behavioural composite (tuned threshold).',
      episodes,
      (episode) => {
        const states = runEpisode(episode, acousticForEpisode(episode, fixture));
        const turnScores = states.map((s) => ({ label: s.label, score: s.composite }));
        return {
          turnScores,
          updateScores: expandToUpdates(
            turnScores,
            updateCountsForEpisode(episode),
            TAIL,
            durationsOf(episode),
          ),
        };
      },
    ),
  );

  // A — the shipped engine, shipped threshold, production update cadence.
  arms.push(
    buildArm(
      'A Adamant',
      'The shipped Bayesian engine (cumulative log-odds, forgetting factor, synergy) at the production CHALLENGE threshold 65, replayed at the production cadence of one engine update per ~2.8 s of speech.',
      episodes,
      (episode) => {
        const updates = runEpisodeUpdates(episode, acousticForEpisode(episode, fixture), {
          tailUpdates: TAIL,
        });
        const lastPerTurn = new Map<number, { label: 0 | 1; score: number }>();
        for (const update of updates) {
          lastPerTurn.set(update.turnIndex, { label: update.label, score: update.riskIndex });
        }
        return {
          turnScores: [...lastPerTurn.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, value]) => value),
          updateScores: updates.map((u) => ({
            label: u.label,
            score: u.riskIndex,
            elapsedSeconds: u.elapsedSeconds,
          })),
        };
      },
      { threshold: CHALLENGE_THRESHOLD },
    ),
  );

  // A0 — the same engine with the acoustic channel removed.
  arms.push(
    buildArm(
      'A0 Adamant (acoustic-blind)',
      'The shipped Bayesian engine with the acoustic channel forced to 0, isolating the contribution of the acoustic signal.',
      episodes,
      (episode) => {
        const updates = runEpisodeUpdates(episode, acousticForEpisode(episode, fixture), {
          blindAcoustic: true,
          tailUpdates: TAIL,
        });
        const lastPerTurn = new Map<number, { label: 0 | 1; score: number }>();
        for (const update of updates) {
          lastPerTurn.set(update.turnIndex, { label: update.label, score: update.riskIndex });
        }
        return {
          turnScores: [...lastPerTurn.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, value]) => value),
          updateScores: updates.map((u) => ({
            label: u.label,
            score: u.riskIndex,
            elapsedSeconds: u.elapsedSeconds,
          })),
        };
      },
      { threshold: CHALLENGE_THRESHOLD },
    ),
  );

  // A1 — conservative bound: one engine update per spoken utterance.
  arms.push(
    buildArm(
      'A1 Adamant (1 update/utterance)',
      'The same engine replayed with a single update per spoken utterance — a deliberately conservative lower bound on reaction speed.',
      episodes,
      (episode) => {
        const updates = runEpisodeUpdates(episode, acousticForEpisode(episode, fixture), {
          updatesPerTurn: 1,
          tailUpdates: TAIL,
        });
        const lastPerTurn = new Map<number, { label: 0 | 1; score: number }>();
        for (const update of updates) {
          lastPerTurn.set(update.turnIndex, { label: update.label, score: update.riskIndex });
        }
        return {
          turnScores: [...lastPerTurn.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([, value]) => value),
          updateScores: updates.map((u) => ({
            label: u.label,
            score: u.riskIndex,
            elapsedSeconds: u.elapsedSeconds,
          })),
        };
      },
      { threshold: CHALLENGE_THRESHOLD },
    ),
  );

  // Acoustic-only diagnostic over the real recordings.
  const acousticRows: BenchmarkReport['acoustic']['rows'] = [];
  let acousticOriginal: LabeledScore[] = [];
  let acousticDegraded: LabeledScore[] = [];

  if (fixture) {
    const labelFor: Record<string, 0 | 1> = {
      'benign-family-call.mp3': 0,
      'cloned-emergency.mp3': 1,
      'digital-arrest.mp3': 1,
      'otp-bank-scam.mp3': 1,
    };
    const scenarioFor: Record<string, string> = {
      'benign-family-call.mp3': 'genuine-family-stress',
      'cloned-emergency.mp3': 'cloned-grandparent',
      'digital-arrest.mp3': 'digital-arrest-cbi',
      'otp-bank-scam.mp3': 'human-otp-bank',
    };
    for (const [file, entry] of Object.entries(fixture.files)) {
      const label = labelFor[file] ?? 0;
      acousticRows.push({
        file,
        scenario: scenarioFor[file] ?? 'unknown',
        label: label === 1 ? 'scam' : 'benign',
        originalMean: entry.original.mean,
        originalMax: entry.original.max,
        degradedMean: entry.telephony8kAlaw.mean,
        deltaMean: entry.deltaMean,
      });
      acousticOriginal.push({ label, score: entry.original.mean });
      acousticDegraded.push({ label, score: entry.telephony8kAlaw.mean });
    }
    acousticRows.sort((a, b) => a.originalMean - b.originalMean);
  }

  return {
    corpus: corpusSummary(),
    arms,
    cadenceSensitivity: UPDATE_INTERVAL_SWEEP_SECONDS.map((updateIntervalSeconds) => {
      // Enough tail updates to cover the wall-clock budget at this cadence.
      const tail = detectionBudgetUpdatesFor(updateIntervalSeconds) + 8;
      const arm = buildArm(
        `cadence-${updateIntervalSeconds}s`,
        '',
        episodes,
        (episode) => {
          const updates = runEpisodeUpdates(episode, acousticForEpisode(episode, fixture), {
            updateIntervalSeconds,
            tailUpdates: tail,
          });
          return {
            turnScores: updates.map((u) => ({ label: u.label, score: u.riskIndex })),
            updateScores: updates.map((u) => ({
              label: u.label,
              score: u.riskIndex,
              elapsedSeconds: u.elapsedSeconds,
            })),
          };
        },
        { threshold: CHALLENGE_THRESHOLD },
      );
      return {
        updateIntervalSeconds,
        detectionBudgetUpdates: detectionBudgetUpdatesFor(updateIntervalSeconds),
        detectionRate: arm.detectionRate,
        falsePositiveRate: arm.falsePositiveRate,
        medianDetectionLatencySeconds: arm.medianDetectionLatencySeconds,
        prAuc: arm.prAuc,
        rocAuc: arm.rocAuc,
      };
    }),
    acoustic: {
      available: Boolean(fixture),
      method: fixture?.method ?? 'fixture unavailable',
      rows: acousticRows,
      rocAucOriginal: acousticOriginal.length ? rocAuc(acousticOriginal) : 0,
      rocAucDegraded: acousticDegraded.length ? rocAuc(acousticDegraded) : 0,
      note:
        'N = 4 real recordings, all synthesised by the same text-to-speech engine. The acoustic channel is therefore a *diagnostic*, not a statistically powered benchmark, and the ROC-AUC below is indicative only.',
    },
    spikes: runSpikeTests(episodes, fixture),
  };
}
