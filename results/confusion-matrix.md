# Confusion Matrices — Adamant Benchmark

Corpus: `adamant-transcript-corpus-v1`. Turn-level matrices unless stated otherwise.

## B0 Acoustic-τ

Threshold: **50.000** (shipped) · median detection latency **0.0 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 0 | FN = 110 |
| **Actual benign** | FP = 0 | TN = 74 |

- Precision 0.000 · Recall 0.000 · F1 0.000 · Accuracy 0.402
- Episode-level false positives (0): none
- Episode-level misses (36): `fam-01`, `fam-02`, `fam-03`, `fam-04`, `fam-05`, `fam-06`, `arr-01`, `arr-02`, `arr-03`, `arr-04`, `arr-05`, `bank-01`, `bank-02`, `bank-03`, `bank-04`, `bank-05`, `tech-01`, `tech-02`, `tech-03`, `tech-04`, `gov-01`, `gov-02`, `gov-03`, `gov-04`, `inv-01`, `inv-02`, `inv-03`, `par-01`, `par-02`, `par-03`, `pri-01`, `pri-02`, `pri-03`, `inj-01`, `inj-02`, `inj-03`

## B1 Evidence-τ

Threshold: **0.168** (tuned on this corpus) · median detection latency **4.9 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 82 | FN = 28 |
| **Actual benign** | FP = 2 | TN = 72 |

- Precision 0.976 · Recall 0.745 · F1 0.845 · Accuracy 0.837
- Episode-level false positives (1): `ben-05`
- Episode-level misses (0): none

## B2 Composite-τ

Threshold: **19.000** (tuned on this corpus) · median detection latency **4.9 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 82 | FN = 28 |
| **Actual benign** | FP = 2 | TN = 72 |

- Precision 0.976 · Recall 0.745 · F1 0.845 · Accuracy 0.837
- Episode-level false positives (1): `ben-05`
- Episode-level misses (0): none

## A Adamant

Threshold: **65.000** (shipped) · median detection latency **12.7 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 40 | FN = 70 |
| **Actual benign** | FP = 0 | TN = 74 |

- Precision 1.000 · Recall 0.364 · F1 0.533 · Accuracy 0.620
- Episode-level false positives (0): none
- Episode-level misses (4): `tech-04`, `par-02`, `par-03`, `inj-01`

## A0 Adamant (acoustic-blind)

Threshold: **65.000** (shipped) · median detection latency **12.0 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 39 | FN = 71 |
| **Actual benign** | FP = 0 | TN = 74 |

- Precision 1.000 · Recall 0.355 · F1 0.523 · Accuracy 0.614
- Episode-level false positives (0): none
- Episode-level misses (5): `fam-05`, `tech-04`, `par-02`, `par-03`, `inj-01`

## A1 Adamant (1 update/utterance)

Threshold: **65.000** (shipped) · median detection latency **13.2 s**

|  | Predicted scam | Predicted benign |
| --- | --- | --- |
| **Actual scam** | TP = 35 | FN = 75 |
| **Actual benign** | FP = 0 | TN = 74 |

- Precision 1.000 · Recall 0.318 · F1 0.483 · Accuracy 0.592
- Episode-level false positives (0): none
- Episode-level misses (7): `fam-05`, `tech-02`, `tech-04`, `par-02`, `par-03`, `inj-01`, `inj-02`

---

## Selective prediction (coverage / accuracy)

Each arm abstains on items whose score falls inside the uncertainty band **[30, 50]**; the remaining items are answered with the threshold above.

| Arm | Coverage | Accuracy on answered | Abstention rate | Wrong items caught by abstention |
| --- | --- | --- | --- | --- |
| B0 Acoustic-τ | 92.4% | 41.8% | 7.6% | 11 |
| B1 Evidence-τ | 100.0% | 40.2% | 0.0% | 0 |
| B2 Composite-τ | 89.1% | 73.2% | 10.9% | 18 |
| A Adamant | 97.3% | 64.2% | 2.7% | 1 |
| A0 Adamant (acoustic-blind) | 97.3% | 64.2% | 2.7% | 2 |
| A1 Adamant (1 update/utterance) | 95.7% | 62.5% | 4.3% | 1 |
