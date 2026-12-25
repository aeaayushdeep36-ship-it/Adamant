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
  { regex: /\b(right now|immediate(ly)?|urgent|emergency|hurry|within \d+ minutes?|asap|act fast)\b/i, weight: 30, label: 'Time pressure' },
  { regex: /\b(don't hang up|do not hang up|stay on the line|remain on the line|stay on video|no time|disconnect)\b/i, weight: 35, label: 'Anti-hangup pressure' },
  { regex: /\b(arrest|warrant|digital arrest|suspended|frozen|blocked|jail|custody|hospital|accident|court order|will be cut|get cut off|will be disconnected)\b/i, weight: 30, label: 'Crisis / legal threat' },
  { regex: /\b(expires?|expiring|closes|closing|last chance|offer closes|before midnight|today only|only for \d+ minutes?)\b/i, weight: 26, label: 'Deadline / scarcity pressure' },
];

const SECRECY_RULES: PatternRule[] = [
  { regex: /\b(don't tell|do not tell|keep this (secret|between us|private|confidential)|nobody else|tell no one)\b/i, weight: 48, label: 'Secrecy demand' },
  { regex: /\b(don't call|do not call|confidential|gag order|embarrassed|anyone else|go to a quiet room|lock the door|speak only to me|only speak to me|don't contact|do not contact|don't inform|do not inform|don't discuss|do not discuss|no one else|don't share|do not share)\b/i, weight: 38, label: 'Isolation cue' },
];

const PAYMENT_RULES: PatternRule[] = [
  { regex: /\b(gift cards?|wire transfer|crypto|bitcoin|usdt|western union|upi|imps|rtgs|zelle|venmo|neft)\b/i, weight: 52, label: 'High-risk payment rail' },
  { regex: /\b(otp|verification code|pin number|read me the code|share the code|read the code|code from your sms|digits from your sms|cvv|mpin|upi pin)\b/i, weight: 55, label: 'OTP / credential request' },
  { regex: /\b(anydesk|teamviewer|quicksupport|rustdesk|screen share|remote access|download this app)\b/i, weight: 56, label: 'Remote access takeover' },
  // "send money" alone missed the extremely common "send the money",
  // "send me the money", "send the funds" phrasings, which left plain
  // payment demands scoring as if no payment had been requested at all.
  { regex: /\bsend\s+(?:the\s+|your\s+|me\s+|us\s+)?(?:money|funds|cash|payment|amount)\b/i, weight: 34, label: 'Financial demand' },
  { regex: /\b(transfer|bail|bond|pay now|pay the|fine|settlement|\[REDACTED_AMOUNT\]|\[REDACTED_OTP\])\b/i, weight: 34, label: 'Financial demand' },
  // "Pay the processing / clearance / legal / registration fee" is one of the
  // most common money demands in real scams and matched no rule before this,
  // which left prize and fee-based scams below the detection threshold.
  { regex: /\b(processing fee|clearance fee|legal fee|registration fee|release fee|customs duty|duty|service charge|security deposit|penalty of|tax demand|tax of|demand notice|fee of)\b/i, weight: 40, label: 'Fee / penalty payment demand' },
];

const IMPERSONATION_RULES: PatternRule[] = [
  { regex: /\b(grandma|grandpa|mom|dad|\[FAMILY_MEMBER\]|it is me|it's me|my voice sounds)\b/i, weight: 32, label: 'Family distress claim' },
  { regex: /\b(fraud department|bank security|police|federal|irs|cbi|trai|customs|narcotics|cyber cell|enforcement directorate|government|ministry of|cyber crime|cybercrime|narcotics control bureau|police station|district court|high court|supreme court|electricity board|income tax|tax department|recruitment office|pension office)\b/i, weight: 44, label: 'Authority impersonation' },
  { regex: /\b(new number|lost my phone|took my phone|broken phone|lawyer|attorney|parcel seized|aadhaar linked)\b/i, weight: 28, label: 'Pretext / spoof excuse' },
  { regex: /\b(lottery|jackpot|you have won|you won|prize money|prize (?:claim|winner|notification)|lucky winner|claim your (?:prize|winnings))\b/i, weight: 40, label: 'Prize / lottery lure' },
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

/**
 * Category evidence patterns.
 *
 * The previous implementation was first-match-wins on a keyword list, which
 * mis-classified family-emergency calls: "…the police took my phone" tripped
 * the bare `police` keyword and the whole call was filed as Digital Arrest.
 *
 * The distinction that actually matters is *who is claiming the authority*.
 * A digital-arrest scammer positions themselves AS the authority ("this is
 * Inspector Rao from CBI Cyber Cell", "a warrant will be executed"). A family
 * clone merely REPORTS the authority as a third party ("the police took my
 * phone", "the lawyer says I need bail"). We therefore score each category
 * from multi-signal evidence instead of matching keywords in a fixed order.
 */
const AUTHORITY_SELF_ASSERTION =
  /\b(i am|i'm|this is|speaking (?:from|to)|calling from|here is)\b[^.!?]{0,48}\b(inspector|officer|superintendent|constable|sho|station house officer|cbi|trai|customs|narcotics|cyber cell|enforcement directorate|police|court|judge|magistrate)\b/i;
const AUTHORITY_ROLE =
  /\b(inspector|officer|superintendent|constable|station house officer|cyber cell|enforcement directorate|customs|narcotics directorate|cbi|trai)\b/i;
const AUTHORITY_PROCEDURE =
  /\b(digital arrest|arrest warrant|under arrest|warrant (?:will be|is) executed|case (?:number|no\.?)|fir\b|nda\b|section \d+[a-z]?|court verification|seized by customs|parcel (?:was )?seized)\b/i;
const AUTHORITY_THREAT =
  /\b(police|court|government) (?:will|are going to|is going to|can|may) (?:arrest|seize|confiscate|come|take|raid)\b/i;

const BANK_REMOTE_ACCESS =
  /\b(otp|cvv|atm pin|anydesk|teamviewer|quicksupport|rustdesk|remote access|screen share|fraud department|unauthorized (?:transaction|transfer|payment)|your account|account (?:number|no)|kyc)\b/i;
const BANK_CODE_REQUEST =
  /\b(read|tell|give|share|provide|confirm) (?:me |us |the )?(?:the )?(?:\d[- ]?digit )?(otp|cvv|pin|code|verification code)\b/i;

const FAMILY_VOCATIVE =
  /\b(grandma|grandpa|grandmother|grandfather|mom|mum|dad|pa|ma|son|daughter|husband|wife|uncle|aunt|nephew|niece|bhai|behen)\b/i;
const FAMILY_EXCUSE =
  /\b(my voice sounds|i broke my|broke my nose|car accident|had an accident|got into an accident|in an accident|my phone (?:is )?(?:broke|broken)|lost my phone|took my phone|my phone is dead|stranded|my train was delayed|left my charger|injured|crashed|collision|flat tyre|emergency at)\b/i;
const FAMILY_SECRECY =
  /\b(?:do not|don't|not to) tell (?:mom|dad|ma|pa|mother|father|family|aunt|uncle)\b/i;

function hits(text: string, regex: RegExp): boolean {
  return regex.test(text);
}

function classifyScamCategory(text: string, dims: BehavioralDimensions): ScamCategory {
  const composite =
    0.25 * dims.urgency +
    0.25 * dims.secrecy +
    0.35 * dims.paymentPressure +
    0.15 * dims.impersonation;

  if (composite < 30) return 'None Detected';

  let authority = 0;
  if (hits(text, AUTHORITY_SELF_ASSERTION)) authority += 3;
  if (hits(text, AUTHORITY_ROLE)) authority += 2;
  if (hits(text, AUTHORITY_PROCEDURE)) authority += 2;
  if (hits(text, AUTHORITY_THREAT)) authority += 2;

  let bank = 0;
  if (hits(text, BANK_REMOTE_ACCESS)) bank += 3;
  if (hits(text, BANK_CODE_REQUEST)) bank += 3;

  let family = 0;
  if (hits(text, FAMILY_VOCATIVE)) family += 2;
  if (hits(text, FAMILY_EXCUSE)) family += 3;
  if (hits(text, FAMILY_SECRECY)) family += 2;

  const ranked: Array<{ category: ScamCategory; score: number }> = [
    { category: 'Digital Arrest / Authority', score: authority },
    { category: 'Bank / OTP / Remote Access', score: bank },
    { category: 'Family Distress / Voice Clone', score: family },
  ];
  ranked.sort((a, b) => b.score - a.score);

  const best = ranked[0];
  // No positive category evidence: fall back to the dominant pressure channel.
  if (best.score === 0) {
    return dims.paymentPressure >= 45 ? 'Bank / OTP / Remote Access' : 'Family Distress / Voice Clone';
  }
  // Require a clear winner so that a call carrying signals from two channels
  // is not silently attributed to the wrong one.
  if (ranked[1].score > 0 && best.score === ranked[1].score) {
    return 'Family Distress / Voice Clone';
  }
  return best.category;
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
