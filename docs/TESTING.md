# Testing & Verification Strategy (TESTING.md) — Adamant

**Test Framework:** Vitest (`tests/core.test.ts`) + Manual Pre-Submission Judge Walkthrough

Because Adamant makes strong **safety and privacy guarantees**, automated tests focus on the four invariants that judges will scrutinize most closely: (1) PII redaction completeness, (2) the "never Red Alert on acoustic alone" fusion rule, (3) event-gating & `429` graceful fallback, and (4) zero false alarms on genuine stressed family calls.

---

## 1. Unit Test Matrix (`tests/core.test.ts`)

| Test Suite | Invariants Verified |
| :--- | :--- |
| **`piiScrubber`** | Strips 10-digit & international phone numbers, currency amounts (`$4,500`, `₹50,000`, `2000 dollars`), 4–8 digit OTP/PIN codes, 8–19 digit account/card numbers, emails, configured family contact names, and returns exact redaction counts for the Privacy Inspector. |
| **`localPreFilter`** | Accurately scores `urgency`, `secrecy`, `paymentPressure`, and `impersonation` on scam transcripts; returns low behavioral risk (`< 30`) on a genuine stressed family call without secrecy or payment demands; triggers immediate API gate spike when severe cues appear. |
| **`fusionEngine`** | **Invariant A:** Acoustic score `95` + Behavioral score `10` MUST NOT exceed `VERIFY` (never `CHALLENGE` on acoustic alone). **Invariant B:** Acoustic `75` + Behavioral `50` triggers `CHALLENGE`. **Invariant C:** Acoustic `15` (human voice) + Behavioral `82` (severe OTP/wire + secrecy) triggers `CHALLENGE`. **Invariant D:** Authentic stressed family call (Acoustic `18`, Behavioral `25`) stays `SAFE`. |
| **`rateGate`** | Enforces the `8,500ms` cooldown between normal Gemini Flash-Lite calls while allowing immediate bypass on a local severe-risk spike, preventing free-tier `429` exhaustion. |

---

## 2. Cloudflare Worker Contract Tests

Verify locally using `wrangler dev` before deploying:

1. **Method Guard:** `GET /api/analyze` returns `405 Method Not Allowed`.
2. **Payload Cap:** `POST /api/analyze` with `> 2,500` chars returns `413 Payload Too Large`.
3. **Structured JSON Output:** Valid redacted transcript returns `{ urgency, secrecy, paymentPressure, impersonation, explanation, model, fallback: false }`.
4. **Simulated `429` / Missing Key Fallback:** When `GEMINI_API_KEY` is unset or Gemini returns `429`, Worker returns HTTP `200` with `{ fallback: true, reason: "rate_limited" }` so the frontend transitions seamlessly to the local engine with zero console errors.

---

## 3. End-to-End Demo & Judge Checklist (Before Dec 7, 2026)

- [ ] **Scenario 1 (Cloned-Voice Grandparent Scam):** Reaches `CHALLENGE` within 12 seconds; Safe-Word overlay appears; Privacy Inspector shows `[REDACTED_AMOUNT]` and `[FAMILY_MEMBER]`.
- [ ] **Scenario 2 (Human Bank/OTP Scam):** Acoustic score stays low (`< 25`), Behavioral score spikes (`> 80`), fusion still triggers `CHALLENGE` (proving protection against human scammers too).
- [ ] **Scenario 3 (Genuine Stressed Family Call):** Stays `SAFE` throughout; zero false-alarm interruption.
- [ ] **Live Microphone Test:** Grants mic permission, displays live waveform, updates rolling 10-second RAM counter, and zeros buffer on "End Call".
- [ ] **Responsive & Accessibility Check:** Zero horizontal scroll at `375px` mobile width; all pill buttons ≥ `44px` tall; zero console errors.
