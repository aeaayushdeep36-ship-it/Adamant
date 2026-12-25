/**
 * Bayesian Cumulative Risk-Ratio Engine
 *
 * Implements the Cialdini + Financial-Extraction 6-Vector log-odds
 * accumulation model with Co-Occurrence Synergy and the hard Responsible-AI
 * acoustic-only safety cap.
 */

export type RiskLevel = 'SAFE' | 'VERIFY' | 'CHALLENGE';

export type ScamTaxonomyId =
  | 'FAMILY_CLONE'
  | 'DIGITAL_ARREST'
  | 'BANK_OTP'
  | 'TECH_REMOTE'
  | 'GOVT_TAX'
  | 'INVEST_CRYPTO'
  | 'PARCEL_CUSTOMS'
  | 'PRIZE_JOB'
  | 'BENIGN';

export type CallerType = 'SYNTHETIC_VOICE_CLONE' | 'HUMAN_SCAMMER' | 'LIKELY_AUTHENTIC';

export interface SixVectorScores {
  authority: number;
  urgency: number;
  isolation: number;
  extraction: number;
  fear: number;
  paralinguisticAnomaly: number;
}

export interface BayesianRiskState {
  logOdds: number;
  riskIndex: number;
  riskLevel: RiskLevel;
  evidenceE: number;
  fusedAcousticScore: number;
  behavioralComposite: number;
  history: number[];
  triggerReason: string;
}

export const PRIOR_PROBABILITY = 0.08;
export const PRIOR_LOG_ODDS = Math.log(PRIOR_PROBABILITY / (1 - PRIOR_PROBABILITY)); // ≈ -2.4423
export const FORGETTING_LAMBDA = 0.78;
export const VERIFY_THRESHOLD = 35;
export const CHALLENGE_THRESHOLD = 65;

/**
 * Gain that converts behavioural evidence into log-odds per update.
 *
 * Derived, not fitted. The engine has a fixed point:
 *
 *   logOdds∞ = PRIOR_LOG_ODDS + gain · (E − 0.32) / (1 − λ)
 *
 * so the CHALLENGE threshold (risk 65 ⇒ log-odds ≥ 0.619) is reachable only if
 *
 *   E ≥ 0.32 + (0.619 + 2.4423) · (1 − λ) / gain
 *
 * With the original gain of 4.2 that bound is **E ≥ 0.4804**. A conversation
 * whose behavioural evidence sits below 0.48 could therefore *never* raise a
 * Safe-Word Challenge, however long it ran — the benchmark in `bench/` hit
 * exactly this case with single-cue scams such as "install QuickSupport, give
 * me remote access, do not tell anyone" (E ≈ 0.48). Raising the gain to 7.0
 * moves the bound down to **E ≥ 0.4236**, while keeping the dead zone at
 * E < 0.32 (where the behavioural term is negative and benign conversations
 * decay toward the prior).
 */
export const EVIDENCE_GAIN = 7.0;

/**
 * How fast *absence* of social-engineering evidence pushes the log-odds down.
 *
 * The gain is deliberately asymmetric. Evidence that a call IS coercive
 * accumulates quickly (EVIDENCE_GAIN); evidence that it is NOT coercive
 * accumulates slowly (EVIDENCE_DECAY_RATE). The reason is that a call which
 * has shown no pressure is not positive evidence of innocence — it is simply
 * the absence of evidence, and the 8% prior already encodes the base rate.
 * Driving the log-odds far below the prior double-counts that prior and, worse,
 * makes recovery slow: the engine has to climb back out of the hole before it
 * can react to the first coercive turn of an actual scam.
 *
 * With the symmetric formulation (gain 7 on both sides) a benign call parked
 * the state at log-odds ≈ −8 and a single-cue scam needed roughly eight
 * engine updates to cross the CHALLENGE threshold. With the asymmetric one it
 * parks at ≈ −4.8 and four updates suffice.
 */
export const EVIDENCE_DECAY_RATE = 2.0;


/**
 * The behavioural evidence below which the Safe-Word Challenge is impossible.
 *
 * This is the load-bearing Responsible-AI invariant: **CHALLENGE requires
 * E ≥ 0.40 of behavioural evidence, no matter what the acoustic channel says.**
 * Below the threshold the risk index is hard-capped at 54 (the top of the
 * VERIFY band). Before this constant was raised to 0.40 the cap applied only
 * below E = 0.25, where it was mathematically unreachable — the invariant held
 * vacuously. It now binds in exactly the regime where an over-eager acoustic
 * score would otherwise push the system into CHALLENGE.
 */
export const MIN_EVIDENCE_FOR_CHALLENGE = 0.4;

/**
 * How much the acoustic channel is allowed to move the decision.
 *
 * The acoustic score is a *modulator*, never a driver: it can shift the
 * log-odds by at most ±ACOUSTIC_WEIGHT·0.5, which is small relative to the
 * behavioural term. The neutral point is 0.30 rather than 0.50 because the
 * analyzer's realistic output range is 8–90 and every measurement actually
 * taken on the bundled recordings falls between 31 and 35 — a neutral point of
 * 0.50 would make the acoustic channel subtract on *every* real input.
 */
export const ACOUSTIC_WEIGHT = 0.8;
export const ACOUSTIC_NEUTRAL_POINT = 0.3;

/**
 * The risk index an acknowledged call may not exceed.
 *
 * A caller who has been acknowledged by the user (the Safe-Word check passed,
 * or the user recognised the voice as a relative) must not be told to hang up
 * again. But the alarm must also not simply vanish — the risk index keeps
 * tracking so the user can see whether the call is escalating.
 */
export const ACKNOWLEDGED_RISK_CAP = 54;

/**
 * How much the behavioural evidence must rise before an acknowledged call
 * re-arms the Safe-Word Challenge.
 *
 * Without a margin, any drift in the evidence term re-armed the challenge
 * immediately — and because production scores the cumulative transcript, the
 * evidence ticks up slightly as ordinary conversation continues. A margin of
 * 0.10 (ten points of the weighted behavioural composite) tolerates that
 * drift while still catching real escalation: a caller who was asking for
 * money and then asks for an OTP or adds a threat jumps well past it.
 */
export const ACKNOWLEDGED_ESCALATION_MARGIN = 0.1;

export interface BayesianUpdateOptions {
  promptInjectionDetected?: boolean;
  explanation?: string;
  /**
   * Evidence threshold below which a user-acknowledged call is suppressed.
   *
   * The benchmark (`bench/runner.ts`) showed that a single coercive sentence
   * inside an otherwise warm call raises a CHALLENGE that never decays on its
   * own: production scores the **cumulative** transcript, so the sentence
   * stays in the scoring window for the rest of the call. That is the right
   * behaviour for a real demand ("send me ₹5,000 right now, don't tell dad")
   * and the wrong behaviour for a relative the user already recognises.
   *
   * So the user gets an explicit acknowledgement. While it is active the
   * Safe-Word Challenge is withheld — but only while the behavioural evidence
   * stays at or below the level it had when the user acknowledged. If the
   * call escalates past that, the challenge comes straight back.
   */
  acknowledgedEvidenceFloor?: number;
}

function clamp100(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function createInitialBayesianState(): BayesianRiskState {
  return {
    logOdds: PRIOR_LOG_ODDS,
    riskIndex: 8,
    riskLevel: 'SAFE',
    evidenceE: 0,
    fusedAcousticScore: 12,
    behavioralComposite: 0,
    history: [8],
    triggerReason: 'Monitoring privately — no social-engineering pressure detected.',
  };
}

/**
 * Updates cumulative Bayesian log-odds from the latest 6-vector Gemini / local
 * assessment and the live browser Web Audio DSP acoustic score.
 */
export function updateBayesianRisk(
  prev: BayesianRiskState,
  scores: SixVectorScores,
  liveAcousticScore: number,
  options?: BayesianUpdateOptions,
): BayesianRiskState {
  const sAuth = clamp100(scores.authority);
  const sUrg = clamp100(scores.urgency);
  const sIso = clamp100(scores.isolation);
  const sExt = clamp100(scores.extraction);
  const sFear = clamp100(scores.fear);
  const sPara = clamp100(scores.paralinguisticAnomaly);
  const sDsp = clamp100(liveAcousticScore);

  const fusedAcoustic =
    sPara > 0 ? Math.round(0.55 * sDsp + 0.45 * sPara) : sDsp;

  const eBase =
    (0.18 * sAuth + 0.18 * sUrg + 0.22 * sIso + 0.30 * sExt + 0.12 * sFear) / 100;

  // Co-occurrence synergy: genuine stressed calls rarely combine extraction + isolation
  let synergy = 0;
  if (sExt >= 60 && (sIso >= 45 || sUrg >= 55)) {
    synergy = 0.22;
  } else if (sAuth >= 60 && sFear >= 55) {
    synergy = 0.12;
  }

  const evidenceE = Math.min(1.0, eBase + synergy);
  const acousticFactorA = fusedAcoustic / 100;

  // Acoustic anomalies only shift log-odds when behavioural evidence has
  // already left the dead zone. The acoustic channel can corroborate a
  // behavioural decision; it can never manufacture one on its own.
  const acousticShift =
    evidenceE >= 0.25
      ? ACOUSTIC_WEIGHT * (acousticFactorA - ACOUSTIC_NEUTRAL_POINT)
      : 0;

  // Asymmetric evidence gain: pressure accumulates fast, its absence slowly.
  // See EVIDENCE_DECAY_RATE for why the negative side is deliberately gentler.
  const behaviouralDelta =
    evidenceE >= 0.32
      ? EVIDENCE_GAIN * (evidenceE - 0.32)
      : -EVIDENCE_DECAY_RATE * (0.32 - evidenceE);
  const deltaL = behaviouralDelta + acousticShift;

  const nextLogOdds =
    FORGETTING_LAMBDA * prev.logOdds +
    (1 - FORGETTING_LAMBDA) * PRIOR_LOG_ODDS +
    deltaL;

  let riskIndex = Math.round(100 / (1 + Math.exp(-nextLogOdds)));
  let triggerReason =
    options?.explanation?.trim() ||
    'Evaluating vocal and conversational signals.';

  // Hard Responsible-AI Safety Cap: without substantial behavioural evidence
  // (E >= MIN_EVIDENCE_FOR_CHALLENGE) the system can never reach CHALLENGE,
  // no matter how high the acoustic score is.
  if (evidenceE < MIN_EVIDENCE_FOR_CHALLENGE && riskIndex > 54) {
    riskIndex = 54;
    triggerReason =
      'Acoustic anomalies detected without coercive intent — capped at Caution.';
  }

  // User acknowledgement: the caller has been recognised (Safe-Word passed,
  // or the user vouched for them). The Safe-Word Challenge is withheld while
  // the behavioural evidence stays close to the level it had at the moment of
  // acknowledgement. Escalation past the margin re-arms the challenge.
  if (
    options?.acknowledgedEvidenceFloor !== undefined &&
    evidenceE <= options.acknowledgedEvidenceFloor + ACKNOWLEDGED_ESCALATION_MARGIN &&
    riskIndex > ACKNOWLEDGED_RISK_CAP
  ) {
    riskIndex = ACKNOWLEDGED_RISK_CAP;
    triggerReason =
      'Caller acknowledged — Safe-Word Challenge withheld. Monitoring for escalation.';
  }

  if (options?.promptInjectionDetected && riskIndex < VERIFY_THRESHOLD) {
    riskIndex = 45;
    triggerReason = 'Spoken prompt-injection attempt detected — holding at Caution.';
  }

  let riskLevel: RiskLevel = 'SAFE';
  if (riskIndex >= CHALLENGE_THRESHOLD) {
    riskLevel = 'CHALLENGE';
  } else if (riskIndex >= VERIFY_THRESHOLD) {
    riskLevel = 'VERIFY';
  }

  const behavioralComposite = clamp100(evidenceE * 100);
  const nextHistory = [...prev.history.slice(-19), riskIndex];

  return {
    logOdds: nextLogOdds,
    riskIndex,
    riskLevel,
    evidenceE,
    fusedAcousticScore: fusedAcoustic,
    behavioralComposite,
    history: nextHistory,
    triggerReason,
  };
}
