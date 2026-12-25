# Calibration — Adamant Benchmark

Corpus: `adamant-transcript-corpus-v1`. Probabilities are the arm score scaled to [0, 1] (risk index / 100 for Adamant).

**Interpretation.** A gap of 0 means the model's confidence matches the observed frequency in that bucket. Positive gaps mean the system is over-confident in that range.

## B0 Acoustic-τ

ECE@5 = **0.499** · Brier = **0.486**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 170 | 0.080 | 0.582 | -0.502 |
| 0.2 – 0.4 | 14 | 0.332 | 0.786 | -0.454 |

## B1 Evidence-τ

ECE@5 = **0.595** · Brier = **0.593**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 184 | 0.003 | 0.598 | -0.595 |

## B2 Composite-τ

ECE@5 = **0.336** · Brier = **0.261**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 102 | 0.069 | 0.294 | -0.225 |
| 0.2 – 0.4 | 34 | 0.298 | 0.941 | -0.644 |
| 0.4 – 0.6 | 14 | 0.536 | 1.000 | -0.464 |
| 0.6 – 0.8 | 28 | 0.657 | 1.000 | -0.343 |
| 0.8 – 1.0 | 6 | 0.868 | 1.000 | -0.132 |

## A Adamant

ECE@5 = **0.349** · Brier = **0.327**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 136 | 0.035 | 0.456 | -0.421 |
| 0.2 – 0.4 | 3 | 0.263 | 1.000 | -0.737 |
| 0.4 – 0.6 | 4 | 0.448 | 1.000 | -0.552 |
| 0.6 – 0.8 | 5 | 0.726 | 1.000 | -0.274 |
| 0.8 – 1.0 | 36 | 0.969 | 1.000 | -0.031 |

## A0 Adamant (acoustic-blind)

ECE@5 = **0.354** · Brier = **0.332**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 138 | 0.035 | 0.464 | -0.429 |
| 0.2 – 0.4 | 2 | 0.345 | 1.000 | -0.655 |
| 0.4 – 0.6 | 4 | 0.485 | 1.000 | -0.515 |
| 0.6 – 0.8 | 4 | 0.705 | 1.000 | -0.295 |
| 0.8 – 1.0 | 36 | 0.960 | 1.000 | -0.040 |

## A1 Adamant (1 update/utterance)

ECE@5 = **0.359** · Brier = **0.336**

| Predicted probability | Count | Mean predicted | Empirical frequency | Gap |
| --- | --- | --- | --- | --- |
| 0.0 – 0.2 | 138 | 0.043 | 0.464 | -0.421 |
| 0.2 – 0.4 | 3 | 0.283 | 1.000 | -0.717 |
| 0.4 – 0.6 | 8 | 0.460 | 1.000 | -0.540 |
| 0.6 – 0.8 | 4 | 0.750 | 1.000 | -0.250 |
| 0.8 – 1.0 | 31 | 0.985 | 1.000 | -0.015 |

---

## Note on probability semantics

The shipped risk index is a **monotone score**, not a calibrated posterior probability. Its calibration on this corpus is therefore expected to be imperfect, and the table above is reported so that the gap is visible rather than implied. Making the risk index a calibrated probability would require fitting a post-hoc mapping (e.g. isotonic regression) against a labelled corpus large enough to support it — this corpus is not that large, and is explicitly *not* a substitute for real-call validation.
