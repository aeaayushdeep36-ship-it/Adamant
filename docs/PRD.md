# Product Requirements Document (PRD) — Adamant

**Project Name:** Adamant  
**Tagline:** Privacy-First Voice-Cloning & Urgency Scam Co-Pilot  
**Target Event:** [SLAY HACKS 2026](https://slayy-hacks.devpost.com/) (Submission Deadline: **December 25, 2026 @ 5:00 PM EST**)  
**Target Hosting:** Cloudflare Pages (Frontend) + Cloudflare Workers (Edge Proxy) — 100% Free Tier  
**Primary AI Model:** Gemini Flash-Lite (`gemini-3.5-flash-lite` via Google AI Studio API; configurable via `GEMINI_MODEL` for seamless Dec 1, 2026 migration from `gemini-2.5-flash`)

---

## 1. Problem Statement

AI voice cloning has turned traditional "family in distress" and impersonation calls into high-conversion financial traps. According to FBI IC3 2025 data, AI-related fraud generated **22,364 complaints** and **$893 million in losses** ([CyberFence 2026](https://www.cyberfenceplatform.com/blog/ai-voice-cloning-scams-2026/)), while older adults lost **$7.75 billion** to cybercrime in 2025 ([HousingWire 2026](https://www.housingwire.com/articles/fbi-seniors-cybercrime-2025/)). An ORF survey cited by [CyberPeace (2026)](https://cyberpeace.org/resources/blogs?99fd07b9_page=2) found that **47% of Indian adults** (compared to a 25% global average) have experienced or know someone impacted by an AI voice-cloning or deepfake scam.

Existing defenses fail everyday families for three reasons:
1. **Caller-ID blockers are blind to spoofing and cloned voices** once a call is answered.
2. **Single-classifier deepfake audio detectors are brittle** under real-world phone compression and exhibit higher false-positive rates on older speakers ([Adaptive Security 2026](https://www.adaptivesecurity.com/blog/deepfake-audio-detection)).
3. **Commercial consumer suites lock out ordinary devices**—for example, [McAfee Deepfake Detector](https://au.pcmag.com/security-suites/25211/mcafee-total-protection) requires expensive Copilot+ Windows hardware and withdrew Android support for new customers.

---

## 2. Product Vision & Core Value Proposition

**Adamant** is a browser-native, zero-retention call defense co-pilot built for seniors and their families. Instead of relying on a fragile single deepfake detector or uploading private phone audio to the cloud, Adamant fuses **two independent real-time signals**:

1. **Acoustic Artifact Signal (In-Browser):** Analyzes rolling 3–5 second PCM audio windows locally in browser RAM for synthetic vocoder and prosody anomalies.
2. **Behavioral Social-Engineering Signal (PII-Redacted Edge AI):** Transcribes speech locally, strips all Personally Identifiable Information (PII) on-device, and scores the anonymized text window. The local pre-filter scores four manipulation dimensions (`urgency`, `secrecy`, `payment_pressure`, `authority` — displayed as *Authority* because the signal covers both institutional authority and family impersonation), which are mapped into a six-dimensional vector (`authority`, `urgency`, `isolation`, `extraction`, `fear`, `paralinguisticAnomaly`) consumed by the Bayesian risk engine. Scoring uses an event-gated **Gemini Flash-Lite** Worker proxy.

When corroborated risk crosses the threshold, Adamant never forcibly hangs up on a potential real emergency. Instead, it surfaces a calm, high-contrast **Family Safe-Word Challenge** and a one-tap **Call Real Family Member** verification button.

---

## 3. Target Users & Personas

| Persona | Needs | Key Constraints |
| :--- | :--- | :--- |
| **Older Adult / Senior Receiver** | Calm, unambiguous guidance during stressful calls; large tap targets; zero technical jargon. | High cognitive load during panic; may speak or hear over compressed phone speakers; needs ≥44px touch targets and AAA text contrast. |
| **Adult Child / Family Caregiver** | 2-minute one-time setup to configure a shared Family Safe-Word and trusted callback number; confidence that private calls are not recorded. | Needs local-only storage with zero account signup friction. |
| **Hackathon Judge / Evaluator** | Instant 1-click proof of both AI signals, visible PII redaction, and graceful rate-limit handling without needing to set up a microphone or API key. | Evaluates within 2–4 minutes; looks for originality, technical depth, UX polish, and Responsible AI. |

---

## 4. Functional Requirements

### FR-1: Dual Input Modes (Live Mic + 1-Click Call Simulator)
- **Live Microphone Mode:** Captures 16 kHz audio via Web Audio API into a strict rolling 10-second RAM ring buffer (older audio is overwritten and never written to disk).
- **1-Click Call Simulator:** Ships with four realistic, deterministic test scenarios so anyone can test Adamant immediately:
  1. *Cloned-Voice Grandparent Emergency* (High acoustic anomaly + high urgency/secrecy/wire demand → **Red Alert**).
  2. *Human Bank/OTP Urgency Scam* (Low acoustic anomaly + severe payment/OTP/secrecy pressure → **Red Alert** via behavioral override).
  3. *Digital Arrest / CBI Authority Threat* (Authority self-assertion + secrecy + high-value transfer demand → **Red Alert**).
  4. *Genuine Stressed Family Call* (Moderate urgency, zero secrecy/payment demand, authentic voice → **Green / Safe** to prove low false positives).

### FR-2: Local PII-Redacted Split & Live Privacy Inspector
- Audio is analysed on-device by a hand-written DSP stack and is never written to disk.
- **Default transport is `Strict — Text Only`:** **0 bytes of audio** are transmitted to Cloudflare or Gemini; only the PII-redacted transcript is sent.
- An explicit `Ephemeral Audio` mode streams rolling ~2.8 s 16 kHz mono WAV chunks to the Worker for multimodal analysis; those chunks are processed in memory and never persisted. The mode is a user choice, not a silent default.
- Client-side `piiScrubber` strips names, phone numbers, currency amounts, bank/card numbers, OTP codes, and street addresses before any API call.
- A live **Privacy Inspector** drawer displays side-by-side: (a) local raw transcript buffer (ephemeral RAM) and (b) the exact redacted JSON payload sent to the Cloudflare Worker for the *current* mode.

### FR-3: Event-Gated Gemini Flash-Lite Scoring & `429` Fallback
- A zero-latency client-side pre-filter runs on every 3-second chunk.
- Calls to the Cloudflare Worker (`POST /api/analyze`) are gated to **at most once every 8–10 seconds** or immediately upon a local risk spike.
- If Gemini Flash-Lite returns `429 Too Many Requests` or times out, Adamant seamlessly falls back to the local behavioral + acoustic scorer and displays a subtle `Local Fallback Active` status badge without interrupting protection.

### FR-4: Corroborated Dual-Signal Fusion & Non-Blocking Safe-Word UI
- **Never Red Alert on acoustic score alone** (mitigates false positives on older voices and telephony codecs).
- **Risk States:**
  - `SAFE` (0–34): Calm neutral status.
  - `VERIFY` (35–64): Subtle amber banner ("Unusual audio or pressure detected — stay calm").
  - `CHALLENGE` (65–100): Calm, high-contrast **Family Safe-Word Challenge** overlay showing the pre-agreed question/safe-word prompt and a one-tap **Call Real Family Member** action.

### FR-5: Local Family Vault Setup
- Users configure a trusted contact name, verified phone number, and Family Safe-Word prompt stored exclusively in browser `localStorage` (editable/wipeable anytime).

### FR-6: Caller Acknowledgement ("I know this caller")
- The `CHALLENGE` overlay offers a **"I know this caller"** action that tells the engine the protected user has independently verified the caller.
- Adamant scores the *cumulative* transcript, so without this path a challenge raised by a single behavioural spike would latch indefinitely. The acknowledgement caps the risk index at 54 (below `CHALLENGE`) while the evidence term stays within a 0.1 margin, so a **genuine escalation re-arms the challenge immediately**.
- Measured effect (see `docs/BENCHMARK.md`): injected behavioural spikes produced **20/20 persistent false challenges** before this feature and **0/20** after it.

### FR-7: Guardian Link — the family's second screen
- The protected user generates an **8-character pairing code** (confusable-free alphabet, read aloud over the phone), valid for **15 minutes** and **single use**. The caregiver exchanges it at `/guardian` for a link.
- The caregiver sees the **live risk index and level** and the **redacted incidents** the owner explicitly shared — per incident, via a `guardianAccess` map the Firestore rules evaluate server-side.
- On a `CHALLENGE`, an **ntfy** push reaches the caregiver's phone carrying **a risk level and a link — never the transcript**.
- The owner can **revoke** any caregiver at any time; access stops immediately, because both read rules resolve through a single link document.
- **"Share call audio"** opens a **one-way WebRTC** channel: the protected user publishes their microphone, the caregiver's microphone is never published, and the audio is analysed in memory and never stored.

### FR-8: Reproducible Evaluation Harness
- A dependency-free benchmark harness (`bench/`) replays a **56-episode / 184-turn labelled corpus** through **six arms** (acoustic-only, evidence-τ, composite-τ, shipped Adamant, acoustic-blind, and a low-cadence variant) plus spike-robustness and cadence-sensitivity sweeps.
- It reports PR-AUC, ROC-AUC, episode false-positive rate, detection rate under a **fixed 30.8-second wall-clock budget**, median latency, calibration error and Brier score, and writes `results/*.json` and `results/*.md`.
- The same harness is asserted by 47 automated tests, so the published numbers cannot silently drift away from the code.

---

## 5. Non-Functional Requirements

- **Hosting Cost:** $0/month on Cloudflare Pages (free tier) + Cloudflare Workers (free tier, 100k req/day).
- **Latency:** Local pre-filter + acoustic scoring `< 150ms`; Gemini Flash-Lite edge round-trip `< 1.5s`.
- **Accessibility:** WCAG AAA text contrast (≥7:1 for body/alert copy), minimum 16px body text, ≥44px touch targets, reduced-motion support.
- **Privacy Guarantee:** No call recordings, no raw audio persisted, and **no audio transmitted at all in the default Strict — Text Only mode**; zero third-party analytics trackers. Cloud-side state is limited to a redacted incident log (scores, category, redacted transcript) in the user's own Firebase account, deletable at any time.
- **Guardian Scope:** A linked caregiver sees a risk index, a risk level, and the redacted incidents the owner explicitly shared — per incident, revocable at any time. The push channel carries no content, and the "Listen in" audio is peer-to-peer and unrecorded.
- **Auditability:** Every published performance number is produced by a committed harness that runs offline and deterministically, and is asserted by the automated test suite.

---

## 6. Success Metrics (SLAY HACKS Judging Alignment)

| Rubric Criterion | Weight | How Adamant Wins |
| :--- | :--- | :--- |
| **Innovation & Creativity** | 30 pts | Solves the single-classifier deepfake brittleness problem via corroborated acoustic + behavioral fusion and non-blocking Safe-Word verification — then extends it into a **Guardian Link** where the family gets a real-time second screen, a content-free push alert, and a one-way WebRTC listen-in, all without weakening the zero-retention promise. |
| **Technical Execution & Complexity** | 30 pts | Cloudflare-native edge proxy, hand-written Web Audio DSP (zero ML deps), client-side PII scrubber, Bayesian log-odds risk engine, event-gated Gemini Flash-Lite JSON schema, a **query-provable Firestore authorisation model** (map-based `guardianAccess`), PeerJS WebRTC, and a dependency-free six-arm benchmark harness with 75 automated assertions. |
| **Design & User Experience** | 20 pts | Gallery-airy Google Labs-inspired interface built specifically for senior calm and clarity (zero neon AI slop), with a separate Guardian view designed for the *relative*, not the senior. |
| **Presentation & Impact** | 20 pts | Live 1-click simulator + Privacy Inspector drawer make the 2–4 minute demo self-evident and verifiable in real time; `docs/BENCHMARK.md`, `docs/AI_MODEL_CARD.md` and the committed `results/` artefacts let a judge audit the claims instead of taking them on trust. |
