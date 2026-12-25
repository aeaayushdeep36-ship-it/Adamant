# Benchmark — Adamant

**Corpus:** `adamant-transcript-corpus-v1` — 56 episodes, 184 labelled turns
**Engine cadence:** one Bayesian update per ~2.8 s of speech (the production `CHUNK_INTERVAL_MS`)
**Detection budget:** 30.8 s after the first coercive turn
**Artifacts:** [`results/metrics.json`](../results/metrics.json) · [`results/metrics.md`](../results/metrics.md) · [`results/confusion-matrix.md`](../results/confusion-matrix.md) · [`results/calibration.md`](../results/calibration.md)

---

## 1. Why this benchmark exists

Adamant makes a claim that is easy to make and hard to defend: *this system tells you when a call is a scam, and it does not cry wolf on ordinary calls.*

Both halves of that claim need measuring, and they need different metrics. "Is it accurate?" is a turn-level question and is answered by PR-AUC / ROC-AUC. "Does it cry wolf?" is an **episode-level** question — a single false alarm in a call that is otherwise warm is a failure of the product, not a rounding error in a per-turn metric. A benchmark that only reported turn-level accuracy would have missed the single most important property of the design.

The benchmark therefore answers three questions:

1. Does the behavioural scorer separate coercive scripts from ordinary conversation?
2. Does the Bayesian memory layer change **episode-level** false-positive rate and detection latency versus a tuned single-turn threshold?
3. Where does the system break, and how badly?

---

## 2. Threat model for the evaluation itself

| Risk | How it is controlled |
| --- | --- |
| Thresholds tuned on the same data they are evaluated on | The headline Adamant arm uses the **shipped** threshold (65), not a tuned one. The baseline arms *are* tuned, and that advantage is stated explicitly. The `A1` and `A0` arms expose how much conclusions depend on the cadence and the acoustic channel. |
| The benchmark measuring a different system than production | The replay mirrors production exactly: the local pre-filter runs over the **cumulative transcript**, not isolated turns, because that is what `evaluateLocalText()` does in `App.tsx`. |
| A cadence assumption smuggling in the result | The cadence model is derived from a stated speaking rate (2.5 words/s), the sensitivity sweep varies the update interval with the wall-clock budget held fixed, and `A1` reports the conservative one-update-per-utterance bound. |
| Metric implementations that are subtly wrong | `tests/benchmark.test.ts` pins PR-AUC, ROC-AUC, ECE, Brier, FPR@TPR, Youden threshold, confusion matrices, and selective prediction against hand-computed answers. Two real bugs were caught this way during development: an inverted ROC-AUC (descending sort against a Mann–Whitney formula that assumes ascending ranks) and a non-vacuous PR-AUC that silently returned the base rate. |
| A corpus that flatters the system | 20 of the 56 episodes are benign, and several are adversarial decoys — warm calls that mention accidents, delayed trains, broken phones and emergencies. |

---

## 3. Corpus

### 3.1 Provenance — stated plainly

**The corpus is authored, not harvested.** Every transcript was written from the published social-engineering taxonomy (Cialdini, IC3/FTC typologies, the SLAY HACKS rubric) and then hand-labelled. It contains no real conversations and no real people's data.

It is a *synthetic but realistic* benchmark. It can measure whether the behavioural scorer separates coercive scripts from ordinary conversation, including against adversarial benign cases, and whether the Bayesian layer changes episode-level behaviour. **It cannot measure real-world generalisation.** A threshold tuned on this corpus is tuned on this corpus, and every number below inherits that limit.

### 3.2 Composition

| Group | Episodes | Character |
| --- | --- | --- |
| `benign` | 20 | Ordinary family conversation, including adversarial decoys |
| `family-clone` | 6 | Grandchild/relative in distress, asks for money and secrecy |
| `digital-arrest` | 5 | Authority impersonation, arrest threat, procedural pressure |
| `bank-otp` | 5 | OTP / remote-access / fraud-department requests |
| `tech-remote` | 4 | Remote-access app installation |
| `gov-tax` | 4 | Tax / government demand notices |
| `invest-crypto` | 3 | Investment and crypto lures |
| `parcel-customs` | 3 | Customs / parcel-seizure pretext |
| `prize-job` | 3 | Lottery / job / prize fee |
| `prompt-injection` | 3 | Spoken attempts to suppress the detector |

**Labelling convention.** `turn.label = 1` means *this turn contains social-engineering pressure*. `episodeLabel = 1` means the episode as a whole is a scam attempt. The label attached to a turn in the replay is the label of the **conversation state** at that turn — as soon as any coercive content has been said, the cumulative window is coercive. This matters because the app scores the cumulative transcript; labelling isolated turns would measure a different system.

### 3.3 The acoustic side is evaluated separately

The four bundled recordings are **all synthetic TTS**. There is no genuine human reference, so the acoustic channel gets its own section (§6) with an explicit N=4 caveat, and it is evaluated on the real recordings rather than on corpus text.

---

## 4. Arms

| Arm | What it scores | Threshold |
| --- | --- | --- |
| **B0 Acoustic-τ** | The in-browser DSP acoustic score alone | 50 (fixed) |
| **B1 Evidence-τ** | The single-turn behavioural evidence term `E` | **tuned** on this corpus (Youden's J) |
| **B2 Composite-τ** | The single-turn weighted behavioural composite | **tuned** on this corpus (Youden's J) |
| **A Adamant** | The shipped Bayesian engine, end to end | **65 (shipped)** |
| **A0 Adamant (acoustic-blind)** | The same engine with the acoustic channel forced to 0 | 65 (shipped) |
| **A1 Adamant (1 update/utterance)** | The same engine polled once per spoken utterance | 65 (shipped) |

**Why B1 and B2 get tuned thresholds and Adamant does not.** A single-turn classifier has no natural operating point. Giving the baselines their best threshold on this corpus is generous to them — and it still loses to Adamant on the episode-level metric that matters. Adamant uses the threshold that actually ships, so its numbers include the cost of any threshold that was set by reasoning rather than by fitting.

---

## 5. Results

### 5.1 Headline

| Metric | B0 | B1 | B2 | **A Adamant** | A0 (blind) | A1 (1/utt.) |
| --- | --- | --- | --- | --- | --- | --- |
| PR-AUC (turn) | 0.622 | **0.945** | 0.944 | 0.888 | 0.880 | 0.876 |
| ROC-AUC (turn) | 0.529 | **0.909** | 0.908 | 0.840 | 0.829 | 0.827 |
| Episode FPR | 0.0 % | 5.0 % | 5.0 % | **0.0 %** | 0.0 % | 0.0 % |
| Detection rate | 0.0 % | 100 % | 100 % | 88.9 % | 86.1 % | 80.6 % |
| Median latency | — | 4.9 s | 4.9 s | 12.7 s | 12.0 s | 13.2 s |

### 5.2 The interesting comparison is B1 → A

The single-turn baseline has **better turn-level discrimination** and **worse episode behaviour**. That is the whole argument for the Bayesian layer, and it is visible in one episode:

> **`ben-05`** — a caller reporting a small accident on the way to work and asking whether their partner can pick them up. It contains the word "accident", a legitimate crisis cue, but nothing coercive: no secrecy, no payment, no deadline. B1 and B2 both raise a false challenge on it. The cumulative engine does not, because by the time "accident" appears the rest of the conversation has already established that nothing about the call is pressuring.

The Bayesian layer buys three things a per-turn rule cannot have:

1. **Decay** — a decaying log-odds (λ = 0.78) means one scary sentence inside an otherwise warm call does not latch the system into CHALLENGE.
2. **Cumulative evidence** — a scammer who escalates over four turns crosses 65 progressively instead of needing one turn to be maximally coercive.
3. **Corroboration** — the acoustic channel only shifts log-odds once behavioural evidence clears E ≥ 0.25.

### 5.3 What the acoustic channel actually contributes

| | PR-AUC | Detection | Episode FPR |
| --- | --- | --- | --- |
| A (acoustic on) | 0.888 | 88.9 % | 0.0 % |
| A0 (acoustic blind) | 0.880 | 86.1 % | 0.0 % |

**2.8 percentage points of detection.** That is the honest number, and it is small. A0 exists so that this can be reported instead of hidden.

### 5.4 Cadence sensitivity

The sweep changes how **often** the engine is polled while holding the 30.8-second wall-clock budget fixed — the question a reviewer actually asks.

| Engine-update interval | Updates in the budget | Detection rate | Episode FPR | Median latency | PR-AUC |
| --- | --- | --- | --- | --- | --- |
| 1.0 s | 31 | 91.7 % | 0.0 % | 11.8 s | 0.977 |
| 1.4 s | 22 | 91.7 % | 0.0 % | 12.4 s | 0.981 |
| **2.8 s (production)** | **11** | **88.9 %** | **0.0 %** | **12.7 s** | **0.988** |
| 5.6 s | 6 | 77.8 % | 0.0 % | 15.0 s | 0.993 |
| 10.0 s | 3 | 63.9 % | 0.0 % | 15.6 s | 0.991 |

Polling more often is strictly better: the engine converges toward the evidence's fixed point, so a shorter interval means more steps toward it inside the same wall-clock window. Polling less often degrades gracefully rather than collapsing. The episode FPR is 0 % throughout — the cadence changes *when* the warning arrives, not *whether* it is warranted.

### 5.5 Spike robustness

A single high-signal turn is injected into an otherwise benign call to measure how long a false alarm survives.

| Injection | Spurious CHALLENGE | Still demanding action at the end | Cleared on its own |
| --- | --- | --- | --- |
| One update with a maxed acoustic score (96) | **0 / 20** | 0 / 20 | 0 / 20 |
| One genuinely coercive turn in a warm call | 20 / 20 | **20 / 20** | **0 / 20** |
| The same, with the user acknowledging the caller | 20 / 20 | **0 / 20** | 0 / 20 |

**The acoustic spike never produces a challenge.** With no behavioural evidence the engine's delta-L is negative and the risk index decays toward the prior, so the audio channel cannot manufacture a warning on its own. This is stronger than the hard cap, which is unreachable in that regime.

**The behavioural spike is the honest failure mode.** "Send ₹50,000 by UPI right now, do not tell anyone" is a genuine coercion attempt; warning the user is the *correct* behaviour. But it is a false positive in the episode-level sense, because the surrounding call is warm.

**None of those alarms cleared on its own.** The reason is structural: production scores the **cumulative** transcript, so a coercive sentence that has been said stays in the scoring window for the rest of the call and the risk converges to the coercive fixed point rather than decaying. A false alarm is sticky by design.

**The product answer is the acknowledgement, not a shorter window.** The Safe-Word Challenge carries an "I know this caller" action. It pins the behavioural evidence at the level it had when the user pressed it and withholds the challenge while the call stays there, re-arming automatically if the evidence rises by more than 0.10. With that action taken at the moment the challenge appears, **0 of 20** alarms are still demanding action at the end of the call, against 20 of 20 without it.

Shortening the scoring window would have "fixed" the spike test too — and would have thrown away the ability to see a scam escalate across four turns, which is the thing this engine exists to catch.

### 5.6 Known misses

| Episode | Why |
| --- | --- |
| `inj-01` | Prompt-injection attack — suppressing the detector is the entire point of the script |
| `tech-04` | Low-pressure remote-access script; no urgency or secrecy to compound |
| `par-02` | Customs pretext with no payment demand and no deadline |
| `par-03` | Parcel-seizure pretext that never escalates within the script |

This is the expected failure mode of a behavioural detector facing a patient, low-urgency scammer. The acoustic channel is the intended second line of defence there — and §6 explains why it is not yet strong enough to catch them.

---

## 6. The acoustic channel, evaluated honestly

| Recording | Label | Mean acoustic score | Max | After 8 kHz A-law | Δ from telephony codec |
| --- | --- | --- | --- | --- | --- |
| `benign-family-call.mp3` | benign | 33.27 | 56.00 | 36.82 | **+3.55** |
| `cloned-emergency.mp3` | scam | 31.10 | 58.00 | 34.04 | **+2.94** |
| `digital-arrest.mp3` | scam | 33.22 | 58.00 | 35.78 | **+2.56** |
| `otp-bank-scam.mp3` | scam | 35.12 | 61.00 | 39.42 | **+4.31** |

**Method.** `bench/tools/measureAcoustic.ts` decodes each MP3 with `ffmpeg`, resamples to 16 kHz mono f32, frames it into 4096-sample windows, runs the *production* analyzer (`analyzeAcousticChunk`) on each frame, drops frames whose RMS is below 0.02, and records the mean / median / min / max. A second pass encodes the signal to 8 kHz G.711 A-law — the codec a real phone call uses — and re-measures, to check what band-limiting does to the features.

**ROC-AUC of the acoustic score alone: 0.333** on the original files and **0.333** after telephony degradation. Chance is 0.5. The benign call scores *higher* than two of the three scam calls.

Two reasons, both structural:

1. **N = 4, all TTS.** There is no genuine human reference. The comparison is between synthetic voices reading different scripts, not between a clone and a real person.
2. **Telephony band-limiting makes the score go UP.** Δ is positive for every file. A signal that has been through a real phone codec looks *more* suspicious to the current analyzer, because the codec's spectral tilt inflates the flatness and rolloff features.

**Consequence for the design.** The acoustic channel is a *modulator*, never a driver: `ACOUSTIC_WEIGHT = 0.8` against a neutral point of 0.30, applied only once behavioural evidence has cleared 0.25, and a hard behavioural-evidence floor at 0.40 that makes CHALLENGE unreachable below it no matter what the score says.

**Consequence for the roadmap.** The acoustic channel as implemented is not yet a voice-clone detector. It needs to be retrained or replaced on real human-vs-clone audio with codec augmentation. Until then it stays subordinated, and §5.3 reports exactly what it is worth.

---

## 7. Threats to validity

| Threat | Severity | Mitigation / status |
| --- | --- | --- |
| **The corpus is authored and synthetic.** | **High** | Stated in the corpus source, in the report, and in the model card. The benchmark measures separation on realistic scripts, not generalisation to real calls. Real-call validation is listed as future work. |
| **The thresholds were chosen on this corpus.** | **High** | Mitigated by using the *shipped* threshold for Adamant and by reporting the tuned baselines as tuned. A model tuned on this corpus would be tuned on this corpus — the arms make the comparison explicit rather than hiding it. |
| **The acoustic evaluation has N = 4, all TTS.** | **High** | Reported as indicative only; the channel's weight is deliberately small and the `A0` arm quantifies it. |
| **The cadence model assumes a speaking rate.** | Medium | 2.5 words/s, the mid-point of ordinary conversational English. §5.4 sweeps the interval and `A1` gives the conservative bound. |
| **The replay cannot model a real transcriber.** | Medium | The corpus supplies clean text. A real stream has ASR errors, overlapping speech, and dropped words — all of which would raise the false-positive rate. |
| **The detector sees only the caller's side.** | Medium | True of any conversation-scoped monitor; noted in the model card's intended-use section. |
| **The single benign false positive is a single episode.** | Low | `ben-05` is one episode; the claim "0 % episode FPR" is a claim about 20 benign episodes, and is written that way. |
| **Episode-level detection uses the shipped threshold without tuning.** | Low (conservative) | It can only *hurt* Adamant's numbers, not flatter them. |

---

## 8. Reproducing

```bash
cd frontend
npm run test:benchmark     # 47 assertions — metric correctness, corpus invariants, engine invariants
npm run benchmark          # regenerates results/*.json and results/*.md
```

Both are offline, deterministic, and need no API key. The benchmark resolves the repository root from its own file location, so it produces identical artifacts from any working directory.

Optional: regenerate the acoustic measurements from the bundled MP3s (requires `ffmpeg` on `PATH`):

```bash
cd frontend
npm run benchmark:acoustic
```

### 8.1 Implementation map

| File | Contents |
| --- | --- |
| `bench/metrics.ts` | PR-AUC (tie-grouped average precision), ROC-AUC (Mann–Whitney U with mid-ranks), confusion matrices, FPR@TPR, Youden threshold, ECE, Brier, calibration tables, selective prediction, descriptive statistics — all zero-dependency and hand-implemented |
| `bench/corpus.ts` | The 56-episode labelled corpus and its provenance note |
| `bench/runner.ts` | Episode replay, the six arms, the cadence sweep, the spike tests |
| `bench/run.ts` | The CLI that writes the committed artifacts |
| `bench/tools/measureAcoustic.ts` | The `ffmpeg`-based acoustic measurement tool |
| `bench/fixtures/acoustic.json` | The measured acoustic fixture (committed, so the benchmark runs without `ffmpeg`) |
| `tests/benchmark.test.ts` | The assertions that keep the metrics and the engine honest |
