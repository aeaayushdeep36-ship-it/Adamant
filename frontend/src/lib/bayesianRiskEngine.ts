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
  options?: { promptInjectionDetected?: boolean; explanation?: string },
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

  // Acoustic anomalies only shift log-odds upward when behavioral evidence >= 0.25
  const acousticShift = evidenceE >= 0.25 ? 1.4 * (acousticFactorA - 0.5) : 0;
  const deltaL = 4.2 * (evidenceE - 0.32) + acousticShift;

  const nextLogOdds =
    FORGETTING_LAMBDA * prev.logOdds +
    (1 - FORGETTING_LAMBDA) * PRIOR_LOG_ODDS +
    deltaL;

  let riskIndex = Math.round(100 / (1 + Math.exp(-nextLogOdds)));
  let triggerReason =
    options?.explanation?.trim() ||
    'Evaluating vocal and conversational signals.';

  // Hard Responsible-AI Safety Cap: acoustic anomaly alone NEVER triggers CHALLENGE
  if (evidenceE < 0.25 && riskIndex > 54) {
    riskIndex = 54;
    triggerReason =
      'Acoustic anomalies detected without coercive intent — capped at Caution.';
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
