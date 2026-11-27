# Adamant — Privacy-First Voice-Cloning & Urgency Scam Co-Pilot

Built for **[SLAY HACKS 2026](https://slayy-hacks.devpost.com/)** · Cloudflare Pages + Cloudflare Workers + Firebase + Gemini 3.5 Flash-Lite (`gemini-3.5-flash-lite`)

## Live Deployment
- **Frontend (Cloudflare Pages):** https://adamant-9gi.pages.dev
- **Edge AI Proxy (Cloudflare Workers):** https://adamant-worker.lookingforit.workers.dev
- **Health Probe:** https://adamant-worker.lookingforit.workers.dev/api/health

---

## What Adamant Does

Adamant protects seniors and families from AI voice-cloning and social-engineering phone scams **without uploading raw call audio to the cloud** and **without triggering false alarms on real emergencies**.

1. **100% Cloudflare-Native Edge Architecture:** In-browser 10-second rolling PCM RAM buffer + Web Audio acoustic analysis on **Cloudflare Pages**, paired with a stateless **Cloudflare Worker** proxy for **Gemini Flash-Lite**.
2. **Local PII-Redacted Split + Live Privacy Inspector:** Raw audio never leaves browser RAM. Local transcription + deterministic PII redaction strips names, phone numbers, OTPs, account numbers, and currency amounts before sending anonymized text to Gemini Flash-Lite—verifiable in real time via the **Privacy Inspector**.
3. **Event-Gated Flash-Lite Calling + `429` Fallback:** Calls Gemini Flash-Lite at most once every 8.5 seconds (or immediately on a local risk spike), with seamless failover to the local behavioral engine if rate limits trigger.
4. **Corroborated Dual-Signal Fusion:** Never raises a Red Alert from acoustic deepfake score alone. Requires acoustic + behavioral corroboration (or severe standalone payment/OTP + secrecy cues) and responds with a calm, non-blocking **Family Safe-Word Challenge** and a one-tap **Call Real Family Member** button.

---

## Documentation (`docs/`)

- [PRD.md](docs/PRD.md) — Product Requirements & SLAY HACKS Rubric Alignment
- [DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md) — Google Labs-Inspired Editorial Design System
- [ARCHITECTURE.md](docs/ARCHITECTURE.md) — Cloudflare Pages + Workers + In-Browser Pipeline
- [AGENTS.md](docs/AGENTS.md) — Multi-Signal AI Pipeline & Gemini Flash-Lite JSON Schema
- [SECURITY.md](docs/SECURITY.md) — Threat Model, PII Redaction Rules & Worker Security
- [DATABASE.md](docs/DATABASE.md) — Zero-Retention Local-First Storage Specification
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
npm test
```
