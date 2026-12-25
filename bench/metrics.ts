/**
 * Zero-dependency binary-classification metrics for the Adamant benchmark.
 *
 * Everything here is implemented from scratch so the benchmark has no npm
 * supply-chain surface and can be re-run by a judge with `npm run benchmark`.
 * All functions are pure and deterministic.
 *
 * Conventions:
 * - `score` is a *higher means more scam-like* continuous score.
 * - `prob` is a calibrated probability in [0, 1] where 1 = "scam".
 * - `label` is 1 = positive (scam / social-engineering pressure), 0 = negative.
 */

export interface LabeledScore {
  label: 0 | 1;
  score: number;
}

export interface Confusion {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  /** Fraction of predicted-positive items that are actually positive. */
  precision: number;
  /** Fraction of actual-positive items that were predicted positive. */
  recall: number;
  /** Fraction of actual-negative items that were predicted positive. */
  falsePositiveRate: number;
  f1: number;
  accuracy: number;
}

export interface CalibrationBin {
  lower: number;
  upper: number;
  count: number;
  meanProbability: number;
  empiricalFrequency: number;
  gap: number;
}

export interface SelectivePrediction {
  /** Fraction of items the system answered (did not abstain on). */
  coverage: number;
  /** Accuracy among the answered items. */
  accuracy: number;
  /** Fraction of all items the system abstained on. */
  abstentionRate: number;
  /** Items that would have been wrong if answered. */
  errorsAbstained: number;
}

function safeDiv(num: number, den: number): number {
  return den === 0 ? 0 : num / den;
}

/**
 * Average Precision (a.k.a. area under the precision–recall curve with the
 * step-wise interpolation scikit-learn uses by default).
 *
 * Samples are sorted by descending score; ties are broken conservatively by
 * grouping equal scores so that a tie never inflates the score.
 */
export function prAuc(items: LabeledScore[]): number {
  const positives = items.filter((i) => i.label === 1).length;
  if (positives === 0) return 0;

  const sorted = [...items].sort((a, b) => b.score - a.score);
  let ap = 0;
  let tp = 0;
  let fp = 0;
  let prevRecall = 0;

  for (let i = 0; i < sorted.length; i += 1) {
    let groupEnd = i;
    while (groupEnd + 1 < sorted.length && sorted[groupEnd + 1].score === sorted[i].score) {
      groupEnd += 1;
    }

    let groupTp = 0;
    for (let j = i; j <= groupEnd; j += 1) {
      if (sorted[j].label === 1) groupTp += 1;
    }
    const groupFp = groupEnd - i + 1 - groupTp;

    tp += groupTp;
    fp += groupFp;
    const recall = tp / positives;
    const precision = safeDiv(tp, tp + fp);
    ap += (recall - prevRecall) * precision;
    prevRecall = recall;
    i = groupEnd;
  }

  return ap;
}

/**
 * ROC-AUC via the Mann–Whitney U statistic with mid-ranks for ties.
 * Equivalent to the trapezoidal area under the ROC curve.
 */
export function rocAuc(items: LabeledScore[]): number {
  const positives = items.filter((i) => i.label === 1);
  const negatives = items.filter((i) => i.label === 0);
  if (positives.length === 0 || negatives.length === 0) return 0.5;

  const ranked = [...items]
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      // Ascending: rank 1 is the LOWEST score, which is the convention the
      // Mann–Whitney U formula below assumes.
      if (a.item.score !== b.item.score) return a.item.score - b.item.score;
      return a.index - b.index;
    });

  // Assign average ranks (1 = lowest score) to tie groups.
  const ranks = new Array<number>(ranked.length).fill(0);
  let start = 0;
  while (start < ranked.length) {
    let end = start;
    while (end + 1 < ranked.length && ranked[end + 1].item.score === ranked[start].item.score) {
      end += 1;
    }
    const avgRank = (start + end) / 2 + 1;
    for (let i = start; i <= end; i += 1) ranks[i] = avgRank;
    start = end + 1;
  }

  let rankSum = 0;
  for (let i = 0; i < ranked.length; i += 1) {
    if (ranked[i].item.label === 1) rankSum += ranks[i];
  }

  const u = rankSum - (positives.length * (positives.length + 1)) / 2;
  return u / (positives.length * negatives.length);
}

/** Confusion matrix at a score threshold (`score >= threshold` predicts positive). */
export function confusionAt(items: LabeledScore[], threshold: number): Confusion {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (const item of items) {
    const predicted = item.score >= threshold ? 1 : 0;
    if (predicted === 1 && item.label === 1) tp += 1;
    else if (predicted === 1 && item.label === 0) fp += 1;
    else if (predicted === 0 && item.label === 0) tn += 1;
    else fn += 1;
  }
  const precision = safeDiv(tp, tp + fp);
  const recall = safeDiv(tp, tp + fn);
  return {
    tp,
    fp,
    tn,
    fn,
    precision,
    recall,
    falsePositiveRate: safeDiv(fp, fp + tn),
    f1: safeDiv(2 * precision * recall, precision + recall),
    accuracy: safeDiv(tp + tn, items.length),
  };
}

/**
 * False-positive rate at the threshold that achieves at least `targetTpr`.
 * Returns 1 when no threshold reaches the target recall.
 */
export function fprAtTpr(items: LabeledScore[], targetTpr: number): number {
  const positives = items.filter((i) => i.label === 1).length;
  if (positives === 0) return 1;

  const thresholds = [...new Set(items.map((i) => i.score))].sort((a, b) => b - a);
  let best = { tpr: 0, fpr: 1, threshold: thresholds[0] ?? 0 };
  for (const threshold of thresholds) {
    const c = confusionAt(items, threshold);
    const tpr = c.recall;
    if (tpr >= targetTpr && c.falsePositiveRate < best.fpr) {
      best = { tpr, fpr: c.falsePositiveRate, threshold };
    }
  }
  if (best.tpr < targetTpr) return 1;
  return best.fpr;
}

/** Threshold that maximises Youden's J (sensitivity + specificity − 1). */
export function bestThresholdByYouden(items: LabeledScore[]): number {
  const thresholds = [...new Set(items.map((i) => i.score))].sort((a, b) => b - a);
  let bestThreshold = thresholds[0] ?? 0;
  let bestJ = -Infinity;
  for (const threshold of thresholds) {
    const c = confusionAt(items, threshold);
    const j = c.recall + (1 - c.falsePositiveRate) - 1;
    if (j > bestJ) {
      bestJ = j;
      bestThreshold = threshold;
    }
  }
  return bestThreshold;
}

/**
 * Expected Calibration Error with `bins` equal-width probability buckets.
 * `probabilities[i]` is the predicted probability and `labels[i]` the outcome.
 */
export function expectedCalibrationError(
  probabilities: number[],
  labels: (0 | 1)[],
  bins = 5,
): number {
  if (probabilities.length !== labels.length || probabilities.length === 0) return 0;

  const buckets: { probs: number[]; labs: number[] }[] = Array.from({ length: bins }, () => ({
    probs: [],
    labs: [],
  }));

  probabilities.forEach((p, i) => {
    const clamped = Math.max(0, Math.min(1, p));
    const idx = Math.min(bins - 1, Math.floor(clamped * bins));
    buckets[idx].probs.push(clamped);
    buckets[idx].labs.push(labels[i]);
  });

  let ece = 0;
  const n = probabilities.length;
  for (const bucket of buckets) {
    if (bucket.probs.length === 0) continue;
    const meanProb = bucket.probs.reduce((a, b) => a + b, 0) / bucket.probs.length;
    const empirical = bucket.labs.reduce((a, b) => a + b, 0) / bucket.labs.length;
    ece += (bucket.probs.length / n) * Math.abs(meanProb - empirical);
  }
  return ece;
}

/** Per-bin calibration table for the report artifacts. */
export function calibrationTable(
  probabilities: number[],
  labels: (0 | 1)[],
  bins = 5,
): CalibrationBin[] {
  const buckets: { probs: number[]; labs: number[] }[] = Array.from({ length: bins }, () => ({
    probs: [],
    labs: [],
  }));

  probabilities.forEach((p, i) => {
    const clamped = Math.max(0, Math.min(1, p));
    const idx = Math.min(bins - 1, Math.floor(clamped * bins));
    buckets[idx].probs.push(clamped);
    buckets[idx].labs.push(labels[i]);
  });

  return buckets.map((bucket, idx) => {
    const lower = idx / bins;
    const upper = (idx + 1) / bins;
    if (bucket.probs.length === 0) {
      return { lower, upper, count: 0, meanProbability: 0, empiricalFrequency: 0, gap: 0 };
    }
    const meanProbability = bucket.probs.reduce((a, b) => a + b, 0) / bucket.probs.length;
    const empiricalFrequency = bucket.labs.reduce((a, b) => a + b, 0) / bucket.labs.length;
    return {
      lower,
      upper,
      count: bucket.probs.length,
      meanProbability,
      empiricalFrequency,
      gap: meanProbability - empiricalFrequency,
    };
  });
}

/** Brier score — mean squared error of the predicted probability. */
export function brierScore(probabilities: number[], labels: (0 | 1)[]): number {
  if (probabilities.length !== labels.length || probabilities.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < probabilities.length; i += 1) {
    const p = Math.max(0, Math.min(1, probabilities[i]));
    sum += (p - labels[i]) ** 2;
  }
  return sum / probabilities.length;
}

/**
 * Selective-prediction (coverage/accuracy) curve.
 *
 * The system abstains on any item whose score falls inside the uncertainty
 * band `[low, high]`. Coverage is the share of items it still answered.
 */
export function selectivePrediction(
  items: LabeledScore[],
  low: number,
  high: number,
): SelectivePrediction {
  let answered = 0;
  let correct = 0;
  let abstained = 0;
  let errorsAbstained = 0;
  const threshold = (low + high) / 2;

  for (const item of items) {
    const inBand = item.score > low && item.score < high;
    if (inBand) {
      abstained += 1;
      if ((item.score >= threshold ? 1 : 0) !== item.label) errorsAbstained += 1;
      continue;
    }
    answered += 1;
    if ((item.score >= threshold ? 1 : 0) === item.label) correct += 1;
  }

  return {
    coverage: safeDiv(answered, items.length),
    accuracy: safeDiv(correct, answered),
    abstentionRate: safeDiv(abstained, items.length),
    errorsAbstained,
  };
}

/** Descriptive statistics for a numeric sample. */
export function summarise(values: number[]): {
  n: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  p90: number;
} {
  if (values.length === 0) {
    return { n: 0, mean: 0, median: 0, min: 0, max: 0, p90: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const median =
    sorted.length % 2 === 0
      ? (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
      : sorted[(sorted.length - 1) / 2];
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(0.9 * sorted.length))];
  return {
    n: sorted.length,
    mean,
    median,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    p90,
  };
}

/** Convert a 0–100 risk index into a probability-like value for calibration metrics. */
export function riskIndexToProbability(riskIndex: number): number {
  return Math.max(0, Math.min(1, riskIndex / 100));
}
