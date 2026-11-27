# Data & Storage Specification (DATABASE.md) — Adamant

**Storage Architecture:** Zero-Retention, Local-First (No Server-Side Database)

Adamant intentionally **does not provision a cloud database** (no D1, no Postgres, no Firebase, no S3 audio buckets). Eliminating persistent server-side storage is both a core **Responsible AI privacy guarantee** and a zero-cost reliability advantage on Cloudflare's free tier.

---

## 1. Storage Tiers & Lifecycle

| Data Category | Storage Location | Retention TTL | Leaves Device? | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Raw PCM Audio Buffer** | Browser RAM (`Float32Array` ring buffer) | **10 seconds** (rolling overwrite) | **Never** | Acoustic spectral/prosodic analysis & local transcription |
| **Unredacted Transcript Window** | Browser RAM (React state) | **Session only** (wiped on call end / tab close) | **Never** | Shown locally to user and inside Privacy Inspector |
| **PII-Redacted Transcript Window** | Ephemeral HTTPS POST body to Cloudflare Worker | **0 seconds** (processed in memory, never logged) | Yes (redacted only) | Behavioral social-engineering scoring via Gemini Flash-Lite |
| **Family Safe-Word Vault** | Browser `localStorage` (`adamant_vault_v1`) | Persistent until user edits or clicks "Wipe Local Data" | **Never** | Stores trusted contact name, verified phone number, and Safe-Word prompt |
| **Demo Simulation Scenarios** | Bundled static TypeScript constants | Static build asset | N/A | Deterministic 1-click judge demo without external DB calls |

---

## 2. Client-Side Schema (`localStorage`)

### Key: `adamant_vault_v1`

```typescript
export interface FamilyVaultConfig {
  version: 1;
  protectedUserName: string;       // e.g. "Grandma Meera"
  trustedContactName: string;      // e.g. "Aarav (Son)"
  trustedContactPhone: string;     // e.g. "+91 98765 43210"
  safeWordQuestion: string;        // e.g. "What is the name of our first dog?"
  safeWordAnswerHint: string;      // e.g. "Biscuit (never say this out loud first)"
  updatedAt: string;               // ISO-8601 timestamp
}
```

### Key: `adamant_prefs_v1`

```typescript
export interface AdamantPreferences {
  version: 1;
  enableOnnxAcousticModel: boolean; // Default: false (fast WebAudio DSP first)
  showPrivacyInspector: boolean;    // Default: true for hackathon demo visibility
  highContrastMode: boolean;        // Default: false
}
```

---

## 3. Ephemeral Runtime State Models (RAM Only)

### Ring Buffer (`AudioRingBuffer`)
- Sample rate: `16000 Hz`, mono, `Float32Array` of length `160,000` (exact 10-second capacity).
- On `stopCall()` or `beforeunload`, `.fill(0)` explicitly zeros the buffer in memory.

### Telemetry Event (`RiskSnapshot`)
- Retained in memory only for the active call timeline (capped at the last 60 snapshots) and cleared immediately on "End Call" or "Reset".

```typescript
export interface RiskSnapshot {
  timestampMs: number;
  acousticScore: number;            // 0–100
  behavioralScore: number;          // 0–100
  fusedScore: number;               // 0–100
  riskLevel: 'SAFE' | 'VERIFY' | 'CHALLENGE';
  source: 'gemini-flash-lite' | 'local-fallback';
  dimensions: {
    urgency: number;                // 0–100
    secrecy: number;                // 0–100
    paymentPressure: number;        // 0–100
    impersonation: number;          // 0–100
  };
  explanation: string;
}
```

---

## 4. Future Post-Hackathon Extension (Optional)

If Adamant later adds multi-device family sync (e.g., an adult child updating a senior parent's Safe-Word remotely), the recommended path is **Cloudflare KV** or **Cloudflare D1** storing **end-to-end encrypted (`AES-GCM`) vault blobs** keyed by a pairing code, preserving the zero-knowledge guarantee where Cloudflare cannot read Safe-Words or call content.
