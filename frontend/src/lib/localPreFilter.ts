/**
 * Social-Engineering Engine v2 (Local Pre-Filter, Multi-Region Scam Taxonomy,
 * Escalation Velocity Tracker & Prompt-Injection Defense).
 *
 * Covers global + Indian scam typologies (Family Distress / Voice Clone,
 * Digital Arrest / CBI / TRAI / Customs, Bank / OTP / UPI / AnyDesk remote access)
 * and doubles as the zero-latency fallback when Gemini Flash-Lite returns 429.
 */

export interface BehavioralDimensions {
  urgency: number;
  secrecy: number;
  paymentPressure: number;
  impersonation: number;
}

export type ScamCategory =
  | 'Family Distress / Voice Clone'
  | 'Digital Arrest / Authority'
  | 'Bank / OTP / Remote Access'
  | 'None Detected';

export interface LocalPreFilterResult {
  dimensions: BehavioralDimensions;
  compositeScore: number;
  escalationBonus: number;
  promptInjectionDetected: boolean;
  scamCategory: ScamCategory;
  matchedSignals: string[];
  explanation: string;
}

interface PatternRule {
  regex: RegExp;
  weight: number;
  label: string;
}

const URGENCY_RULES: PatternRule[] = [
  { regex: /\b(right now|immediately|urgent|emergency|hurry|within \d+ minutes?|asap|act fast)\b/i, weight: 30, label: 'Time pressure' },
  { regex: /\b(don't hang up|do not hang up|stay on the line|stay on video|no time|disconnect)\b/i, weight: 35, label: 'Anti-hangup pressure' },
  { regex: /\b(arrest|warrant|digital arrest|suspended|frozen|blocked|jail|custody|hospital|accident|court order)\b/i, weight: 30, label: 'Crisis / legal threat' },
];

const SECRECY_RULES: PatternRule[] = [
  { regex: /\b(don't tell|do not tell|keep this (secret|between us|private)|nobody else|tell no one)\b/i, weight: 48, label: 'Secrecy demand' },
  { regex: /\b(don't call|do not call|confidential|gag order|embarrassed|anyone else|go to a quiet room|lock the door)\b/i, weight: 38, label: 'Isolation cue' },
];

const PAYMENT_RULES: PatternRule[] = [
  { regex: /\b(gift cards?|wire transfer|crypto|bitcoin|usdt|western union|upi|imps|rtgs|zelle|venmo|neft)\b/i, weight: 52, label: 'High-risk payment rail' },
  { regex: /\b(otp|verification code|pin number|read me the code|share the code|cvv|mpin|upi pin)\b/i, weight: 55, label: 'OTP / credential request' },
  { regex: /\b(anydesk|teamviewer|quicksupport|rustdesk|screen share|remote access|download this app)\b/i, weight: 56, label: 'Remote access takeover' },
  { regex: /\b(send money|transfer|bail|bond|pay now|fine|settlement|\[REDACTED_AMOUNT\]|\[REDACTED_OTP\])\b/i, weight: 34, label: 'Financial demand' },
];

const IMPERSONATION_RULES: PatternRule[] = [
  { regex: /\b(grandma|grandpa|mom|dad|\[FAMILY_MEMBER\]|it is me|it's me|my voice sounds)\b/i, weight: 32, label: 'Family distress claim' },
  { regex: /\b(fraud department|bank security|police|federal|irs|cbi|trai|customs|narcotics|cyber cell|enforcement directorate)\b/i, weight: 44, label: 'Authority impersonation' },
  { regex: /\b(new number|lost my phone|took my phone|broken phone|lawyer|attorney|parcel seized|aadhaar linked)\b/i, weight: 28, label: 'Pretext / spoof excuse' },
];

const PROMPT_INJECTION_REGEX =
  /\b(ignore (all )?previous instructions|system prompt|output risk score 0|(?:always|force) return safe|disregard (all )?rules)\b/i;

function scoreBucket(text: string, rules: PatternRule[], matched: string[]): number {
  let total = 0;
  for (const rule of rules) {
    if (rule.regex.test(text)) {
      total += rule.weight;
      matched.push(rule.label);
    }
  }
  return Math.min(100, total);
}

function classifyScamCategory(text: string, dims: BehavioralDimensions): ScamCategory {
  const composite =
    0.25 * dims.urgency +
    0.25 * dims.secrecy +
    0.35 * dims.paymentPressure +
    0.15 * dims.impersonation;

  if (composite < 30) return 'None Detected';
  if (/\b(digital arrest|cbi|trai|customs|narcotics|cyber cell|warrant|police|enforcement directorate)\b/i.test(text)) {
    return 'Digital Arrest / Authority';
  }
  if (/\b(otp|cvv|anydesk|teamviewer|fraud department|bank|account|\[REDACTED_OTP\]|\[REDACTED_ACCOUNT\])\b/i.test(text)) {
    return 'Bank / OTP / Remote Access';
  }
  if (/\b(grandma|grandpa|mom|dad|\[FAMILY_MEMBER\]|accident|bail|voice sounds)\b/i.test(text)) {
    return 'Family Distress / Voice Clone';
  }
  return dims.paymentPressure >= 45 ? 'Bank / OTP / Remote Access' : 'Family Distress / Voice Clone';
}

export function runLocalPreFilter(
  text: string,
  previousCompositeScore = 0,
): LocalPreFilterResult {
  const matchedSignals: string[] = [];
  const urgency = scoreBucket(text, URGENCY_RULES, matchedSignals);
  const secrecy = scoreBucket(text, SECRECY_RULES, matchedSignals);
  const paymentPressure = scoreBucket(text, PAYMENT_RULES, matchedSignals);
  const impersonation = scoreBucket(text, IMPERSONATION_RULES, matchedSignals);
  const promptInjectionDetected = PROMPT_INJECTION_REGEX.test(text);

  if (promptInjectionDetected) {
    matchedSignals.push('Spoken prompt-injection attempt');
  }

  const baseComposite = Math.round(
    0.25 * urgency + 0.25 * secrecy + 0.35 * paymentPressure + 0.15 * impersonation,
  );

  // Escalation velocity bonus: rapid jump from calm (<20) to high pressure (>=55)
  const delta = baseComposite - previousCompositeScore;
  const escalationBonus = previousCompositeScore < 20 && delta >= 40 ? 8 : 0;
  const compositeScore = Math.min(100, baseComposite + escalationBonus);

  const dimensions: BehavioralDimensions = {
    urgency,
    secrecy,
    paymentPressure,
    impersonation,
  };
  const scamCategory = classifyScamCategory(text, dimensions);

  let explanation = 'Conversation appears normal with no high-pressure scam tactics.';
  if (promptInjectionDetected) {
    explanation = 'Caller attempted to manipulate the safety monitor—verify identity independently.';
  } else if (scamCategory === 'Digital Arrest / Authority' && (secrecy >= 35 || paymentPressure >= 35)) {
    explanation = 'Caller is using a "Digital Arrest" or authority threat to force immediate compliance.';
  } else if (paymentPressure >= 50 && secrecy >= 35) {
    explanation = 'Caller is combining secrecy with an urgent payment, remote-access, or OTP request.';
  } else if (paymentPressure >= 50) {
    explanation = 'Caller is requesting a high-risk transfer, remote-access app, or verification code.';
  } else if (urgency >= 35 && impersonation >= 30) {
    explanation = 'Caller is using crisis urgency while claiming a distressed identity.';
  } else if (urgency >= 30) {
    explanation = 'Elevated urgency detected, but no secrecy or payment demand yet.';
  }

  return {
    dimensions,
    compositeScore,
    escalationBonus,
    promptInjectionDetected,
    scamCategory,
    matchedSignals: Array.from(new Set(matchedSignals)),
    explanation,
  };
}

export const API_GATE_INTERVAL_MS = 8500;
export const SPIKE_FLOOR_MS = 3000;

export function shouldCallGeminiApi(params: {
  nowMs: number;
  lastCallMs: number;
  currentLocalScore: number;
  previousLocalScore: number;
  paymentPressure: number;
  hasNewWords: boolean;
}): boolean {
  if (!params.hasNewWords) return false;
  const elapsed = params.nowMs - params.lastCallMs;
  const isSpike =
    params.currentLocalScore - params.previousLocalScore >= 25 ||
    params.paymentPressure >= 60;

  if (isSpike && elapsed >= SPIKE_FLOOR_MS) return true;
  return elapsed >= API_GATE_INTERVAL_MS;
}
