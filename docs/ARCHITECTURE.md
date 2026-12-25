# System Architecture (ARCHITECTURE.md) — Adamant

**Deployment Target:** 100% Free Tier on **Cloudflare Pages** (Static React/Vite SPA) + **Cloudflare Workers** (Stateless Edge Proxy to Gemini Flash-Lite) + **Firebase** (Auth + redacted incident log)

---

## 1. High-Level Architecture Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  USER BROWSER (Cloudflare Pages SPA)                                       │
│                                                                            │
│  [Mic / 1-Click Simulator / Upload]                                        │
│         │                                                                  │
│         ▼                                                                  │
│  [10s Rolling PCM RAM Ring Buffer] ──(zero-filled on call end)             │
│         │                                                                  │
│         ├───────────────────────────────┐                                  │
│         ▼                               ▼                                  │
│  [Acoustic Artifact Analyzer]    [Local Transcription]                     │
│  (hand-written Web Audio DSP:     (Web Speech API / liveTranscriber.ts)    │
│   ZCR, NACF jitter, silence-                                            │
│   boundary energy step,                                                 │
│   spectral flatness, HF rolloff;                                          │
│   256-pt Radix-2 FFT, zero ML deps)                                       │
│         │                               ▼                                  │
│         │                        [Client-Side PII Scrubber]                │
│         │                        (strips names, phones, OTPs, amounts)     │
│         │                               │                                  │
│         │                    ┌──────────┴──────────┐                       │
│         │                    ▼                     ▼                       │
│         │           [Local Pre-Filter]     [Privacy Inspector UI]          │
│         │           (12 weighted regex →   (shows raw vs. scrubbed JSON    │
│         │            4 dims; 8.5s gate)     for the CURRENT mode)           │
│         │                    │                                             │
│         │                    │                                             │
│         │        ┌───────────┴────────────┐                                │
│         │        │                        │                                │
│  STRICT — TEXT ONLY (DEFAULT)    EPHEMERAL AUDIO (opt-in)                  │
│  redacted TEXT only              redacted TEXT + ~2.8 s 16 kHz WAV chunk   │
│  0 bytes of audio leave          chunk is analysed in memory, never stored │
│         │                        │                                        │
│         │                        │  HTTPS POST                            │
│         ▼                        ▼                                        │
│  ┌──────────────────┐  ┌───────────────────────────────────┐              │
│  │ Worker /api/     │  │ Worker /api/analyze-audio          │              │
│  │ analyze          │  │ • inlineData → Gemini multimodal    │              │
│  │ • Gemini JSON    │  │ • SHA-256 edge cache key            │              │
│  │   responseSchema │  │ • verdict auto-upgrade + verbatim   │              │
│  │ • 429 → fallback │  │   phrase verification               │              │
│  └────────┬─────────┘  └────────────────┬──────────────────┘              │
│           │                             │                                  │
│           ▼                             ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐              │
│  │ BAYESIAN RISK ENGINE (bayesianRiskEngine.ts)             │              │
│  │ • cumulative log-odds, forgetting factor λ = 0.78         │              │
│  │ • Cialdini co-occurrence synergy                         │              │
│  │ • acoustic-only can never reach CHALLENGE (cap 54)       │              │
│  │ • spoken prompt-injection floor 45                       │              │
│  │ • SAFE (0–34) | VERIFY (35–64) | CHALLENGE (65–100)      │              │
│  └──────────────────────────┬───────────────────────────────┘              │
│                             ▼                                              │
│  [Calm Senior UI: Non-Blocking Safe-Word Challenge + tel: callback link]   │
└────────────────────────────────────────────────────────────────────────────┘
```

### The Guardian Link — a second screen for the family

```text
┌───────────────────────────┐      ┌─────────────────────┐      ┌─────────────────────────┐
│  PROTECTED USER           │      │  FIRESTORE          │      │  CAREGIVER              │
│                           │      │                     │      │                         │
│  pairing code (8 chars,   │─────▶│ pairingCodes/{code} │      │  GuardianPage           │
│  read aloud, 15 min TTL)  │      │  list denied        │      │  ├ live risk index      │
│                           │◀─────│ guardianLinks/{uid} │◀─────│  ├ incident timeline    │
│                           │      │                     │      │  └ "Listen in" (WebRTC) │
│  liveStatus/{uid}         │─────▶│ risk index + level  │─────▶│                         │
│  (risk index + level      │      │                     │      │  ntfy push on           │
│   ONLY — no transcript)   │      │ incidents/{id}      │─────▶│  CHALLENGE:             │
│                           │      │  guardianAccess map │      │  level + link,          │
│  "Share call audio"       │══════╪═════════════════════╪══════│  never the transcript   │
│  (mic published, one-way) │      │                     │      │                         │
└───────────────────────────┘      └─────────────────────┘      └─────────────────────────┘
```

Three channels, three different privacy grades:

| Channel | Payload | Path | Stored? |
| :--- | :--- | :--- | :--- |
| Live status | risk index + level | Firestore (`liveStatus`) | Overwritten continuously |
| Incident timeline | redacted transcript of *shared* incidents only | Firestore (`incidents`, `guardianAccess` map) | Until the owner deletes it |
| Caregiver push | risk level + deep link | ntfy | By the ntfy provider, briefly |
| Listen in | live call audio | WebRTC peer-to-peer (PeerJS) | **Never** |

The Guardian Link never widens what Adamant stores: the live status is a number and a word, the push is
a link, and the audio is peer-to-peer and unrecorded. What it changes is *who else gets to see the same
view* — and that is scoped per incident, per guardian, revocable in one click.

---

## 2. Why This Architecture Solves All 4 Hackathon Pitfalls

1. **100% Cloudflare Free-Tier Native:** Eliminates Python/PyTorch servers (which cannot run on Cloudflare Workers free tier) by executing all audio DSP and transcription inside the browser while using Cloudflare Workers purely as a fast, zero-cold-start JSON proxy. The acoustic analyzer is a hand-written DSP stack with **no ML runtime dependency at all**.
2. **Honest, Inspectable Privacy:** The default transport (`Strict — Text Only`) transmits **zero audio bytes**; the opt-in `Ephemeral Audio` mode streams short WAV chunks that the Worker analyses in memory and never writes down. Judges can verify the exact payload live in the **Privacy Inspector**, which renders the real request body for the current mode.
3. **Rate-Limit Resilient (`429`-Proof):** Event-gated Worker calls (8.5 s cooldown + spike trigger) combined with **Gemini Flash-Lite** (`gemini-3.5-flash-lite`) keep usage well inside free-tier limits, with automatic local-engine failover if a `429` ever occurs.
4. **False-Positive Resistant Fusion:** Single-model acoustic detectors are vulnerable to telephony codecs and older voices. Adamant's Bayesian engine only lets the acoustic channel shift log-odds once behavioural evidence clears `E ≥ 0.25`, and an acoustic-only state is hard-capped at risk index **54** — below the `CHALLENGE` threshold of 65. The Safe-Word Challenge therefore requires corroboration.

---

## 3. Fusion Logic (the real implementation)

The fusion is **not** in `fusionEngine.ts` — that module only holds the 13-line acoustic smoothing helper
`fused = 0.65·previous + 0.35·current`. The decision logic lives in
`frontend/src/lib/bayesianRiskEngine.ts`:

```text
fusedAcoustic = sPara > 0 ? 0.55·sDsp + 0.45·sPara : sDsp

eBase = (0.18·sAuth + 0.18·sUrg + 0.22·sIso + 0.30·sExt + 0.12·sFear) / 100

synergy = (sExt ≥ 60 && (sIso ≥ 45 || sUrg ≥ 55)) ? 0.22
        : (sAuth ≥ 60 && sFear ≥ 55)                   ? 0.12
        : 0

evidenceE = min(1.0, eBase + synergy)
acousticShift = evidenceE ≥ 0.25 ? 1.4 · (fusedAcoustic/100 − 0.5) : 0
deltaL = 4.2 · (evidenceE − 0.32) + acousticShift

logOddsₜ = 0.78·logOddsₜ₋₁ + 0.22·PRIOR_LOG_ODDS + deltaL     // PRIOR_LOG_ODDS ≈ −2.4423
riskIndex = round(100 / (1 + e^(−logOddsₜ)))

if (evidenceE < 0.25 && riskIndex > 54) riskIndex = 54   // hard cap: acoustic alone cannot CHALLENGE
if (promptInjectionDetected && riskIndex < 35) riskIndex = 45
if (acknowledged && evidenceE <= acknowledgedFloor + 0.1 && riskIndex > 54) riskIndex = 54
```

The last line is the **caller acknowledgement** path. Adamant scores the *cumulative* transcript, so a
challenge raised on a behavioural spike would otherwise stay latched even after the protected user says
"I know this caller". The benchmark exposed this as a real defect — 20/20 injected spikes produced a
persistent false challenge, and 0/20 cleared on their own. The acknowledgement cap, with a 0.1 evidence
margin so a genuine escalation can still re-arm it, took persistent challenges to **0/20**.

Two properties fall out of this and are asserted in `tests/core.test.ts`:

- **Decay.** The `λ = 0.78` forgetting factor pulls log-odds back toward the prior, so a scare that ends
  fades instead of latching. A genuine stressed call that stops asking for money returns to `SAFE`.
- **Corroboration.** The `E < 0.32` dead zone means a conversation with no coercive intent produces a
  negative `deltaL`; the acoustic score cannot lift it above the 54 cap on its own.

> **Honest limitation.** The 54 cap is *not* the load-bearing protection: with `E = 0` the `deltaL` term is
> already negative, so the cap is unreachable in the acoustic-only case and the invariant holds vacuously.
> The real protection is the `E < 0.32` dead zone plus the forgetting factor. Both are stated this way in
> `docs/AI_MODEL_CARD.md` and measured in `docs/BENCHMARK.md`.

---

## 4. Deployment Workflow (Free Tier)

1. **Deploy Worker:**
   ```bash
   cd worker
   npm install
   npx wrangler secret put GEMINI_API_KEY
   npx wrangler deploy
   ```
2. **Deploy Frontend to Cloudflare Pages:**
   - Connect GitHub repo → Root directory: `frontend` → Build command: `npm run build` → Output directory: `dist`.
   - Set environment variable `VITE_WORKER_URL=https://adamant-worker.<your-subdomain>.workers.dev`.
   - Set the Worker's `ALLOWED_ORIGIN` in `worker/wrangler.toml` to the Pages URL (or the custom domain).
3. **Firebase:** enable Email + Google auth and create a Firestore database, then paste the web config into
   `frontend/src/lib/firebaseSync.ts` (or the corresponding `VITE_FIREBASE_*` variables). Deploy the rules with
   `firebase deploy --only firestore:rules`.
4. **Optional environment variables:**
   - `VITE_NTFY_BASE_URL` — point the caregiver push channel at a self-hosted ntfy instance
     (default: `https://ntfy.sh`). A self-hosted instance can be protected with basic auth.
   - `VITE_WORKER_URL` — the edge proxy URL (already covered in step 2).

The PeerJS broker (`0.peerjs.com:443`, secure) and the STUN server (`stun:stun.l.google.com:19302`) are
public and require no account or configuration. They carry the WebRTC handshake for the Guardian "Listen
in" channel; the media itself flows peer-to-peer wherever the network allows.
