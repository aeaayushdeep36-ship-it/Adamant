/**
 * Acoustic Score Temporal Smoother
 *
 * Exponential Moving Average (EMA) smoother to prevent single-frame gauge flicker
 * on noisy microphone lines. Risk level scoring and Responsible-AI invariants live
 * exclusively in `bayesianRiskEngine.ts`.
 */

export function smoothAcousticScore(previous: number, current: number, alpha = 0.35): number {
  const clampedPrev = Math.max(0, Math.min(100, previous));
  const clampedCurr = Math.max(0, Math.min(100, current));
  return Math.round(alpha * clampedCurr + (1 - alpha) * clampedPrev);
}
