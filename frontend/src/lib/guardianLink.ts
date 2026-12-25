/**
 * Guardian Link — pairing, live status and incident sharing.
 *
 * The Guardian Link lets a relative watch a protected user's risk index in
 * real time and read the redacted incident log, without ever touching audio
 * or an unredacted transcript.
 *
 * Security model
 * --------------
 * - A **pairing code** is a short, single-use bearer token. The owner issues
 *   it; the guardian exchanges it for a link. Codes expire.
 * - The link itself is a Firestore document keyed by the *guardian's* UID, so
 *   the security rules can answer "is this user the guardian of that owner?"
 *   with a single-document read instead of a collection scan.
 * - **The guardian never receives audio.** The live-status document carries
 *   a risk index and a risk level. The incident documents carry the redacted
 *   transcript that the owner already chose to log.
 *
 * Everything in this module is client-side Firestore; the Firestore rules in
 * `firestore.rules` are the actual enforcement point.
 */

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { getApps } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

/** A pairing code as issued to the protected user. */
export interface PairingCode {
  code: string;
  expiresAt: number;
}

/** A guardian link, as seen by the owner. */
export interface LinkedGuardian {
  guardianUid: string;
  ownerUid: string;
  ownerDisplayName: string;
  linkedAtLabel: string;
}

/** The live risk snapshot the protected user publishes. */
export interface LiveStatus {
  riskIndex: number;
  riskLevel: 'SAFE' | 'VERIFY' | 'CHALLENGE';
  updatedAtLabel: string;
}

/** A redacted incident as seen by a guardian. */
export interface GuardianIncident {
  id: string;
  scamCategory: string;
  callerType: string;
  riskIndex: number;
  redactedTranscript: string;
  flaggedPhrases: string[];
  createdAtLabel: string;
}

/** The pairing code the signed-in user is linked to, if any. */
export interface GuardianLinkIdentity {
  ownerUid: string;
  ownerDisplayName: string;
}

/**
 * Where the guardian's own identity is kept on their device.
 *
 * The link document is authoritative, but the guardian needs to know *which*
 * owner to query before they can read it. A local hint lets the Guardian
 * page render instantly and fall back to the Firestore link on load.
 */
const GUARDIAN_HINT_KEY = 'adamant.guardianLink';

const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIRING_CODE_LENGTH = 8;
const PAIRING_CODE_TTL_MS = 15 * 60 * 1000;

function firestore(): Firestore | null {
  if (!getApps().length) return null;
  try {
    return getFirestore();
  } catch {
    return null;
  }
}

function currentUid(): string | null {
  if (!getApps().length) return null;
  try {
    return getAuth().currentUser?.uid ?? null;
  } catch {
    return null;
  }
}

/**
 * A pairing code from an alphabet with no confusable characters.
 *
 * `0/O` and `1/I` are excluded because the code is read aloud over the
 * phone — the most likely channel for a senior to receive it.
 */
export function generatePairingCode(length = PAIRING_CODE_LENGTH): string {
  let out = '';
  const cryptoObj = globalThis.crypto;
  for (let i = 0; i < length; i += 1) {
    const index = cryptoObj
      ? cryptoObj.getRandomValues(new Uint32Array(1))[0] % PAIRING_CODE_ALPHABET.length
      : Math.floor(Math.random() * PAIRING_CODE_ALPHABET.length);
    out += PAIRING_CODE_ALPHABET[index];
  }
  return out;
}

/** Normalise a code the user typed: upper-case, no spaces or dashes. */
export function normalisePairingCode(raw: string): string {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Issue a pairing code for the signed-in protected user.
 *
 * The code is stored under its own document ID, so the security rules can
 * deny listing the collection (codes cannot be enumerated) while still
 * allowing a GET by exact ID.
 */
export async function createPairingCode(): Promise<PairingCode | null> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return null;

  // Retry on the (astronomically unlikely) code collision.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generatePairingCode();
    const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
    try {
      await setDoc(doc(db, 'pairingCodes', code), {
        ownerUid: uid,
        createdAt: serverTimestamp(),
        expiresAt,
        claimedBy: '',
      });
      return { code, expiresAt };
    } catch {
      // A collision fails the write; anything else fails for the same
      // reason a second attempt would, so stop after a few tries.
      continue;
    }
  }
  return null;
}

/**
 * Exchange a pairing code for a guardian link.
 *
 * The code is claimed exactly once — the rules only allow `claimedBy` to be
 * set from `''` to the claimant's UID, and the owner UID and expiry are
 * immutable. After the claim, the guardian writes their own link document,
 * which the rules validate against the claimed code.
 */
export async function claimPairingCode(
  rawCode: string,
  ownerDisplayName: string,
): Promise<GuardianLinkIdentity | null> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return null;

  const code = normalisePairingCode(rawCode);
  if (code.length < 6 || code.length > 8) return null;

  const codeRef = doc(db, 'pairingCodes', code);
  let codeSnap;
  try {
    codeSnap = await getDoc(codeRef);
  } catch {
    return null;
  }
  if (!codeSnap.exists()) return null;

  const codeData = codeSnap.data() as {
    ownerUid?: string;
    expiresAt?: number;
    claimedBy?: string;
  };
  if (!codeData.ownerUid) return null;
  if (codeData.claimedBy) return null; // already claimed
  if (typeof codeData.expiresAt === 'number' && codeData.expiresAt < Date.now()) return null;

  // Claim it. The rules permit exactly this transition and nothing else.
  try {
    await setDoc(
      codeRef,
      {
        ownerUid: codeData.ownerUid,
        createdAt: codeSnap.data()?.createdAt ?? serverTimestamp(),
        expiresAt: codeData.expiresAt ?? Date.now(),
        claimedBy: uid,
      },
      { merge: true },
    );
  } catch {
    return null;
  }

  const identity: GuardianLinkIdentity = {
    ownerUid: codeData.ownerUid,
    ownerDisplayName: ownerDisplayName || 'Protected user',
  };

  try {
    await setDoc(doc(db, 'guardianLinks', uid), {
      ownerUid: identity.ownerUid,
      ownerDisplayName: identity.ownerDisplayName,
      pairingCodeId: code,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    return null;
  }

  storeGuardianHint(identity);
  return identity;
}

/** The guardian's own link, read from Firestore. */
export async function loadGuardianLink(): Promise<GuardianLinkIdentity | null> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return null;
  try {
    const snap = await getDoc(doc(db, 'guardianLinks', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as { ownerUid?: string; ownerDisplayName?: string };
    if (!data.ownerUid) return null;
    const identity: GuardianLinkIdentity = {
      ownerUid: data.ownerUid,
      ownerDisplayName: data.ownerDisplayName || 'Protected user',
    };
    storeGuardianHint(identity);
    return identity;
  } catch {
    return null;
  }
}

/** Revoke the signed-in guardian's own link. */
export async function revokeGuardianLink(): Promise<boolean> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return false;
  try {
    await deleteDoc(doc(db, 'guardianLinks', uid));
    clearGuardianHint();
    return true;
  } catch {
    return false;
  }
}

/** The guardians linked to the signed-in protected user. */
export async function fetchLinkedGuardians(): Promise<LinkedGuardian[]> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return [];
  try {
    const q = query(collection(db, 'guardianLinks'), where('ownerUid', '==', uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const ts = data.createdAt as { toDate?: () => Date } | undefined;
      const dateObj = ts?.toDate ? ts.toDate() : null;
      return {
        guardianUid: d.id,
        ownerUid: uid,
        ownerDisplayName:
          typeof data.ownerDisplayName === 'string' ? data.ownerDisplayName : 'Guardian',
        linkedAtLabel: dateObj
          ? dateObj.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
          : 'Recently',
      };
    });
  } catch {
    return [];
  }
}

/** The protected user removes a guardian's access. */
export async function unlinkGuardian(guardianUid: string): Promise<boolean> {
  const db = firestore();
  if (!db) return false;
  try {
    await deleteDoc(doc(db, 'guardianLinks', guardianUid));
    return true;
  } catch {
    return false;
  }
}

/**
 * Publish the protected user's live risk snapshot.
 *
 * Deliberately minimal: a number and a level. No transcript, no phone
 * number, no name. The guardian needs to know "is something happening", not
 * "what was said".
 */
export async function publishLiveStatus(
  riskIndex: number,
  riskLevel: 'SAFE' | 'VERIFY' | 'CHALLENGE',
): Promise<boolean> {
  const db = firestore();
  const uid = currentUid();
  if (!db || !uid) return false;
  try {
    await setDoc(doc(db, 'users', uid, 'liveStatus', uid), {
      riskIndex: Math.max(0, Math.min(100, Math.round(riskIndex))),
      riskLevel,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

/** Subscribe to the protected user's live risk snapshot. */
export function subscribeLiveStatus(
  ownerUid: string,
  onStatus: (status: LiveStatus | null) => void,
): Unsubscribe {
  const db = firestore();
  if (!db) {
    onStatus(null);
    return () => undefined;
  }
  return onSnapshot(doc(db, 'users', ownerUid, 'liveStatus', ownerUid), (snap) => {
    if (!snap.exists()) {
      onStatus(null);
      return;
    }
    const data = snap.data() as Record<string, unknown>;
    const ts = data.updatedAt as { toDate?: () => Date } | undefined;
    const dateObj = ts?.toDate ? ts.toDate() : null;
    onStatus({
      riskIndex: typeof data.riskIndex === 'number' ? data.riskIndex : 0,
      riskLevel:
        data.riskLevel === 'CHALLENGE' || data.riskLevel === 'VERIFY' ? data.riskLevel : 'SAFE',
      updatedAtLabel: dateObj ? dateObj.toLocaleTimeString() : 'Just now',
    });
  });
}

/**
 * Subscribe to the redacted incidents the guardian is allowed to see.
 *
 * The `guardianAccess` map on each incident is what the security rules
 * evaluate, and the matching `where` filter is what lets Firestore prove the
 * query is authorised rather than downloading everything and filtering
 * client-side.
 */
export function subscribeGuardianIncidents(
  ownerUid: string,
  guardianUid: string,
  onIncidents: (incidents: GuardianIncident[]) => void,
): Unsubscribe {
  const db = firestore();
  if (!db) {
    onIncidents([]);
    return () => undefined;
  }
  const incidentsRef = collection(db, 'users', ownerUid, 'incidents');
  const q = query(incidentsRef, where(`guardianAccess.${guardianUid}`, '==', true));
  return onSnapshot(q, (snap) => {
    onIncidents(
      snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          const ts = data.createdAt as { toDate?: () => Date } | undefined;
          const dateObj = ts?.toDate ? ts.toDate() : null;
          return {
            id: d.id,
            scamCategory:
              typeof data.scamCategory === 'string' ? data.scamCategory : 'Unknown',
            callerType: typeof data.callerType === 'string' ? data.callerType : 'Unknown',
            riskIndex: typeof data.riskIndex === 'number' ? data.riskIndex : 0,
            redactedTranscript:
              typeof data.redactedTranscript === 'string' ? data.redactedTranscript : '',
            flaggedPhrases: Array.isArray(data.flaggedPhrases)
              ? data.flaggedPhrases.filter((p): p is string => typeof p === 'string')
              : [],
            createdAtLabel: dateObj
              ? dateObj.toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : 'Just now',
          };
        })
        .sort((a, b) => b.createdAtLabel.localeCompare(a.createdAtLabel)),
    );
  });
}

/* ── Local hint ──────────────────────────────────────────────────────── */

function storeGuardianHint(identity: GuardianLinkIdentity): void {
  try {
    localStorage.setItem(GUARDIAN_HINT_KEY, JSON.stringify(identity));
  } catch {
    /* private mode — the Firestore link is still authoritative */
  }
}

function clearGuardianHint(): void {
  try {
    localStorage.removeItem(GUARDIAN_HINT_KEY);
  } catch {
    /* ignore */
  }
}

/** The locally cached link, if any. */
export function readGuardianHint(): GuardianLinkIdentity | null {
  try {
    const raw = localStorage.getItem(GUARDIAN_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuardianLinkIdentity>;
    if (!parsed.ownerUid) return null;
    return {
      ownerUid: parsed.ownerUid,
      ownerDisplayName: parsed.ownerDisplayName || 'Protected user',
    };
  } catch {
    return null;
  }
}
