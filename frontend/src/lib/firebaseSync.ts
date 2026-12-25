/**
 * Firebase Auth (Google + Email/Password) & Cloud Firestore Sync for Adamant
 *
 * Verified users only (no anonymous auth):
 * - Google Sign-In (GoogleAuthProvider popup)
 * - Email / Password Sign-In & Sign-Up
 * - Syncs Family Safe-Word Vault (`users/{uid}/vault/default`)
 * - Logs PII-redacted Scam Incident Receipts (`users/{uid}/incidents/{id}`) with audioBytesStored: 0
 */

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';
import { validateMobileNumber, validateNonTempEmail } from './emailValidation';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  type Firestore,
} from 'firebase/firestore';

export interface VaultPayload {
  protectedUserName: string;
  trustedContactName: string;
  trustedContactPhone: string;
  safeWordQuestion: string;
  safeWordAnswerHint: string;
}

export interface RedactedIncidentPayload {
  scamCategory: string;
  callerType: string;
  riskIndex: number;
  audioBytesStored: 0;
  redactedTranscript: string;
  flaggedPhrases: string[];
  /**
   * Which caregivers may read this incident, as `{ guardianUid: true }`.
   *
   * A map rather than an array, because Firestore can only prove a
   * map-membership rule to the query engine via a `guardianAccess.<uid> == true`
   * filter — which is what lets the guardian's incident query be authorised
   * server-side instead of downloading everything and filtering locally.
   */
  guardianAccess: Record<string, boolean>;
}

export interface StoredIncident extends Omit<RedactedIncidentPayload, 'guardianAccess'> {
  id: string;
  createdAtLabel: string;
}

export interface AuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  phoneNumber: string | null;
  providerId: 'google.com' | 'password';
  providerLabel: string;
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;

function isFirebaseConfigured(): boolean {
  return Boolean(
    import.meta.env.VITE_FIREBASE_API_KEY &&
      import.meta.env.VITE_FIREBASE_PROJECT_ID &&
      import.meta.env.VITE_FIREBASE_APP_ID,
  );
}

function getFirebaseClients(): { auth: Auth; db: Firestore } | null {
  if (!isFirebaseConfigured()) return null;
  if (!cachedApp) {
    cachedApp =
      getApps().length > 0
        ? getApps()[0]
        : initializeApp({
            apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
            authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
            projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
            storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
            messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
            appId: import.meta.env.VITE_FIREBASE_APP_ID,
          });
  }
  if (!cachedAuth) cachedAuth = getAuth(cachedApp);
  if (!cachedDb) cachedDb = getFirestore(cachedApp);
  return { auth: cachedAuth, db: cachedDb };
}

function getSavedPhone(uid: string): string | null {
  try {
    return localStorage.getItem(`adamant_user_phone_${uid}`);
  } catch {
    return null;
  }
}

function toSummary(user: User | null): AuthUserSummary | null {
  if (!user) return null;
  const providerId = user.providerData[0]?.providerId === 'google.com' ? 'google.com' : 'password';
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
    photoURL: user.photoURL,
    phoneNumber: user.phoneNumber || getSavedPhone(user.uid),
    providerId,
    providerLabel:
      providerId === 'google.com'
        ? 'Google Verified'
        : user.emailVerified
          ? 'Email Verified'
          : 'Email Unverified',
  };
}

function mapFirebaseAuthError(
  err: unknown,
  context: 'signin' | 'signup' | 'password-change',
): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';

  if (code === 'auth/user-not-found') {
    return new Error('No account found for this email. Please create an account first.');
  }
  if (code === 'auth/wrong-password') {
    return new Error(
      context === 'password-change'
        ? 'Current password is incorrect.'
        : 'Incorrect password. Please check your password and try again.',
    );
  }
  if (code === 'auth/invalid-credential') {
    return new Error(
      context === 'password-change'
        ? 'Current password is incorrect.'
        : 'Incorrect password or no account exists for this email. Create an account first if you are new.',
    );
  }
  if (code === 'auth/email-already-in-use') {
    return new Error(
      'An account already exists for this email. Each email has one password — please sign in instead.',
    );
  }
  if (code === 'auth/weak-password') {
    return new Error('Password is too weak. Use at least 6 characters.');
  }
  if (code === 'auth/invalid-email') {
    return new Error('Please enter a valid email address.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error('Too many failed attempts. Please wait a moment and try again.');
  }
  if (code === 'auth/requires-recent-login') {
    return new Error('Please sign out and sign in again before changing your password.');
  }
  return err instanceof Error ? err : new Error('Authentication failed.');
}

export function subscribeAuthState(
  callback: (user: AuthUserSummary | null) => void,
): () => void {
  const clients = getFirebaseClients();
  if (!clients) {
    callback(null);
    return () => undefined;
  }
  return onAuthStateChanged(clients.auth, (user) => {
    callback(toSummary(user));
  });
}

export async function signInWithGoogle(): Promise<AuthUserSummary> {
  const clients = getFirebaseClients();
  if (!clients) throw new Error('Firebase is not configured.');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(clients.auth, provider);
  return toSummary(cred.user)!;
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<AuthUserSummary> {
  const check = validateNonTempEmail(email);
  if (!check.valid) throw new Error(check.error);
  const clients = getFirebaseClients();
  if (!clients) throw new Error('Firebase is not configured.');
  try {
    const cred = await signInWithEmailAndPassword(clients.auth, check.normalized, password);
    return toSummary(cred.user)!;
  } catch (err) {
    throw mapFirebaseAuthError(err, 'signin');
  }
}

export async function signUpWithEmail(
  email: string,
  password: string,
  profile?: { firstName: string; lastName: string; mobileNumber: string },
): Promise<AuthUserSummary> {
  const check = validateNonTempEmail(email);
  if (!check.valid) throw new Error(check.error);
  const first = profile?.firstName.trim() || '';
  const last = profile?.lastName.trim() || '';
  if (!first || !last) {
    throw new Error('Please enter both your first name and last name.');
  }
  const phoneCheck = validateMobileNumber(profile?.mobileNumber || '');
  if (!phoneCheck.valid) throw new Error(phoneCheck.error);

  const clients = getFirebaseClients();
  if (!clients) throw new Error('Firebase is not configured.');
  try {
    const cred = await createUserWithEmailAndPassword(clients.auth, check.normalized, password);
    await updateProfile(cred.user, { displayName: `${first} ${last}` }).catch(() => undefined);
    try {
      localStorage.setItem(`adamant_user_phone_${cred.user.uid}`, phoneCheck.normalized);
    } catch { /* private browsing */ }
    await sendEmailVerification(cred.user).catch(() => undefined);
    return toSummary(cred.user)!;
  } catch (err) {
    throw mapFirebaseAuthError(err, 'signup');
  }
}

export async function changeUserPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const clients = getFirebaseClients();
  const user = clients?.auth.currentUser;
  if (!clients || !user || !user.email) {
    throw new Error('You must be signed in with an email account to change your password.');
  }
  if (newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters.');
  }
  if (newPassword === currentPassword) {
    throw new Error('New password must be different from your current password.');
  }
  try {
    const cred = EmailAuthProvider.credential(user.email, currentPassword);
    await reauthenticateWithCredential(user, cred);
    await updatePassword(user, newPassword);
  } catch (err) {
    throw mapFirebaseAuthError(err, 'password-change');
  }
}

export async function signOutUser(): Promise<void> {
  const clients = getFirebaseClients();
  if (!clients) return;
  await signOut(clients.auth);
}

function getAuthenticatedSession(): { db: Firestore; uid: string } | null {
  const clients = getFirebaseClients();
  if (!clients || !clients.auth.currentUser) return null;
  return { db: clients.db, uid: clients.auth.currentUser.uid };
}

export async function syncVaultToFirestore(vault: VaultPayload): Promise<boolean> {
  const session = getAuthenticatedSession();
  if (!session) return false;
  try {
    await setDoc(doc(session.db, 'users', session.uid, 'vault', 'default'), {
      ...vault,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function loadVaultFromFirestore(): Promise<VaultPayload | null> {
  const session = getAuthenticatedSession();
  if (!session) return null;
  try {
    const snap = await getDoc(doc(session.db, 'users', session.uid, 'vault', 'default'));
    if (!snap.exists()) return null;
    const d = snap.data() as Partial<VaultPayload>;
    if (!d.trustedContactName || !d.safeWordQuestion) return null;
    return {
      protectedUserName: d.protectedUserName || 'Grandma Meera',
      trustedContactName: d.trustedContactName,
      trustedContactPhone: d.trustedContactPhone || '',
      safeWordQuestion: d.safeWordQuestion,
      safeWordAnswerHint: d.safeWordAnswerHint || '',
    };
  } catch {
    return null;
  }
}

export async function deleteVaultFromFirestore(): Promise<boolean> {
  const session = getAuthenticatedSession();
  if (!session) return false;
  try {
    await deleteDoc(doc(session.db, 'users', session.uid, 'vault', 'default'));
    return true;
  } catch {
    return false;
  }
}

export async function logRedactedIncidentToFirestore(
  incident: RedactedIncidentPayload,
): Promise<boolean> {
  const session = getAuthenticatedSession();
  if (!session) return false;
  try {
    await addDoc(collection(session.db, 'users', session.uid, 'incidents'), {
      ...incident,
      audioBytesStored: 0,
      redactedTranscript: incident.redactedTranscript.slice(0, 5000),
      flaggedPhrases: incident.flaggedPhrases.slice(0, 20),
      guardianAccess: Object.fromEntries(
        Object.entries(incident.guardianAccess ?? {}).slice(0, 10),
      ),
      createdAt: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchUserIncidentsFromFirestore(): Promise<StoredIncident[]> {
  const session = getAuthenticatedSession();
  if (!session) return [];
  try {
    const q = query(
      collection(session.db, 'users', session.uid, 'incidents'),
      orderBy('createdAt', 'desc'),
      limit(25),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const ts = data.createdAt as { toDate?: () => Date } | undefined;
      const dateObj = ts?.toDate ? ts.toDate() : null;
      return {
        id: d.id,
        scamCategory: typeof data.scamCategory === 'string' ? data.scamCategory : 'Unknown',
        callerType: typeof data.callerType === 'string' ? data.callerType : 'Unknown',
        riskIndex: typeof data.riskIndex === 'number' ? data.riskIndex : 0,
        audioBytesStored: 0,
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
    });
  } catch {
    return [];
  }
}
