# Data & Storage Specification (DATABASE.md) — Adamant

**Storage Architecture:** Zero-Retention **Audio**, Local-First Vault, Redacted Incident Log in the user's own Firebase project

Adamant provisions **no audio storage anywhere** — no S3 buckets, no Cloudflare R2, no Firestore audio
documents, no call-recording store. The only server-side persistence is a **redacted incident log** in the
signed-in user's own Firebase Firestore project, holding scores, a scam category and a PII-scrubbed
transcript. It exists so a family caregiver can review what happened *after* the call; it can be deleted by
the owner at any time, and the Firestore rules forbid anything but an allow-list of fields.

> **Correction (earlier versions of this doc claimed "no Firebase, vault only in localStorage").** The code
> has used Firebase Auth + Firestore since the incident timeline was added. This document now describes
> what the code actually does.

---

## 1. Storage Tiers & Lifecycle

| Data Category | Storage Location | Retention | Leaves Device? | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **Raw PCM Audio Buffer** | Browser RAM (`Float32Array` ring buffer) | **10 seconds** (rolling overwrite, zero-filled on end) | **Never** (strict mode) / ephemeral chunk (audio mode) | Acoustic spectral/prosodic analysis & local transcription |
| **Unredacted Transcript Window** | Browser RAM (React state) | **Session only** (wiped on call end / tab close) | **Never** | Shown locally to the user and inside the Privacy Inspector |
| **PII-Redacted Transcript Window** | Ephemeral HTTPS POST body to the Cloudflare Worker | **0 seconds** (processed in memory, never logged) | Yes (redacted only) | Behavioural social-engineering scoring via Gemini Flash-Lite |
| **Family Safe-Word Vault** | Browser `localStorage` (`adamant_vault_v1`) **and** Firestore `users/{uid}/vault/default` (when signed in) | Persistent until edited or deleted | Yes (redacted copy synced when the user opts in) | Trusted contact name, verified phone number, Safe-Word prompt/answer |
| **Redacted Incident Log** | Firestore `users/{uid}/incidents/{autoId}` | Persistent until the owner deletes it | Yes (redacted only) | Post-call incident timeline: category, caller type, risk index, flagged phrases, scrubbed transcript |
| **Pairing Code** | Firestore `pairingCodes/{code}` | **15 minutes**, single use | Yes (code + owner UID only) | One-time bearer token that lets a relative attach a Guardian Link |
| **Guardian Link** | Firestore `guardianLinks/{guardianUid}` | Persistent until the owner revokes it or the guardian leaves | Yes (UIDs + display name only) | The authorisation record: "this guardian may read this owner's shared incidents" |
| **Live Risk Status** | Firestore `users/{uid}/liveStatus/{uid}` | Continuously overwritten during a call | Yes (**risk index + level only**) | The number and severity the Guardian dashboard renders |
| **Guardian Hint** | Browser `localStorage` (`adamant.guardianLink`) | Persistent until cleared | **Never** | Caches *which owner* the signed-in caregiver should query, so the Guardian page renders before the network answers |
| **Caregiver Alert Topic** | Browser `localStorage` (`adamant.caregiverAlert`) | Persistent until cleared | **Never** | The address of the caregiver's push channel (a 192-bit random ntfy topic) |
| **Guardian Call Audio** | WebRTC peer-to-peer media | **Not stored anywhere** | Live, encrypted, one-way | The caregiver listens in to help the protected user verify a caller |
| **Demo Simulation Scenarios** | Bundled static TypeScript constants + MP3 assets in `frontend/public/audio/` | Static build asset | N/A | Deterministic 1-click judge demo without external DB calls |

> **The Guardian Link is deliberately thin.** A guardian sees a risk index, a risk level, and the redacted
> incidents the owner chose to share. There is no path by which a guardian — or the ntfy push provider —
> can read an unredacted transcript, because no unredacted transcript is ever persisted in the first place.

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

---

## 3. Firestore Schema

```text
users/{uid}/vault/default          # one document per user
  protectedUserName      : string
  trustedContactName     : string
  trustedContactPhone    : string
  safeWordQuestion       : string
  safeWordAnswerHint     : string
  updatedAt              : timestamp

users/{uid}/incidents/{incidentId} # append-only incident log
  scamCategory           : string
  callerType             : string
  riskIndex              : number
  audioBytesStored       : 0            # enforced by firestore.rules
  redactedTranscript     : string       # PII-scrubbed, max 5000 chars
  flaggedPhrases         : string[]     # max 20
  guardianAccess         : map<string,bool>  # guardianUid -> true, max 10 entries
  createdAt              : timestamp

users/{uid}/liveStatus/{uid}         # one live snapshot per protected user
  riskIndex              : number     # 0..100
  riskLevel              : string     # SAFE | VERIFY | CHALLENGE
  updatedAt              : timestamp

pairingCodes/{code}                  # single-use bearer token, 15-minute TTL
  ownerUid              : string     # who issued it
  createdAt             : timestamp
  expiresAt             : timestamp
  claimedBy             : string     # '' until a caregiver claims it

guardianLinks/{guardianUid}          # one guardian serves one owner
  ownerUid              : string
  ownerDisplayName      : string
  pairingCodeId         : string
  createdAt             : timestamp
  updatedAt             : timestamp
```

### Guardian Authorisation Model

The grant is a **map**, not an array: `guardianAccess: { "<guardianUid>": true }`.

That choice is load-bearing. Firestore can only prove a map-membership condition *to the query engine*:

```typescript
query(incidentsRef, where(`guardianAccess.${guardianUid}`, '==', true))
```

With a map, the rule `resource.data.guardianAccess[request.auth.uid] == true` is evaluated by the server
and the query returns only the authorised documents. With an array of UIDs, the server cannot evaluate
membership, so the rule would have to deny the query entirely — forcing the client to download every
incident and filter locally, which would leak the incident set to any authenticated user.

The map is capped at **10 guardians per incident** and every value must be `true`; the owner cannot
smuggle arbitrary keys or extra fields into it.

### Firestore Rules (`firestore.rules`)

- `isOwner(uid)` gates every read/write on the path owner.
- `allow update: if false` on incidents — the log is append-only and cannot be edited after write.
- `isValidIncident(...)` enforces `audioBytesStored == 0` and `hasOnlyAllowedFields(...)`, so a client bug
  or a malicious client cannot smuggle audio or extra fields into the database.
- `isValidGuardianAccess(...)` enforces the `guardianAccess` map shape (≤ 10 entries, all values `true`).
- `isGuardianOf(uid)` resolves the guardian relationship with a **single-document read** of
  `guardianLinks/{guardianUid}` — the link is keyed by the *guardian's* UID precisely so this check is
  one `get()` instead of a collection scan.
- `isValidGuardianLink(...)` ties a link document back to the pairing code it came from, so a guardian
  cannot hand-write a link to an owner they never claimed a code for.
- Pairing codes: `allow get` for any signed-in user (a bearer token), **`allow list: if false`** so codes
  cannot be enumerated, and a single-claim `update` transition that only ever moves `claimedBy` from
  `''` to the claimant's UID while leaving `ownerUid`, `createdAt` and `expiresAt` immutable.
- `match /{document=**} { allow read, write: if false; }` denies everything not explicitly granted above.

---

## 4. Ephemeral Runtime State Models (RAM Only)

### Ring Buffer (`AudioRingBuffer`)
- Sample rate: `16000 Hz`, mono, `Float32Array` of length `160,000` (exact 10-second capacity).
- On `stop()` or `beforeunload`, `.fill(0)` explicitly zeros the buffer in memory.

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
    impersonation: number;          // 0–100  (displayed as "Authority")
  };
  explanation: string;
}
```

---

## 5. Guardian Link — Multi-Device Family Sync *(implemented)*

An adult child can watch a senior parent's risk index in real time, read the redacted incidents the
parent chose to share, and listen in to a flagged call so they can intervene. This is **not** a
post-hackathon extension — it is implemented today in `frontend/src/lib/guardianLink.ts`,
`frontend/src/lib/caregiverAlert.ts`, `frontend/src/lib/guardianAudioLink.ts` and
`frontend/src/components/GuardianPage.tsx`, enforced by `firestore.rules`.

The data flow is deliberately narrow:

```text
Protected user                Firestore                      Caregiver
──────────────                ────────                      ─────────
Generate pairing code ───────▶ pairingCodes/{code}
                               (15 min, single use, list denied)
Caregiver types code ────────▶ claims it ──────────────────▶ guardianLinks/{guardianUid}
                               (claimedBy transition)
Call in progress ────────────▶ users/{uid}/liveStatus/{uid} ▶ live risk index + level
                                                                 │
CHALLENGE raised ───────────▶ (risk level + link only) ──────▶ ntfy push on the caregiver's phone
"Share call audio" ─────────▶ WebRTC peer-to-peer ──────────▶ caregiver listens (one-way)
Redacted incident logged ───▶ users/{uid}/incidents/{id} ────▶ only if guardianAccess[uid] == true
```

Three properties are worth stating plainly:

1. **The push notification carries no content.** Not the transcript, not even the redacted one — a
   notification is mirrored by the push provider, cached on the lock screen, and visible over the
   shoulder. It carries a risk level and a link, and that is all.
2. **The audio link is one-way and unrecorded.** The protected user publishes; the caregiver's
   microphone is never published, so the caregiver cannot record the senior's side of the call.
3. **The authorisation is revocable in one click.** Deleting `guardianLinks/{guardianUid}` immediately
   removes the guardian's ability to read the live status and to query the shared incidents, because
   both rules resolve through that one document.

If this path is ever moved off Firebase, the recommended alternative is **Cloudflare KV** or **Cloudflare
D1** storing **end-to-end encrypted (`AES-GCM`) vault blobs** keyed by a pairing code, preserving the
zero-knowledge guarantee where Cloudflare cannot read Safe-Words or call content.
