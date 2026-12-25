import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AuthPage } from './components/AuthPage';
import { MonitorTab } from './components/MonitorTab';
import { PrivacyTab, type PrivacyStreamMode } from './components/PrivacyTab';
import { ProfilePage } from './components/ProfilePage';
import { GuardianPage } from './components/GuardianPage';
import { VaultTab, type FamilyVault } from './components/VaultTab';
import { type AcousticMetrics } from './lib/acousticAnalyzer';
import {
  AudioStreamPipeline,
  decodeAudioInRam,
  sliceWavChunkFromRam,
  type CaptureMode,
  type DecodedAudioRam,
} from './lib/audioStreamPipeline';
import {
  ACKNOWLEDGED_RISK_CAP,
  CHALLENGE_THRESHOLD,
  createInitialBayesianState,
  updateBayesianRisk,
  type BayesianRiskState,
  type CallerType,
  type RiskLevel,
  type ScamTaxonomyId,
  type SixVectorScores,
} from './lib/bayesianRiskEngine';
import {
  changeUserPassword,
  deleteVaultFromFirestore,
  fetchUserIncidentsFromFirestore,
  loadVaultFromFirestore,
  logRedactedIncidentToFirestore,
  signInWithEmail,
  signInWithGoogle,
  signOutUser,
  signUpWithEmail,
  subscribeAuthState,
  syncVaultToFirestore,
  type AuthUserSummary,
  type StoredIncident,
} from './lib/firebaseSync';
import { smoothAcousticScore } from './lib/fusionEngine';
import {
  createPairingCode,
  fetchLinkedGuardians,
  publishLiveStatus,
  unlinkGuardian,
  type LinkedGuardian,
} from './lib/guardianLink';
import { buildChallengeAlert, readCaregiverAlertConfig, sendCaregiverAlert } from './lib/caregiverAlert';
import { publishAudioToGuardian } from './lib/guardianAudioLink';
import { LiveTranscriber } from './lib/liveTranscriber';
import {
  runLocalPreFilter,
  shouldCallGeminiApi,
  type BehavioralDimensions,
} from './lib/localPreFilter';
import { scrubPII } from './lib/piiScrubber';
import { CALL_SCENARIOS } from './lib/scenarios';
import { appendTranscriptClean } from './lib/transcriptMerge';
import './styles/adamant.css';

/* ── Types & Constants ───────────────────────────────────── */
type NavTab = 'monitor' | 'privacy' | 'vault' | 'auth' | 'profile' | 'guardian';

interface WorkerAudioResponse {
  fallback?: boolean;
  reason?: string;
  transcript?: string;
  detectedLanguage?: string;
  scamVerdict?: 'BENIGN' | 'SUSPICIOUS' | 'SCAM';
  scamCategory?: ScamTaxonomyId;
  callerType?: CallerType;
  promptInjectionDetected?: boolean;
  scores?: SixVectorScores;
  flaggedPhrases?: string[];
  explanation?: string;
}

const DEFAULT_VAULT: FamilyVault = {
  protectedUserName: 'Grandma Meera',
  trustedContactName: 'Aarav (Son)',
  trustedContactPhone: '+91 98765 43210',
  safeWordQuestion: "What was our first dog's name?",
  safeWordAnswerHint: 'Biscuit',
};

const VAULT_STORAGE_KEY = 'adamant_vault_v1';

/**
 * Normalise a user-entered phone number into a `tel:` URI.
 * Returns null when there is no usable number so we never render a link that
 * would dial a guessed or empty value.
 */
function toTelHref(phone: string): string | null {
  const trimmed = (phone || '').trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 3) return null;
  return `tel:${hasPlus ? '+' : ''}${digits}`;
}

function loadVault(): FamilyVault {
  try {
    const raw = localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return DEFAULT_VAULT;
    return { ...DEFAULT_VAULT, ...(JSON.parse(raw) as Partial<FamilyVault>) };
  } catch {
    return DEFAULT_VAULT;
  }
}

const CALLER_TYPE_LABELS: Record<CallerType, string> = {
  SYNTHETIC_VOICE_CLONE: 'Synthetic Clone',
  HUMAN_SCAMMER: 'Human Scammer',
  LIKELY_AUTHENTIC: 'Authentic',
};

const TAXONOMY_LABELS: Record<ScamTaxonomyId, string> = {
  FAMILY_CLONE: 'Family Distress / Voice Clone',
  DIGITAL_ARREST: 'Digital Arrest / Authority',
  BANK_OTP: 'Bank / OTP / Remote Access',
  TECH_REMOTE: 'Tech Support / Remote Access',
  GOVT_TAX: 'Government / Tax Impersonation',
  INVEST_CRYPTO: 'Crypto / Investment Fraud',
  PARCEL_CUSTOMS: 'Parcel / Customs Seizure',
  PRIZE_JOB: 'Prize / Job Advance Fee',
  BENIGN: 'None Detected',
};

function tabFromPath(pathname: string): NavTab {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/signin' || p === '/login' || p === '/auth') return 'auth';
  if (p === '/profile') return 'profile';
  if (p === '/privacy') return 'privacy';
  if (p === '/vault') return 'vault';
  if (p === '/guardian') return 'guardian';
  return 'monitor';
}

function pathFromTab(tab: NavTab): string {
  if (tab === 'auth') return '/signin';
  if (tab === 'profile') return '/profile';
  if (tab === 'privacy') return '/privacy';
  if (tab === 'vault') return '/vault';
  if (tab === 'guardian') return '/guardian';
  return '/';
}

/**
 * The per-incident guardian grant, as a `{ guardianUid: true }` map.
 *
 * A map rather than an array, because Firestore can only prove a
 * map-membership rule to the query engine via a `guardianAccess.<uid> == true`
 * filter. With an array the guardian would have to download every incident
 * and filter it client-side — which the security rules would then refuse to
 * prove, so the query would simply fail.
 */
function guardianAccessMap(guardians: LinkedGuardian[]): Record<string, boolean> {
  const access: Record<string, boolean> = {};
  for (const guardian of guardians.slice(0, 10)) {
    access[guardian.guardianUid] = true;
  }
  return access;
}

/* ═══════════════════════════════════════════════════════════
   APP
   ═══════════════════════════════════════════════════════════ */
export default function App() {
  const workerUrl = import.meta.env.VITE_WORKER_URL || '';

  const [activeTab, setActiveTab] = useState<NavTab>(() => tabFromPath(window.location.pathname));
  const [isRouteLoading, setIsRouteLoading] = useState(false);
  const [vaultSaving, setVaultSaving] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [incidents, setIncidents] = useState<StoredIncident[]>([]);
  const [incidentsLoading, setIncidentsLoading] = useState(false);
  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const loggedSessionRef = useRef<boolean>(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authFirstName, setAuthFirstName] = useState('');
  const [authLastName, setAuthLastName] = useState('');
  const [authMobile, setAuthMobile] = useState('');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authConfirmPassword, setAuthConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [linkedGuardians, setLinkedGuardians] = useState<LinkedGuardian[]>([]);
  const [sharingWith, setSharingWith] = useState<string | null>(null);
  const guardianAudioRef = useRef<{ close: () => void } | null>(null);

  const [vault, setVault] = useState<FamilyVault>(() => loadVault());
  const [vaultDraft, setVaultDraft] = useState<FamilyVault>(() => loadVault());
  // Default to the strictest transport: zero bytes of audio leave the device.
  // In this mode only PII-redacted TEXT is sent to the Worker (never audio).
  const [privacyMode, setPrivacyMode] = useState<PrivacyStreamMode>('strict-text-only');
  const [simulateRateLimit, setSimulateRateLimit] = useState(false);
  // Where the live mic sits relative to the phone. In speakerphone mode the
  // browser's echo cancellation / noise suppression / AGC must be disabled or
  // they gate out the very cues the acoustic analyzer measures.
  const [captureMode, setCaptureMode] = useState<CaptureMode>('headset');
  const [toast, setToast] = useState<string | null>(null);

  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null);
  const [isUploadedAudio, setIsUploadedAudio] = useState(false);
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [isAudioPreparing, setIsAudioPreparing] = useState(false);
  const [finalVerdict, setFinalVerdict] = useState<'SAFE' | 'SCAM' | null>(null);

  const [rawTranscript, setRawTranscript] = useState('');
  const [detectedLanguage, setDetectedLanguage] = useState('en');
  const [flaggedPhrases, setFlaggedPhrases] = useState<string[]>([]);
  const [scamCategory, setScamCategory] = useState<ScamTaxonomyId>('BENIGN');
  const [callerType, setCallerType] = useState<CallerType>('LIKELY_AUTHENTIC');

  const [acousticScore, setAcousticScore] = useState(12);
  const [acousticDetails, setAcousticDetails] = useState<AcousticMetrics | null>(null);
  const [dimensions, setDimensions] = useState<BehavioralDimensions>({
    urgency: 0,
    secrecy: 0,
    paymentPressure: 0,
    impersonation: 0,
  });
  const [bayesian, setBayesian] = useState<BayesianRiskState>(() => createInitialBayesianState());
  const [analysisSource, setAnalysisSource] = useState<'gemini-flash-lite' | 'local-fallback'>('local-fallback');
  const [bufferSec, setBufferSec] = useState(0);
  const [apiCallCount, setApiCallCount] = useState(0);

  const pipelineRef = useRef(new AudioStreamPipeline());
  const transcriberRef = useRef(new LiveTranscriber());
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  const lastApiCallRef = useRef<number>(0);
  const prevLocalScoreRef = useRef<number>(0);
  const smoothedAcousticRef = useRef<number>(12);
  const bayesianRef = useRef<BayesianRiskState>(bayesian);
  const riskLevelRef = useRef<RiskLevel>('SAFE');
  const transcriptRef = useRef<string>('');
  const privacyModeRef = useRef<PrivacyStreamMode>(privacyMode);
  const simulateRateLimitRef = useRef<boolean>(simulateRateLimit);
  const offlineFallbackTimerRef = useRef<number | null>(null);
  const sessionTokenRef = useRef<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const lastUiMetricsSyncRef = useRef<number>(0);
  /**
   * Evidence level at which the user last acknowledged the caller.
   *
   * The benchmark showed that a CHALLENGE raised by one coercive sentence
   * inside a warm call never decays on its own, because production scores the
   * cumulative transcript. This floor lets the user say "I know this caller"
   * once; the Safe-Word Challenge is withheld until the call becomes more
   * coercive than it was at that moment. `null` = not acknowledged.
   */
  const acknowledgedEvidenceRef = useRef<number | null>(null);

  // Live oscilloscope waveform refs (100% driven by real AnalyserNode PCM & FFT)
  const oscRmsRef = useRef<number>(0);
  const oscTimeDomainRef = useRef<Float32Array | null>(null);
  const oscFreqDomainRef = useRef<Uint8Array | null>(null);

  bayesianRef.current = bayesian;
  riskLevelRef.current = bayesian.riskLevel;
  privacyModeRef.current = privacyMode;
  simulateRateLimitRef.current = simulateRateLimit;

  const setTranscriptClean = useCallback((next: string): void => {
    transcriptRef.current = next;
    setRawTranscript(next);
  }, []);

  const showToast = useCallback((msg: string): void => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3800);
  }, []);

  const routeTimerRef = useRef<number | null>(null);
  const navigateTo = useCallback((tab: NavTab): void => {
    const targetPath = pathFromTab(tab);
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ tab }, '', targetPath);
    }
    if (routeTimerRef.current !== null) window.clearTimeout(routeTimerRef.current);
    setIsRouteLoading(true);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    routeTimerRef.current = window.setTimeout(() => {
      setIsRouteLoading(false);
    }, 280);
  }, []);

  useEffect(() => {
    const onPopState = (): void => {
      setIsRouteLoading(true);
      setActiveTab(tabFromPath(window.location.pathname));
      window.setTimeout(() => setIsRouteLoading(false), 220);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  /* ── Auth & Vault persistence ──────────────────────────── */
  useEffect(() => {
    const unsub = subscribeAuthState((user) => {
      setAuthUser(user);
      if (user) {
        void loadVaultFromFirestore().then((remote) => {
          if (remote) {
            setVault(remote);
            setVaultDraft(remote);
            try {
              localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(remote));
            } catch { /* private browsing */ }
          }
        });
      }
    });
    return unsub;
  }, []);

  const handleGoogleSignIn = async (): Promise<void> => {
    setAuthError(null);
    setAuthBusy(true);
    try {
      const user = await signInWithGoogle();
      navigateTo('monitor');
      showToast(`Signed in as ${user.displayName || user.email || 'Verified User'}.`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setAuthError(null);
    if (!authEmail.trim() || authPassword.length < 6) {
      setAuthError('Enter a valid email and a password of at least 6 characters.');
      return;
    }
    if (authMode === 'signup') {
      if (!authFirstName.trim() || !authLastName.trim()) {
        setAuthError('Please enter both your first name and last name.');
        return;
      }
      if (!authMobile.trim()) {
        setAuthError('Please enter your mobile number.');
        return;
      }
      if (authPassword !== authConfirmPassword) {
        setAuthError('Passwords do not match. Please re-enter the exact same password.');
        return;
      }
    }
    setAuthBusy(true);
    try {
      const user =
        authMode === 'signin'
          ? await signInWithEmail(authEmail, authPassword)
          : await signUpWithEmail(authEmail, authPassword, {
              firstName: authFirstName,
              lastName: authLastName,
              mobileNumber: authMobile,
            });
      navigateTo('monitor');
      setAuthPassword('');
      setAuthConfirmPassword('');
      setAuthFirstName('');
      setAuthLastName('');
      setAuthMobile('');
      showToast(
        authMode === 'signup'
          ? `Account created for ${user.displayName || user.email || 'User'}. Verification email sent.`
          : `Signed in as ${user.displayName || user.email || 'User'}.`,
      );
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent): void => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setUserMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  /** Refresh the list of caregivers linked to this account. */
  const refreshLinkedGuardians = useCallback(async (): Promise<void> => {
    if (!authUser) {
      setLinkedGuardians([]);
      return;
    }
    setLinkedGuardians(await fetchLinkedGuardians());
  }, [authUser]);

  useEffect(() => {
    if (activeTab === 'profile' && authUser) {
      setIncidentsLoading(true);
      void fetchUserIncidentsFromFirestore().then((rows) => {
        setIncidents(rows);
        setIncidentsLoading(false);
      });
      void refreshLinkedGuardians();
    }
  }, [activeTab, authUser, refreshLinkedGuardians]);

  // Auto-save a redacted incident entry to Firestore once per high-risk session
  useEffect(() => {
    if (authUser && bayesian.riskLevel === 'CHALLENGE' && !loggedSessionRef.current && rawTranscript) {
      loggedSessionRef.current = true;
      const scrubbedNow = scrubPII(rawTranscript, [vault.protectedUserName, vault.trustedContactName]);
      void logRedactedIncidentToFirestore({
        scamCategory: TAXONOMY_LABELS[scamCategory],
        callerType: CALLER_TYPE_LABELS[callerType],
        riskIndex: bayesian.riskIndex,
        audioBytesStored: 0,
        redactedTranscript: scrubbedNow.redacted || '(none)',
        flaggedPhrases,
        guardianAccess: guardianAccessMap(linkedGuardians),
      });

      // Caregiver alert: a risk level and a link, never the transcript.
      void sendCaregiverAlert(
        readCaregiverAlertConfig(),
        buildChallengeAlert(`${window.location.origin}/guardian`),
      );
    }
    if (!isMonitoring && bayesian.riskLevel === 'SAFE') {
      loggedSessionRef.current = false;
    }
  }, [
    authUser,
    bayesian.riskIndex,
    bayesian.riskLevel,
    callerType,
    flaggedPhrases,
    isMonitoring,
    linkedGuardians,
    rawTranscript,
    scamCategory,
    vault.protectedUserName,
    vault.trustedContactName,
  ]);

  // Publish the live risk snapshot for linked guardians. A number and a
  // level — no transcript, no name, no phone number.
  useEffect(() => {
    if (!authUser) return;
    if (!isMonitoring && !isAudioPreparing && bayesian.riskLevel === 'SAFE') return;
    void publishLiveStatus(bayesian.riskIndex, bayesian.riskLevel);
  }, [
    authUser,
    bayesian.riskIndex,
    bayesian.riskLevel,
    isAudioPreparing,
    isMonitoring,
  ]);

  /* ── Stop Streams & Unified Session Reset ──────────────── */
  const stopAll = useCallback((): void => {
    sessionTokenRef.current += 1;
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
    if (offlineFallbackTimerRef.current !== null) {
      window.clearTimeout(offlineFallbackTimerRef.current);
      offlineFallbackTimerRef.current = null;
    }
    pipelineRef.current.stop();
    transcriberRef.current.stop();
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    smoothedAcousticRef.current = 12;
    lastApiCallRef.current = 0;
    lastUiMetricsSyncRef.current = 0;
    oscRmsRef.current = 0;
    oscTimeDomainRef.current = null;
    oscFreqDomainRef.current = null;
    setIsMonitoring(false);
    setIsAudioPreparing(false);
    setActiveScenarioId(null);
    setIsUploadedAudio(false);
    setBufferSec(0);
  }, []);

  const resetSessionState = useCallback(
    (options?: { keepScores?: boolean; keepVerdict?: 'SAFE' | 'SCAM' | null }): void => {
      stopAll();
      setTranscriptClean('');
      setFlaggedPhrases([]);
      if (!options?.keepScores) {
        setDetectedLanguage('en');
        setAcousticScore(12);
        setAcousticDetails(null);
        setDimensions({ urgency: 0, secrecy: 0, paymentPressure: 0, impersonation: 0 });
        setScamCategory('BENIGN');
        setCallerType('LIKELY_AUTHENTIC');
        const freshBayes = createInitialBayesianState();
        setBayesian(freshBayes);
        bayesianRef.current = freshBayes;
        prevLocalScoreRef.current = 0;
        acknowledgedEvidenceRef.current = null;
      }
      setFinalVerdict(options?.keepVerdict ?? null);
    },
    [stopAll, setTranscriptClean],
  );

  /**
   * The user recognises the caller (Safe-Word passed, or it is a relative).
   *
   * The Safe-Word Challenge is withheld from now on — but only while the
   * behavioural evidence stays at or below the level it has right now. If the
   * caller escalates past that, the challenge comes straight back. This is
   * the escape hatch for a legitimate urgent request from family, which the
   * benchmark showed would otherwise latch the engine into CHALLENGE for the
   * rest of the call.
   */
  const acknowledgeCaller = useCallback((): void => {
    acknowledgedEvidenceRef.current = bayesianRef.current.evidenceE;
    const state = bayesianRef.current;
    const next: BayesianRiskState = {
      ...state,
      riskIndex: Math.min(state.riskIndex, ACKNOWLEDGED_RISK_CAP),
      riskLevel: state.riskIndex >= CHALLENGE_THRESHOLD ? 'VERIFY' : state.riskLevel,
      triggerReason:
        'Caller acknowledged — Safe-Word Challenge withheld. Monitoring for escalation.',
    };
    bayesianRef.current = next;
    setBayesian(next);
    showToast('Caller acknowledged. Adamant stays quiet unless the call escalates.');
  }, [showToast]);

  const handleSignOut = async (): Promise<void> => {
    setUserMenuOpen(false);
    stopAll();
    await signOutUser();
    setIncidents([]);
    setPairingCode(null);
    setLinkedGuardians([]);
    if (activeTab === 'profile' || activeTab === 'guardian') navigateTo('monitor');
    showToast('Signed out safely.');
  };

  /**
   * Issue a single-use pairing code for a caregiver to link to this account.
   *
   * The code is read aloud over the phone, so it uses an alphabet with no
   * confusable characters and expires in 15 minutes.
   */
  const handleGeneratePairingCode = async (): Promise<void> => {
    if (!authUser) {
      showToast('Please sign in before generating a caregiver code.');
      navigateTo('auth');
      return;
    }
    const issued = await createPairingCode();
    if (!issued) {
      showToast('Could not generate a pairing code. Try again.');
      return;
    }
    setPairingCode(issued.code);
    showToast('Pairing code generated. It expires in 15 minutes and works once.');
  };

  /** Revoke one caregiver's access to this account's incident log. */
  const handleUnlinkGuardian = async (guardianUid: string): Promise<void> => {
    const ok = await unlinkGuardian(guardianUid);
    if (ok) {
      await refreshLinkedGuardians();
      showToast('Caregiver access revoked.');
    } else {
      showToast('Could not revoke caregiver access.');
    }
  };

  /**
   * Publish the microphone to a linked caregiver over WebRTC.
   *
   * One-way by design: the protected user's mic is published, the
   * caregiver's is not. The audio is never recorded or stored — the
   * caregiver's end runs the same DSP and discards the chunks.
   */
  const handleShareAudio = async (guardianUid: string): Promise<void> => {
    if (!authUser) {
      showToast('Please sign in before sharing audio.');
      navigateTo('auth');
      return;
    }
    setSharingWith(guardianUid);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const handle = await publishAudioToGuardian(stream, guardianUid, {
        onRemoteStream: () => undefined,
        onState: (state, detail) => {
          if (state === 'failed') showToast(detail);
          if (state === 'closed') {
            setSharingWith(null);
            stream.getTracks().forEach((track) => track.stop());
          }
        },
      });
      guardianAudioRef.current = {
        close: () => {
          handle.close();
          stream.getTracks().forEach((track) => track.stop());
          setSharingWith(null);
        },
      };
      showToast('Sharing your call audio with the caregiver. They can now listen in.');
    } catch {
      setSharingWith(null);
      showToast('Could not start the audio share. Check microphone permission.');
    }
  };

  useEffect(() => {
    const handleUnload = (): void => {
      pipelineRef.current.getRingBuffer().wipe();
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      stopAll();
    };
  }, [stopAll]);

  const saveVault = (): void => {
    setVault(vaultDraft);
    setVaultSaving(true);
    try {
      localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(vaultDraft));
    } catch { /* private browsing */ }
    void syncVaultToFirestore(vaultDraft).then((synced) => {
      setVaultSaving(false);
      showToast(
        synced
          ? 'Family Safe-Word Vault saved locally & synced to Firebase.'
          : 'Family Safe-Word Vault saved locally on this device.',
      );
    });
  };

  const wipeVault = (): void => {
    setVault(DEFAULT_VAULT);
    setVaultDraft(DEFAULT_VAULT);
    try {
      localStorage.removeItem(VAULT_STORAGE_KEY);
    } catch { /* private browsing */ }
    void deleteVaultFromFirestore();
    showToast('Vault wiped and reset to defaults.');
  };

  /* ── Local Fallback Evaluation (Strict Privacy / Offline / 429) ─ */
  const evaluateLocalText = useCallback(
    (nextRaw: string, nextAcoustic: number, skipGeminiTextCall = false): void => {
      const nextScrub = scrubPII(nextRaw, [vault.protectedUserName, vault.trustedContactName]);
      const local = runLocalPreFilter(nextScrub.redacted, prevLocalScoreRef.current);
      setDimensions(local.dimensions);
      setFlaggedPhrases(local.matchedSignals);

      const mappedCat: ScamTaxonomyId =
        local.scamCategory === 'Family Distress / Voice Clone'
          ? 'FAMILY_CLONE'
          : local.scamCategory === 'Digital Arrest / Authority'
            ? 'DIGITAL_ARREST'
            : local.scamCategory === 'Bank / OTP / Remote Access'
              ? 'BANK_OTP'
              : 'BENIGN';
      setScamCategory(mappedCat);
      setCallerType(
        nextAcoustic >= 60 && mappedCat !== 'BENIGN'
          ? 'SYNTHETIC_VOICE_CLONE'
          : mappedCat !== 'BENIGN'
            ? 'HUMAN_SCAMMER'
            : 'LIKELY_AUTHENTIC',
      );

      const scores: SixVectorScores = {
        authority: local.dimensions.impersonation,
        urgency: local.dimensions.urgency,
        isolation: local.dimensions.secrecy,
        extraction: local.dimensions.paymentPressure,
        fear: Math.round((local.dimensions.urgency + local.dimensions.secrecy) * 0.5),
        paralinguisticAnomaly: nextAcoustic,
      };

      const updated = updateBayesianRisk(bayesianRef.current, scores, nextAcoustic, {
        promptInjectionDetected: local.promptInjectionDetected,
        explanation: local.explanation,
        acknowledgedEvidenceFloor: acknowledgedEvidenceRef.current ?? undefined,
      });
      setBayesian(updated);

      if (skipGeminiTextCall) return;

      const nowMs = Date.now();
      const shouldCall = shouldCallGeminiApi({
        nowMs,
        lastCallMs: lastApiCallRef.current,
        currentLocalScore: local.compositeScore,
        previousLocalScore: prevLocalScoreRef.current,
        paymentPressure: local.dimensions.paymentPressure,
        hasNewWords: nextScrub.redacted.trim().length > 0,
      });
      prevLocalScoreRef.current = local.compositeScore;

      if (!shouldCall || simulateRateLimitRef.current || !workerUrl) {
        setAnalysisSource('local-fallback');
        return;
      }

      lastApiCallRef.current = nowMs;
      void fetch(`${workerUrl.replace(/\/$/, '')}/api/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          redactedTranscript: nextScrub.redacted,
          acousticScore: nextAcoustic,
          previousRiskLevel: riskLevelRef.current,
        }),
      })
        .then((res) => res.json())
        .then((data: {
          fallback?: boolean;
          urgency?: number;
          secrecy?: number;
          paymentPressure?: number;
          impersonation?: number;
          explanation?: string;
        }) => {
          setApiCallCount((c) => c + 1);
          if (data.fallback) {
            setAnalysisSource('local-fallback');
            return;
          }
          setAnalysisSource('gemini-flash-lite');
          const nextDims: BehavioralDimensions = {
            urgency: data.urgency ?? local.dimensions.urgency,
            secrecy: data.secrecy ?? local.dimensions.secrecy,
            paymentPressure: data.paymentPressure ?? local.dimensions.paymentPressure,
            impersonation: data.impersonation ?? local.dimensions.impersonation,
          };
          setDimensions(nextDims);
          const apiUpdated = updateBayesianRisk(
            bayesianRef.current,
            {
              authority: nextDims.impersonation,
              urgency: nextDims.urgency,
              isolation: nextDims.secrecy,
              extraction: nextDims.paymentPressure,
              fear: Math.round((nextDims.urgency + nextDims.secrecy) * 0.5),
              paralinguisticAnomaly: nextAcoustic,
            },
            nextAcoustic,
            {
              explanation: data.explanation,
              acknowledgedEvidenceFloor: acknowledgedEvidenceRef.current ?? undefined,
            },
          );
          setBayesian(apiUpdated);
        })
        .catch(() => {
          setAnalysisSource('local-fallback');
        });
    },
    [vault.protectedUserName, vault.trustedContactName, workerUrl],
  );

  /* ── Multimodal WAV Chunk Handler -> Gemini Flash-Lite ──── */
  const handleWavChunk = useCallback(
    async (
      wavBase64: string,
      _durationSeconds: number,
      metrics: AcousticMetrics,
      fallbackCaption?: string,
    ): Promise<void> => {
      const sessionAtStart = sessionTokenRef.current;
      const liveAc = smoothedAcousticRef.current;
      const transportAvailable = Boolean(workerUrl) && !simulateRateLimitRef.current;
      const canCallAudioGemini =
        privacyModeRef.current === 'ephemeral-audio' && transportAvailable;
      // Strict mode still ships PII-redacted TEXT to Gemini — just never audio.
      const canCallTextGemini =
        privacyModeRef.current === 'strict-text-only' && transportAvailable;

      if (!canCallAudioGemini) {
        setAnalysisSource('local-fallback');
        const textToEval = transcriptRef.current || fallbackCaption || '';
        if (textToEval) {
          if (!transcriptRef.current && fallbackCaption) {
            setRawTranscript(fallbackCaption);
          }
          evaluateLocalText(textToEval, liveAc, !canCallTextGemini);
        }
        return;
      }

      const controller = new AbortController();
      fetchAbortRef.current = controller;

      // Always scrub PII from prior context before transmitting to the Worker/Gemini
      const redactedPriorContext = scrubPII(transcriptRef.current, [
        vault.protectedUserName,
        vault.trustedContactName,
      ]).redacted.slice(-500);

      try {
        const res = await fetch(`${workerUrl.replace(/\/$/, '')}/api/analyze-audio`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            audioBase64: wavBase64,
            mimeType: 'audio/wav',
            priorContextSummary: redactedPriorContext,
            acousticScore: liveAc,
            previousRiskLevel: riskLevelRef.current,
          }),
        });
        if (sessionAtStart !== sessionTokenRef.current) return;

        const data = (await res.json()) as WorkerAudioResponse;
        if (sessionAtStart !== sessionTokenRef.current) return;
        setApiCallCount((c) => c + 1);

        if (data.fallback || !data.scores) {
          setAnalysisSource('local-fallback');
          const textToEval = transcriptRef.current || fallbackCaption || '';
          if (textToEval) {
            if (!transcriptRef.current && fallbackCaption) setTranscriptClean(fallbackCaption);
            evaluateLocalText(textToEval, liveAc, true);
          }
          return;
        }

        setAnalysisSource('gemini-flash-lite');
        if (data.transcript) {
          setTranscriptClean(appendTranscriptClean(transcriptRef.current, data.transcript));
        }
        if (data.detectedLanguage) setDetectedLanguage(data.detectedLanguage);
        if (data.scamCategory) setScamCategory(data.scamCategory);
        if (data.callerType) setCallerType(data.callerType);
        if (Array.isArray(data.flaggedPhrases) && data.flaggedPhrases.length > 0) {
          setFlaggedPhrases((prev) => Array.from(new Set([...prev, ...data.flaggedPhrases!])));
        }

        const s = data.scores;
        setDimensions({
          urgency: s.urgency,
          secrecy: s.isolation,
          paymentPressure: s.extraction,
          impersonation: s.authority,
        });

        const nextBayes = updateBayesianRisk(bayesianRef.current, s, metrics.score, {
          promptInjectionDetected: data.promptInjectionDetected,
          explanation: data.explanation,
          acknowledgedEvidenceFloor: acknowledgedEvidenceRef.current ?? undefined,
        });
        bayesianRef.current = nextBayes;
        setBayesian(nextBayes);
        setFinalVerdict((prev) =>
          prev !== null
            ? nextBayes.riskLevel === 'CHALLENGE' || nextBayes.riskIndex >= 55
              ? 'SCAM'
              : 'SAFE'
            : null,
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (sessionAtStart !== sessionTokenRef.current) return;
        setAnalysisSource('local-fallback');
        const textToEval = transcriptRef.current || fallbackCaption || '';
        if (textToEval) evaluateLocalText(textToEval, liveAc, true);
      }
    },
    [evaluateLocalText, setTranscriptClean, vault.protectedUserName, vault.trustedContactName, workerUrl],
  );

  /* ── Start Playing Any Real Audio URL (Bundled Demo or Upload) ─ */
  const startAudioPlayback = async (
    audioUrl: string,
    scenarioId: string | null,
    uploaded: boolean,
    offlineCaption?: string,
  ): Promise<void> => {
    resetSessionState();
    const mySession = sessionTokenRef.current;
    const audioEl = audioElRef.current;
    if (!audioEl) return;

    setActiveScenarioId(scenarioId);
    setIsUploadedAudio(uploaded);
    setIsMonitoring(true);
    const canCallAudioGemini =
      Boolean(workerUrl) && !simulateRateLimit && privacyMode === 'ephemeral-audio';
    setAnalysisSource(canCallAudioGemini ? 'gemini-flash-lite' : 'local-fallback');

    let preAnalyzedSec = 0;
    let decodedRam: DecodedAudioRam | null = null;
    if (canCallAudioGemini) {
      setIsAudioPreparing(true);
      const prepController = new AbortController();
      fetchAbortRef.current = prepController;
      decodedRam = await Promise.race([
        decodeAudioInRam(audioUrl, prepController.signal),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2500)),
      ]);
      if (mySession !== sessionTokenRef.current) return;
      const opening = decodedRam ? sliceWavChunkFromRam(decodedRam, 0, 2.5) : null;
      if (opening) {
        preAnalyzedSec = opening.durationSeconds;
        await Promise.race([
          handleWavChunk(opening.wavBase64, opening.durationSeconds, opening.metrics, offlineCaption),
          new Promise<void>((resolve) => window.setTimeout(resolve, 4000)),
        ]);
      }
      if (mySession !== sessionTokenRef.current) return;
      setIsAudioPreparing(false);
    } else if (offlineCaption) {
      setTranscriptClean(offlineCaption);
      evaluateLocalText(offlineCaption, smoothedAcousticRef.current, true);
    }

    await pipelineRef.current.startAudioElement(audioEl, audioUrl, {
      onFrame: (timeData, freqData, metrics, bufSec) => {
        if (mySession !== sessionTokenRef.current) return;
        const smoothed = smoothAcousticScore(smoothedAcousticRef.current, metrics.score);
        smoothedAcousticRef.current = smoothed;
        oscRmsRef.current = metrics.rmsLevel;
        oscTimeDomainRef.current = timeData;
        oscFreqDomainRef.current = freqData;

        const now = performance.now();
        if (now - lastUiMetricsSyncRef.current >= 250) {
          lastUiMetricsSyncRef.current = now;
          setAcousticScore(smoothed);
          setAcousticDetails(metrics);
          setBufferSec(bufSec);
        }
      },
      onWavChunk: (wavBase64, durationSec, metrics) => {
        if (mySession !== sessionTokenRef.current) return;
        void handleWavChunk(wavBase64, durationSec, metrics, offlineCaption);
      },
      onEnded: () => {
        if (mySession !== sessionTokenRef.current) return;
        oscRmsRef.current = 0;
        oscTimeDomainRef.current = null;
        oscFreqDomainRef.current = null;
        setIsMonitoring(false);
        setFinalVerdict(
          bayesianRef.current.riskLevel === 'CHALLENGE' || bayesianRef.current.riskIndex >= 55
            ? 'SCAM'
            : 'SAFE',
        );
      },
      onError: (msg) => {
        if (mySession !== sessionTokenRef.current) return;
        showToast(`Audio playback blocked: ${msg}`);
        stopAll();
      },
    }, { skipInitialChunkSeconds: preAnalyzedSec, decodedRam });
  };

  const runScenario = (scenarioId: string): void => {
    const scenario = CALL_SCENARIOS.find((s) => s.id === scenarioId);
    if (!scenario) return;
    void startAudioPlayback(scenario.audioUrl, scenario.id, false, scenario.offlineCaption);
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    resetSessionState();
    objectUrlRef.current = url;
    showToast(`Analyzing "${file.name}" ephemerally in browser RAM.`);
    void startAudioPlayback(url, null, true);
    e.target.value = '';
  };

  /* ── Live Mic ──────────────────────────────────────────── */
  const startLiveMic = async (): Promise<void> => {
    resetSessionState();
    setIsMonitoring(true);

    try {
      await pipelineRef.current.startLiveMic({
        onFrame: (timeData, freqData, metrics, bufSec) => {
          const smoothed = smoothAcousticScore(smoothedAcousticRef.current, metrics.score);
          smoothedAcousticRef.current = smoothed;
          oscRmsRef.current = metrics.rmsLevel;
          oscTimeDomainRef.current = timeData;
          oscFreqDomainRef.current = freqData;

          const now = performance.now();
          if (now - lastUiMetricsSyncRef.current >= 250) {
            lastUiMetricsSyncRef.current = now;
            setAcousticScore(smoothed);
            setAcousticDetails(metrics);
            setBufferSec(bufSec);
          }
        },
        onWavChunk: (wavBase64, durationSec, metrics) => {
          void handleWavChunk(wavBase64, durationSec, metrics);
        },
      }, { captureMode });

      transcriberRef.current.start({
        onTranscript: (text) => {
          setTranscriptClean(text);
          if (privacyModeRef.current === 'strict-text-only' || !workerUrl || simulateRateLimitRef.current) {
            evaluateLocalText(text, smoothedAcousticRef.current, false);
          }
        },
        onStatus: (status, detail) => {
          if (status === 'unsupported' && detail) showToast(detail);
        },
      });
    } catch {
      stopAll();
      showToast('Microphone access denied — select a scenario or upload an audio file.');
    }
  };

  /* ── Export Redacted Forensic Incident Receipt ─────────── */
  const scrubbed = scrubPII(rawTranscript, [vault.protectedUserName, vault.trustedContactName]);
  const shortName = vault.trustedContactName.split(' ')[0].replace(/\([^)]*\)/g, '').trim();

  const exportIncidentReport = (): void => {
    const report = {
      exportedAt: new Date().toISOString(),
      service: 'Adamant Privacy-First Call Co-Pilot',
      audioBytesStored: 0,
      analysisSource,
      scamCategory: TAXONOMY_LABELS[scamCategory],
      callerType: CALLER_TYPE_LABELS[callerType],
      riskIndex: bayesian.riskIndex,
      riskTrajectory: bayesian.history,
      vectors: dimensions,
      flaggedPhrases,
      redactedTranscript: scrubbed.redacted || '(none)',
      piiItemsScrubbed: scrubbed.redactionCount,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `adamant-incident-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    void logRedactedIncidentToFirestore({
      scamCategory: TAXONOMY_LABELS[scamCategory],
      callerType: CALLER_TYPE_LABELS[callerType],
      riskIndex: bayesian.riskIndex,
      audioBytesStored: 0,
      redactedTranscript: scrubbed.redacted || '(none)',
      flaggedPhrases,
      guardianAccess: guardianAccessMap(linkedGuardians),
    });
    showToast('PII-redacted forensic report downloaded.');
  };

  const getChallengePrompt = (): {
    question: string;
    primaryLabel: string;
    toastMsg: string;
    primaryHref: string | null;
  } => {
    // A `tel:` href is only emitted when we actually have a trusted number to
    // dial. We never fabricate one and we never dial anything ourselves — the
    // browser hands the number to the OS dialer and the user confirms it.
    const trustedTelHref = toTelHref(vault.trustedContactPhone);
    const trustedContact =
      vault.trustedContactName && vault.trustedContactPhone
        ? `${vault.trustedContactName} (${vault.trustedContactPhone})`
        : 'your trusted contact';

    if (activeScenarioId === 'cloned-grandparent' || scamCategory === 'FAMILY_CLONE') {
      return {
        question: vault.safeWordQuestion,
        primaryLabel: `End & Call ${shortName}`,
        toastMsg: `Call ended safely. Opening your phone dialer for ${trustedContact}. Confirm the number before calling.`,
        primaryHref: trustedTelHref,
      };
    }
    if (
      activeScenarioId === 'human-otp-bank' ||
      scamCategory === 'BANK_OTP' ||
      scamCategory === 'TECH_REMOTE' ||
      (dimensions.paymentPressure >= 65 && dimensions.secrecy < 65)
    ) {
      return {
        question: 'Ask for their employee ID & hang up — dial the number on your bank card',
        primaryLabel: 'End & Call Bank',
        toastMsg:
          'Call ended safely. Hang up and dial the official number printed on the back of your bank card — never a number given to you by the caller.',
        // We deliberately have no phone number for "the bank": publishing a
        // specific number here would be a guess. The card is the source of truth.
        primaryHref: null,
      };
    }
    if (
      activeScenarioId === 'digital-arrest-cbi' ||
      scamCategory === 'DIGITAL_ARREST' ||
      scamCategory === 'PARCEL_CUSTOMS' ||
      scamCategory === 'GOVT_TAX' ||
      (dimensions.secrecy >= 65 && dimensions.urgency >= 65)
    ) {
      return {
        question: 'Real police & courts never demand money or video arrest — hang up to verify?',
        primaryLabel: `End & Alert ${shortName}`,
        toastMsg: `Call ended safely. The redacted incident report is ready to share with ${trustedContact} — export it from the Privacy tab.`,
        primaryHref: null,
      };
    }
    return {
      question: vault.safeWordQuestion,
      primaryLabel: `End & Call ${shortName}`,
      toastMsg: `Call ended safely. Opening your phone dialer for ${trustedContact}. Confirm the number before calling.`,
      primaryHref: trustedTelHref,
    };
  };

  const handleBackToMonitor = (): void => {
    if (window.history.length > 1) {
      window.history.back();
    } else {
      navigateTo('monitor');
    }
  };

  /* ═══════════════════════════════════════════════════════
     RENDER (Obsidian Studio Dark — Unchanged Visual Shell)
  ═══════════════════════════════════════════════════════ */
  return (
    <>
      <audio ref={audioElRef} preload="none" style={{ display: 'none' }} />
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        onChange={handleUploadFile}
        style={{ display: 'none' }}
        aria-label="Upload audio file for live scam analysis"
      />

      <header className="topbar" role="banner">
        <div className="topbar-inner">
          <div className="brand">
            <svg className="brand-shield" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 2L4 5.2V10.5L12 14.5V2Z" fill="rgba(255, 255, 255, 0.22)" />
              <path d="M4 10.5V11.2C4 16.3 7.4 20.8 12 22V14.5L4 10.5Z" fill="rgba(255, 255, 255, 0.08)" />
              <path d="M12 2V22C16.6 20.8 20 16.3 20 11.2V5.2L12 2Z" fill="rgba(255, 255, 255, 0.02)" />
              <path
                d="M12 2L4 5.2V11.2C4 16.3 7.4 20.8 12 22C16.6 20.8 20 16.3 20 11.2V5.2L12 2Z"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M12 2V22M4 10.5L12 14.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span className="brand-wordmark">Adamant</span>
          </div>

          <nav className="nav-tabs" role="tablist" aria-label="Application views">
            {(['monitor', 'privacy', 'vault'] as NavTab[]).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={activeTab === tab}
                className={`nav-tab ${activeTab === tab ? 'active' : ''}`}
                onClick={() => navigateTo(tab)}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </nav>

          <div className="topbar-right">
            <button
              type="button"
              className="audio-pill"
              onClick={() => navigateTo('privacy')}
              title="Click to view Privacy Inspector"
            >
              {privacyMode === 'strict-text-only' ? '0 B Audio Uploaded' : '0 B Audio Stored'}
            </button>
            {authUser ? (
              <div className="user-menu-wrap" ref={userMenuRef}>
                <button
                  type="button"
                  className="user-pill-btn"
                  aria-haspopup="menu"
                  aria-expanded={userMenuOpen}
                  onClick={() => setUserMenuOpen((o) => !o)}
                >
                  {authUser.photoURL ? (
                    <img
                      src={authUser.photoURL}
                      alt={authUser.displayName || 'User'}
                      className="user-avatar"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span className="user-avatar-fallback" aria-hidden="true">
                      {(authUser.displayName || authUser.email || 'U').charAt(0).toUpperCase()}
                    </span>
                  )}
                  <span className="user-pill-name">
                    {authUser.displayName || authUser.email?.split('@')[0] || 'Account'}
                  </span>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </button>

                {userMenuOpen && (
                  <div className="user-dropdown" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="dropdown-item"
                      onClick={() => {
                        setUserMenuOpen(false);
                        navigateTo('profile');
                      }}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                        <circle cx="12" cy="7" r="4" />
                      </svg>
                      <span>View Profile</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="dropdown-item danger"
                      onClick={() => void handleSignOut()}
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
                      </svg>
                      <span>Sign Out</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                className={`btn-ghost-sm ${activeTab === 'auth' ? 'active' : ''}`}
                onClick={() => navigateTo('auth')}
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {(isRouteLoading || authBusy || vaultSaving) && (
        <div className="route-progress-track" aria-hidden="true">
          <div className="route-progress-bar" />
        </div>
      )}

      <div className="mobile-nav-row" role="tablist" aria-label="Application views">
        {(['monitor', 'privacy', 'vault'] as NavTab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={activeTab === tab}
            className={`nav-tab ${activeTab === tab ? 'active' : ''}`}
            onClick={() => navigateTo(tab)}
          >
            {tab.charAt(0).toUpperCase() + tab.slice(1)}
          </button>
        ))}
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed', top: 72, left: '50%', transform: 'translateX(-50%)',
            zIndex: 50, maxWidth: 480, width: 'calc(100vw - 32px)',
          }}
        >
          <div className="inline-toast">{toast}</div>
        </div>
      )}

      {activeTab === 'monitor' && (
        <MonitorTab
          oscTimeDomainRef={oscTimeDomainRef}
          oscFreqDomainRef={oscFreqDomainRef}
          oscRmsRef={oscRmsRef}
          bayesian={bayesian}
          isMonitoring={isMonitoring}
          isAudioPreparing={isAudioPreparing}
          finalVerdict={finalVerdict}
          acousticScore={acousticScore}
          acousticDetails={acousticDetails}
          callerType={callerType}
          scamCategory={scamCategory}
          analysisSource={analysisSource}
          apiCallCount={apiCallCount}
          rawTranscript={rawTranscript}
          flaggedPhrases={flaggedPhrases}
          detectedLanguage={detectedLanguage}
          bufferSec={bufferSec}
          dimensions={dimensions}
          challengePrompt={getChallengePrompt()}
          safeWordAnswerHint={vault.safeWordAnswerHint}
          onEndChallengeCall={(msg) => {
            stopAll();
            showToast(msg);
          }}
          onAcknowledgeCaller={acknowledgeCaller}
          onShowToast={showToast}
        />
      )}

      {activeTab === 'privacy' && (
        <PrivacyTab
          rawTranscript={rawTranscript}
          redactedText={scrubbed.redacted}
          redactionCount={scrubbed.redactionCount}
          privacyMode={privacyMode}
          simulateRateLimit={simulateRateLimit}
          acousticScore={acousticScore}
          onExportReport={exportIncidentReport}
          onChangePrivacyMode={(next) => {
            setPrivacyMode(next);
            showToast(
              next === 'strict-text-only'
                ? 'Strict 0 B Audio mode — only redacted text leaves browser.'
                : 'Ephemeral Audio Stream mode — 5s WAV chunks analyzed in-memory.',
            );
          }}
          onChangeSimulateRateLimit={(checked) => {
            setSimulateRateLimit(checked);
            showToast(
              checked
                ? 'Simulating Gemini 429 — local engine active.'
                : 'Live Gemini Flash-Lite mode restored.',
            );
          }}
        />
      )}

      {activeTab === 'vault' && (
        <VaultTab
          vaultDraft={vaultDraft}
          vaultSaving={vaultSaving}
          onChangeDraft={setVaultDraft}
          onSave={saveVault}
          onWipe={wipeVault}
        />
      )}

      {activeTab === 'auth' && (
        <AuthPage
          authMode={authMode}
          firstName={authFirstName}
          lastName={authLastName}
          mobileNumber={authMobile}
          authEmail={authEmail}
          authPassword={authPassword}
          confirmPassword={authConfirmPassword}
          authError={authError}
          authBusy={authBusy}
          onBack={handleBackToMonitor}
          onGoogleSignIn={() => void handleGoogleSignIn()}
          onEmailAuth={(e) => void handleEmailAuth(e)}
          onChangeFirstName={setAuthFirstName}
          onChangeLastName={setAuthLastName}
          onChangeMobileNumber={setAuthMobile}
          onChangeEmail={setAuthEmail}
          onChangePassword={setAuthPassword}
          onChangeConfirmPassword={setAuthConfirmPassword}
          onToggleMode={() => {
            setAuthError(null);
            setAuthConfirmPassword('');
            setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
          }}
        />
      )}

      {activeTab === 'profile' && (
        <ProfilePage
          authUser={authUser}
          incidents={incidents}
          incidentsLoading={incidentsLoading}
          onBack={handleBackToMonitor}
          onGoToSignIn={() => navigateTo('auth')}
          onSignOut={() => void handleSignOut()}
          onGeneratePairingCode={() => void handleGeneratePairingCode()}
          onOpenGuardian={() => navigateTo('guardian')}
          pairingCode={pairingCode}
          linkedGuardians={linkedGuardians}
          sharingWith={sharingWith}
          onShareAudio={(guardianUid) => void handleShareAudio(guardianUid)}
          onUnlinkGuardian={(guardianUid) => void handleUnlinkGuardian(guardianUid)}
          onChangePassword={async (currPw, nextPw) => {
            await changeUserPassword(currPw, nextPw);
            showToast('Password updated successfully.');
          }}
        />
      )}

      {activeTab === 'guardian' && (
        <GuardianPage
          authUser={authUser}
          onBack={handleBackToMonitor}
          onGoToSignIn={() => navigateTo('auth')}
          onShowToast={showToast}
        />
      )}

      {activeTab === 'monitor' && (
        <nav className="command-dock" aria-label="Call scenario and microphone controls">
          {CALL_SCENARIOS.map((sc, idx) => (
            <React.Fragment key={sc.id}>
              {idx > 0 && <span className="dock-sep" aria-hidden="true" />}
              <button
                type="button"
                className={`dock-btn ${activeScenarioId === sc.id ? 'active' : ''}`}
                onClick={() => runScenario(sc.id)}
                title={sc.title}
              >
                {sc.label}
              </button>
            </React.Fragment>
          ))}

          <span className="dock-sep" aria-hidden="true" />

          <button
            type="button"
            className={`dock-btn ${isUploadedAudio ? 'active' : ''}`}
            onClick={() => {
              if (!authUser) {
                showToast('Please sign in with Google or Email to upload and analyze audio.');
                navigateTo('auth');
                return;
              }
              fileInputRef.current?.click();
            }}
            title="Upload any .mp3 or .wav file for live analysis (Sign-in required)"
          >
            Upload Audio
          </button>

          <span className="dock-sep" aria-hidden="true" />

          <button
            type="button"
            className={`dock-btn ${isMonitoring && !activeScenarioId && !isUploadedAudio ? 'active' : ''}`}
            onClick={() => {
              if (isMonitoring && !activeScenarioId && !isUploadedAudio) {
                const verdict: 'SAFE' | 'SCAM' =
                  bayesianRef.current.riskLevel === 'CHALLENGE' || bayesianRef.current.riskIndex >= 55
                    ? 'SCAM'
                    : 'SAFE';
                resetSessionState({ keepScores: true, keepVerdict: verdict });
                showToast('Microphone stopped. Ephemeral transcript & RAM buffer wiped.');
              } else if (!authUser) {
                showToast('Please sign in with Google or Email to use Live Mic.');
                navigateTo('auth');
              } else {
                void startLiveMic();
              }
            }}
            title="Start or stop live microphone monitoring (Sign-in required)"
          >
            {isMonitoring && !activeScenarioId && !isUploadedAudio ? 'Stop Mic' : 'Live Mic'}
          </button>

          <button
            type="button"
            className={`dock-btn ${captureMode === 'speakerphone' ? 'active' : ''}`}
            onClick={() => {
              const next: CaptureMode =
                captureMode === 'headset' ? 'speakerphone' : 'headset';
              setCaptureMode(next);
              showToast(
                next === 'speakerphone'
                  ? 'Speakerphone capture — browser echo cancellation, noise suppression and AGC disabled so the acoustic analyzer sees the raw room signal.'
                  : 'Headset capture — echo cancellation, noise suppression and AGC enabled.',
              );
            }}
            title="Mic capture mode: headset (earbuds/headphones) or speakerphone (phone on speaker)"
          >
            {captureMode === 'speakerphone' ? 'Speaker' : 'Headset'}
          </button>

          <span className="dock-sep" aria-hidden="true" />

          <button
            type="button"
            className="dock-btn"
            onClick={() => {
              resetSessionState();
              showToast('Monitor reset. RAM ring buffer wiped.');
            }}
            title="Reset monitor state"
          >
            Reset
          </button>
        </nav>
      )}
    </>
  );
}
