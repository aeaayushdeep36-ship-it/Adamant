# Adamant — Privacy-First Voice-Cloning & Urgency Scam Co-Pilot

Built for **[SLAY HACKS 2026](https://slayy-hacks.devpost.com/)** · Cloudflare Pages + Cloudflare Workers + Firebase + Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)

## Live Deployment
- **Frontend (Cloudflare Pages):** https://adamant-9gi.pages.dev
- **Edge AI Proxy (Cloudflare Workers):** https://adamant-worker.lookingforit.workers.dev
- **Health Probe:** https://adamant-worker.lookingforit.workers.dev/api/health

---

## What Adamant Does

Adamant protects seniors and families from AI voice-cloning and social-engineering phone scams with **two explicit transport modes**, so the user chooses how much ever leaves the device:

| Mode | What leaves the device | AI used |
| --- | --- | --- |
| **Strict — Text Only** *(default)* | PII-redacted transcript only. **Zero bytes of audio.** | Gemini Flash-Lite on redacted text |
| **Ephemeral Audio** | Rolling ~2.8 s 16 kHz mono WAV chunks + redacted text. Never persisted. | Gemini Flash-Lite multimodal (audio + text) |

Both modes are inspectable in real time in the **Privacy Inspector**, which renders the exact JSON payload sent to the edge.

1. **100% Cloudflare-Native Edge Architecture:** In-browser 10-second rolling PCM RAM buffer + Web Audio acoustic analysis on **Cloudflare Pages**, paired with a stateless **Cloudflare Worker** proxy for **Gemini Flash-Lite**.
2. **Local PII-Redacted Split + Live Privacy Inspector:** Audio is analysed on-device by a hand-written DSP stack (256-point FFT, no ML dependency) and never written to disk. Deterministic PII redaction strips names, phone numbers, OTPs, account numbers, and currency amounts before anything is sent — verifiable in real time via the **Privacy Inspector**. In the default **Strict — Text Only** mode, no audio bytes leave the browser at all.
3. **Event-Gated Flash-Lite Calling + `429` Fallback:** Calls Gemini Flash-Lite at most once every 8.5 seconds (or immediately on a local risk spike), with seamless failover to the local behavioral engine if rate limits trigger.
4. **Corroborated Dual-Signal Fusion:** Never raises a Red Alert from acoustic deepfake score alone. Requires acoustic + behavioral corroboration (or severe standalone payment/OTP + secrecy cues) and responds with a calm, non-blocking **Family Safe-Word Challenge** and a one-tap **Call Real Family Member** button that hands the trusted number to the phone's dialer via a `tel:` link.
5. **Guardian Link — the family gets a second screen:** A relative pairs with the protected user using an 8-character code read aloud over the phone (15-minute TTL, single use), then sees the **live risk index** and the **redacted incidents** the owner chose to share. On a Safe-Word Challenge, an ntfy push reaches the caregiver's phone carrying **a risk level and a link — never the transcript**.
6. **One-Way "Listen In" (WebRTC):** The protected user can share the call with a linked caregiver over a peer-to-peer channel. Their microphone is published; the caregiver's is **not** — so the senior's side of the call cannot be recorded from the far end. The audio is analysed in memory and never stored.

> **Measured behaviour, not marketing.** The acoustic channel is currently a *weak corroborating* signal, not a standalone detector — see [`docs/BENCHMARK.md`](docs/BENCHMARK.md) and [`results/`](results/) for the PR-AUC, ROC-AUC, false-positive rate and calibration numbers produced by the benchmark harness in [`bench/`](bench/).

---

## Documentation (`docs/`)

- [PRD.md](docs/PRD.md) — Product Requirements & SLAY HACKS Rubric Alignment
- [DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) — Google Labs-Inspired Editorial Design System
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — Cloudflare Pages + Workers + In-Browser Pipeline
- [AGENTS.md](docs/AGENTS.md) — Multi-Signal AI Pipeline & Gemini Flash-Lite JSON Schema
- [SECURITY.md](docs/SECURITY.md) — Threat Model, PII Redaction Rules & Worker Security
- [DATABASE.md](docs/DATABASE.md) — Zero-Retention Local-First Storage Specification
- [AI_MODEL_CARD.md](docs/AI_MODEL_CARD.md) — Model Card: Intended Use, Provenance, Evaluation, Limitations
- [BENCHMARK.md](docs/BENCHMARK.md) — Benchmark Method, Arms, Results & Threats to Validity
- [CODE_STYLE.md](docs/CODE_STYLE.md) — TypeScript, React & CSS Conventions
- [TESTING.md](docs/TESTING.md) — Automated Invariant Tests & Judge Walkthrough

---

## Quick Start (Free Cloudflare Deployment)

### 1. Deploy the Cloudflare Worker (`worker/`)
```bash
cd worker
npm install
npx wrangler secret put GEMINI_API_KEY
npx wrangler deploy
```

### 2. Run & Deploy the Frontend (`frontend/`)
```bash
cd frontend
npm install
# Set VITE_WORKER_URL=https://adamant-worker.<your-subdomain>.workers.dev in .env
npm run dev
npm run build   # Deploy dist/ to Cloudflare Pages (Free Tier)
```

### 3. Run Automated Unit Tests
```bash
cd frontend
npm test              # 28 invariant tests — engine, DSP, PII, Worker
npm run test:benchmark # 47 benchmark assertions — metrics, corpus, engine invariants
npm run test:all      # both suites
```

### 4. Reproduce the Benchmark
```bash
cd frontend
npm run benchmark     # regenerates results/*.json + results/*.md — offline, deterministic
```

### 5. Enable the Guardian Link
The Guardian Link works as soon as the Firestore rules are deployed (`firebase deploy --only firestore:rules`) —
the `pairingCodes`, `guardianLinks` and `liveStatus` collections are already covered by
[`firestore.rules`](firestore.rules).

1. The protected user opens **Profile → Guardian Link → Generate pairing code** and reads the 8-character
   code to their caregiver (15-minute TTL, single use).
2. The caregiver signs in at **`/guardian`**, enters the code, and is linked.
3. The caregiver sees the live risk index and the shared redacted incident timeline.
4. To enable push alerts, the caregiver generates an ntfy topic in the Guardian panel. The topic is
   **24 random bytes (~192 bits)** — treat it as a secret. Set `VITE_NTFY_BASE_URL` to point at a
   self-hosted ntfy instance if you want basic-auth protection.

See [`docs/BENCHMARK.md`](docs/BENCHMARK.md) for the method and [`docs/AI_MODEL_CARD.md`](docs/AI_MODEL_CARD.md) for the evaluation and the limitations.
