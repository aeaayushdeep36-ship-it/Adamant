# Product Requirements Document (PRD) — Adamant

**Project Name:** Adamant  
**Tagline:** Privacy-First Voice-Cloning & Urgency Scam Co-Pilot  
**Target Event:** [SLAY HACKS 2026](https://slayy-hacks.devpost.com/) (Submission Deadline: December 7, 2026 @ 2:00 PM PST)  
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
2. **Behavioral Social-Engineering Signal (PII-Redacted Edge AI):** Transcribes speech locally, strips all Personally Identifiable Information (PII) on-device, and scores the anonymized text window across four manipulation dimensions (`urgency`, `secrecy`, `payment_pressure`, `impersonation`) using an event-gated **Gemini Flash-Lite** Worker proxy.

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
- **1-Click Call Simulator:** Ships with three realistic, deterministic test scenarios so anyone can test Adamant immediately:
  1. *Cloned-Voice Grandparent Emergency* (High acoustic anomaly + high urgency/secrecy/wire demand → **Red Alert**).
  2. *Human Bank/OTP Urgency Scam* (Low acoustic anomaly + severe payment/OTP/secrecy pressure → **Red Alert** via behavioral override).
  3. *Genuine Stressed Family Call* (Moderate urgency, zero secrecy/payment demand, authentic voice → **Green / Safe** to prove low false positives).

### FR-2: Local PII-Redacted Split & Live Privacy Inspector
- All raw audio stays strictly inside the browser; **0 bytes of audio** are transmitted to Cloudflare or Gemini.
- Client-side `piiScrubber` strips names, phone numbers, currency amounts, bank/card numbers, OTP codes, and street addresses before any API call.
- A live **Privacy Inspector** drawer displays side-by-side: (a) local raw transcript buffer (ephemeral RAM) and (b) exact redacted JSON payload sent to the Cloudflare Worker.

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

---

## 5. Non-Functional Requirements

- **Hosting Cost:** $0/month on Cloudflare Pages (free tier) + Cloudflare Workers (free tier, 100k req/day).
- **Latency:** Local pre-filter + acoustic scoring `< 150ms`; Gemini Flash-Lite edge round-trip `< 1.5s`.
- **Accessibility:** WCAG AAA text contrast (≥7:1 for body/alert copy), minimum 16px body text, ≥44px touch targets, reduced-motion support.
- **Privacy Guarantee:** Zero server-side database, zero call recordings, zero raw audio uploads, zero third-party analytics trackers.

---

## 6. Success Metrics (SLAY HACKS Judging Alignment)

| Rubric Criterion | Weight | How Adamant Wins |
| :--- | :--- | :--- |
| **Innovation & Creativity** | 30 pts | Solves the single-classifier deepfake brittleness problem via corroborated acoustic + behavioral fusion and non-blocking Safe-Word verification. |
| **Technical Execution & Complexity** | 30 pts | Cloudflare-native edge proxy, Web Audio DSP + optional ONNX hook, client-side PII scrubber, event-gated Gemini Flash-Lite JSON schema, automated Vitest suite. |
| **Design & User Experience** | 20 pts | Gallery-airy Google Labs-inspired interface built specifically for senior calm and clarity (zero neon AI slop). |
| **Presentation & Impact** | 20 pts | Live 1-click simulator + Privacy Inspector drawer make the 2–4 minute demo self-evident and verifiable in real time. |
