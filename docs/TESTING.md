# Testing & Verification Strategy (TESTING.md) — Adamant

**Test Framework:** Vitest (`tests/core.test.ts` — 28 tests, `tests/benchmark.test.ts` — 47 tests) + Manual Pre-Submission Judge Walkthrough

Because Adamant makes strong **safety and privacy guarantees**, automated tests focus on the four invariants that judges will scrutinize most closely: (1) PII redaction completeness, (2) the "never Red Alert on acoustic alone" fusion rule, (3) event-gating & `429` graceful fallback, and (4) zero false alarms on genuine stressed family calls.

```bash
cd frontend
npm test               # 28 core invariant tests
npm run test:benchmark # 47 benchmark assertions
npm run test:all       # both suites (75 tests)
```

---

## 1. Unit Test Matrix (`tests/core.test.ts`)

| Test Suite | Invariants Verified |
| :--- | :--- |
| **`piiScrubber`** | Strips 10-digit & international phone numbers, currency amounts (`$4,500`, `₹50,000`, `2000 dollars`), 4–8 digit OTP/PIN codes, 8–19 digit account/card numbers, emails, configured family contact names, and returns exact redaction counts for the Privacy Inspector. |
| **`localPreFilter`** | Accurately scores `urgency`, `secrecy`, `paymentPressure`, and `impersonation` on scam transcripts; returns low behavioral risk (`< 30`) on a genuine stressed family call without secrecy or payment demands; triggers immediate API gate spike when severe cues appear. |
| **`fusionEngine`** | **Invariant A:** Acoustic score `95` + Behavioral score `10` MUST NOT exceed `VERIFY` (never `CHALLENGE` on acoustic alone). **Invariant B:** Acoustic `75` + Behavioral `50` triggers `CHALLENGE`. **Invariant C:** Acoustic `15` (human voice) + Behavioral `82` (severe OTP/wire + secrecy) triggers `CHALLENGE`. **Invariant D:** Authentic stressed family call (Acoustic `18`, Behavioral `25`) stays `SAFE`. |
| **`rateGate`** | Enforces the `8,500ms` cooldown between normal Gemini Flash-Lite calls while allowing immediate bypass on a local severe-risk spike, preventing free-tier `429` exhaustion. |

---

## 2. Benchmark & Model-Evaluation Tests (`tests/benchmark.test.ts`)

The benchmark is not a demo script — it is an executable specification of what Adamant claims.

| Section | Invariants Verified |
| :--- | :--- |
| **Metric known-answers** | PR-AUC (`1`, `0.5`, `5/6` with the derivation in-line), ROC-AUC (`1`, `0`, `0.5` via Mann–Whitney), the confusion matrix, FPR@TPR, the Youden threshold, ECE, Brier score, the calibration table, selective-prediction coverage/accuracy, and the risk-index→probability map. |
| **Corpus composition** | Version string, benign/scam counts, episode↔turn label consistency, unique IDs, all 9 scam groups present, the spoken prompt-injection detector, and no empty turn text. |
| **Responsible-AI invariants** | `CHALLENGE` is unreachable below `MIN_EVIDENCE_FOR_CHALLENGE` even with acoustic `100`; `E = 0.40` is pinned as the exact lower bound; `E ≥ 0.55` sustained reaches `CHALLENGE`; acoustic alone never exceeds `VERIFY`; decay pulls the risk index back toward the prior; and the caller acknowledgement caps a known caller without suppressing a genuine escalation. |
| **Runner replay semantics** | Longer turns get more updates; the cumulative transcript is what gets scored; the shipped arm's results are stable; per-arm confusion totals reconcile; the `B1` arm keeps its known false positive (`ben-05`); the acoustic spike produces 0/20 false challenges; the behavioural spike is reported; the acknowledgement clears sticky alarms; the detection budget scales with the update interval; latency is measured in wall-clock seconds; and the analyzer's score floor is 8. |
| **Local pre-filter integration** | The regex classifier agrees with the labelled corpus and the payment-lexicon split catches `"send the money"`. |
| **Spike reproducibility** | The spike harness is deterministic across runs. |

---

## 3. Cloudflare Worker Contract Tests

Verify locally using `wrangler dev` before deploying:

1. **Method Guard:** `GET /api/analyze` returns `405 Method Not Allowed`.
2. **Payload Cap:** `POST /api/analyze` with `> 2,500` chars returns `413 Payload Too Large`.
3. **Structured JSON Output:** Valid redacted transcript returns `{ urgency, secrecy, paymentPressure, impersonation, explanation, model, fallback: false }`.
4. **Simulated `429` / Missing Key Fallback:** When `GEMINI_API_KEY` is unset or Gemini returns `429`, Worker returns HTTP `200` with `{ fallback: true, reason: "rate_limited" }` so the frontend transitions seamlessly to the local engine with zero console errors.

---

## 4. Structural & Security Invariant Check

```bash
node scripts/verify_adamant.mjs
```

Asserts, across the whole repository, the properties that must never regress: no audio persistence
paths, no API key in the frontend bundle, correct PII scrubber coverage, `audioBytesStored == 0` in the
Firestore rules, the acoustic hard cap, and the event-gate cooldown. The current run reports
`ALL ADAMANT STRUCTURAL & SECURITY INVARIANT CHECKS PASSED (100%)`.

---

## 5. End-to-End Demo & Judge Checklist (Before Dec 25, 2026, 5:00pm EST)

- [ ] **Scenario 1 (Cloned-Voice Grandparent Scam):** Reaches `CHALLENGE` within 12 seconds; Safe-Word overlay appears; Privacy Inspector shows `[REDACTED_AMOUNT]` and `[FAMILY_MEMBER]`.
- [ ] **Scenario 2 (Human Bank/OTP Scam):** Acoustic score stays low (`< 25`), Behavioral score spikes (`> 80`), fusion still triggers `CHALLENGE` (proving protection against human scammers too).
- [ ] **Scenario 3 (Genuine Stressed Family Call):** Stays `SAFE` throughout; zero false-alarm interruption.
- [ ] **Scenario 4 (Acknowledgement):** Pressing **"I know this caller"** clears the challenge and the risk index drops back below `VERIFY` instead of latching.
- [ ] **Live Microphone Test:** Grants mic permission, displays live waveform, updates rolling 10-second RAM counter, and zeros buffer on "End Call".
- [ ] **Guardian Link — Pairing:** Profile → Generate pairing code → caregiver enters it at `/guardian` → the caregiver's page shows the live risk index and level.
- [ ] **Guardian Link — Incident Sharing:** A logged incident appears in the caregiver's timeline; the transcript shown is the **redacted** one.
- [ ] **Guardian Link — Revocation:** The owner presses **Revoke** → the caregiver's timeline stops updating and the live status goes blank.
- [ ] **Guardian Link — Push:** A `CHALLENGE` produces an ntfy notification on the caregiver's phone containing **only** a risk level and a link — inspect the notification body and confirm there is no transcript.
- [ ] **Guardian Link — Listen In:** "Share call audio" publishes the mic; the caregiver's "Listen in" receives the audio; the caregiver's own mic is **not** published (check that no outgoing track exists).
- [ ] **Responsive & Accessibility Check:** Zero horizontal scroll at `375px` mobile width; all pill buttons ≥ `44px` tall; zero console errors.
