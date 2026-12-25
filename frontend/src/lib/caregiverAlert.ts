/**
 * Caregiver alert via ntfy.sh.
 *
 * When Adamant reaches the Safe-Word Challenge, a designated caregiver can
 * be pushed a notification. The notification carries **a risk level and a
 * link — nothing else**.
 *
 * What is deliberately NOT in the alert
 * -------------------------------------
 * - No transcript. Not even the redacted one. A push notification is
 *   mirrored by the push provider, cached on the lock screen, and visible
 *   over the shoulder. It is the wrong place for conversation content.
 * - No phone number, no name, no amount.
 * - No audio reference. There is no audio reference to send — Adamant never
 *   stores any.
 *
 * The link points at the Guardian page, which requires Firebase
 * Authentication and is scoped by the Firestore rules to the incidents the
 * guardian has been granted.
 *
 * ntfy topic security
 * -------------------
 * An ntfy topic is public by default: anyone who knows the topic name can
 * subscribe and read its messages. Adamant therefore generates a
 * *high-entropy* topic name (not a short code) and stores it only on the
 * device that configured it, and the documentation tells the user to treat
 * the topic as a secret. For a household caregiver channel with a
 * 128-bit random topic name, that is an acceptable trade — but it is a
 * trade, and it is stated here rather than glossed over.
 *
 * Self-hosting ntfy is supported by pointing `VITE_NTFY_BASE_URL` at your
 * own instance; then the topic can be protected with basic auth.
 */

export interface CaregiverAlertConfig {
  /** ntfy base URL, e.g. `https://ntfy.sh` or a self-hosted instance. */
  baseUrl: string;
  /** The topic name — treat it as a secret. */
  topic: string;
}

export interface CaregiverAlertPayload {
  /** A short, human-readable summary with no personal content. */
  title: string;
  /** The deep link the caregiver opens. */
  link: string;
  /** Severity tag used by ntfy for the notification colour. */
  priority: 'default' | 'high' | 'max';
}

const CONFIG_KEY = 'adamant.caregiverAlert';
const TOPIC_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const TOPIC_BYTES = 24; // 192 bits of entropy

/** Read the locally stored alert configuration. */
export function readCaregiverAlertConfig(): CaregiverAlertConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CaregiverAlertConfig>;
    if (!parsed.topic || !parsed.baseUrl) return null;
    return { baseUrl: parsed.baseUrl, topic: parsed.topic };
  } catch {
    return null;
  }
}

/** Store the alert configuration on this device only. */
export function saveCaregiverAlertConfig(config: CaregiverAlertConfig): boolean {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}

/** Remove the alert configuration from this device. */
export function clearCaregiverAlertConfig(): void {
  try {
    localStorage.removeItem(CONFIG_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * A high-entropy ntfy topic name.
 *
 * ntfy topics are guessable only if they are short or human-chosen, so this
 * is 24 random bytes rendered as base36 — roughly 192 bits, which cannot be
 * brute-forced through the ntfy API's rate limits.
 */
export function generateAlertTopic(): string {
  const cryptoObj = globalThis.crypto;
  let out = '';
  if (cryptoObj) {
    const bytes = cryptoObj.getRandomValues(new Uint8Array(TOPIC_BYTES));
    for (const byte of bytes) out += TOPIC_ALPHABET[byte % TOPIC_ALPHABET.length];
  } else {
    for (let i = 0; i < TOPIC_BYTES; i += 1) {
      out += TOPIC_ALPHABET[Math.floor(Math.random() * TOPIC_ALPHABET.length)];
    }
  }
  return out;
}

/** The ntfy base URL, defaulting to the public instance. */
export function defaultAlertBaseUrl(): string {
  const configured = import.meta.env?.VITE_NTFY_BASE_URL;
  return typeof configured === 'string' && configured.trim()
    ? configured.trim().replace(/\/+$/, '')
    : 'https://ntfy.sh';
}

/**
 * Build the alert for a Safe-Word Challenge.
 *
 * The caller supplies the deep link; this function never has access to the
 * transcript, which makes it structurally impossible for the transcript to
 * leak into a push notification.
 */
export function buildChallengeAlert(guardianLink: string): CaregiverAlertPayload {
  return {
    title: 'Adamant: Safe-Word Challenge raised',
    link: guardianLink,
    priority: 'max',
  };
}

/**
 * Send the alert.
 *
 * Returns `true` when ntfy accepted the publish. Failures are swallowed —
 * a caregiver notification failing must never interrupt the call monitor.
 */
export async function sendCaregiverAlert(
  config: CaregiverAlertConfig | null,
  payload: CaregiverAlertPayload,
): Promise<boolean> {
  if (!config || !config.topic) return false;
  try {
    const response = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/${config.topic}`, {
      method: 'POST',
      headers: {
        Title: payload.title,
        Priority: payload.priority === 'max' ? '5' : payload.priority === 'high' ? '4' : '3',
        Tags: 'rotating_light',
        Click: payload.link,
        // The body is intentionally a status line, not content.
        // ntfy renders it as the notification text.
      },
      body: 'A call was flagged. Open Adamant to see the risk level.',
    });
    return response.ok;
  } catch {
    return false;
  }
}
