# System Architecture (ARCHITECTURE.md) — Adamant

**Deployment Target:** 100% Free Tier on **Cloudflare Pages** (Static React/Vite SPA) + **Cloudflare Workers** (Stateless Edge Proxy to Gemini Flash-Lite)

---

## 1. High-Level Architecture Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  USER BROWSER (Cloudflare Pages SPA — Raw Audio NEVER Leaves This Box)     │
│                                                                            │
│  [Mic / 1-Click Simulator]                                                 │
│         │                                                                  │
│         ▼                                                                  │
│  [10s Rolling PCM RAM Ring Buffer] ──(Zero-filled on call end)             │
│         │                                                                  │
│         ├───────────────────────────────┐                                  │
│         ▼                               ▼                                  │
│  [Acoustic Artifact Analyzer]    [Local Transcription]                     │
│  (Web Audio DSP + Optional       (Web Speech API / transformers.js)        │
│   ONNX Wav2Vec2 Anti-Spoof)             │                                  │
│         │                               ▼                                  │
│         │                        [Client-Side PII Scrubber]                │
│         │                        (Strips names, phones, OTPs, amounts)     │
│         │                               │                                  │
│         │                    ┌──────────┴──────────┐                       │
│         │                    ▼                     ▼                       │
│         │           [Local Pre-Filter]     [Privacy Inspector UI]          │
│         │           (<10ms heuristic &     (Shows raw vs. scrubbed JSON)   │
│         │            8.5s Event Gate)                                      │
│         │                    │                                             │
│         │                    │ HTTPS POST (Redacted text ONLY, <=2.5KB)    │
│         │                    ▼                                             │
│         │           ┌──────────────────────────────────────────┐           │
│         │           │ CLOUDFLARE WORKER (/api/analyze)         │           │
│         │           │ • CORS + Payload Validation              │           │
│         │           │ • GEMINI_API_KEY (Encrypted Secret)      │           │
│         │           │ • Calls Gemini Flash-Lite JSON Schema    │           │
│         │           │ • Graceful 429 → fallback: true          │           │
│         │           └───────────────────┬──────────────────────┘           │
│         │                               │ JSON Risk Dimensions             │
│         ▼                               ▼                                  │
│  ┌──────────────────────────────────────────────────────────┐              │
│  │ CORROBORATED FUSION ENGINE (fusionEngine.ts)             │              │
│  │ • Never CHALLENGE on Acoustic alone                      │              │
│  │ • SAFE (0-34) | VERIFY (35-64) | CHALLENGE (65-100)      │              │
│  └──────────────────────────┬───────────────────────────────┘              │
│                             ▼                                              │
│  [Calm Senior UI: Non-Blocking Family Safe-Word Challenge + 1-Tap Callback]│
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Why This Architecture Solves All 4 Hackathon Pitfalls

1. **100% Cloudflare Free-Tier Native:** Eliminates Python/PyTorch servers (which cannot run on Cloudflare Workers free tier) by executing audio DSP/ONNX and transcription inside the browser while using Cloudflare Workers purely as a fast, zero-cold-start JSON proxy.
2. **Zero Privacy Contradiction:** Raw audio stays in a 10-second browser RAM ring buffer and is never transmitted. Only PII-scrubbed text reaches the Worker—and judges can verify this live in the **Privacy Inspector**.
3. **Rate-Limit Resilient (`429`-Proof):** Event-gated Worker calls (8.5s cooldown + spike trigger) combined with **Gemini Flash-Lite** (`gemini-3.5-flash-lite`) keep usage well inside free-tier limits, with automatic local-engine failover if a `429` ever occurs.
4. **False-Positive Resistant Fusion:** Single-model acoustic detectors are vulnerable to telephony codecs and older voices. Adamant's fusion rule caps acoustic-only anomalies at `VERIFY` (amber nudge) and requires behavioral corroboration—or severe standalone social-engineering cues—to raise the calm **Safe-Word Challenge**.

---

## 3. Corroborated Fusion Logic (`fusionEngine.ts`)

```text
behavioralComposite = 0.25 * urgency
                    + 0.25 * secrecy
                    + 0.35 * paymentPressure
                    + 0.15 * impersonation

if (behavioralComposite >= 70 || (paymentPressure >= 75 && (urgency >= 50 || secrecy >= 50))) {
  // Severe social engineering catches BOTH cloned-voice AND human scammers
  fusedScore = Math.max(behavioralComposite, 72)
} else if (behavioralComposite < 25) {
  // HARD INVARIANT: Never trigger Red Alert (CHALLENGE) on acoustic score alone
  fusedScore = Math.min(54, Math.round(0.45 * acousticScore + 0.55 * behavioralComposite))
} else {
  // Corroborated dual-signal fusion
  fusedScore = Math.round(0.42 * acousticScore + 0.58 * behavioralComposite)
}
```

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
