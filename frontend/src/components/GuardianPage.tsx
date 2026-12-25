import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  claimPairingCode,
  loadGuardianLink,
  normalisePairingCode,
  readGuardianHint,
  revokeGuardianLink,
  subscribeGuardianIncidents,
  subscribeLiveStatus,
  type GuardianIncident,
  type GuardianLinkIdentity,
  type LiveStatus,
} from '../lib/guardianLink';
import { buildChallengeAlert, defaultAlertBaseUrl, generateAlertTopic, readCaregiverAlertConfig, saveCaregiverAlertConfig, sendCaregiverAlert, type CaregiverAlertConfig } from '../lib/caregiverAlert';
import { receiveGuardianAudio } from '../lib/guardianAudioLink';
import type { AuthUserSummary } from '../lib/firebaseSync';

interface GuardianPageProps {
  authUser: AuthUserSummary | null;
  onBack: () => void;
  onGoToSignIn: () => void;
  onShowToast: (msg: string) => void;
}

/**
 * The Guardian view.
 *
 * This page is what a relative opens when they receive a caregiver alert. It
 * shows the protected user's **live risk level** and their **redacted
 * incident log** — and nothing else. There is no audio, and the transcript
 * shown here is the same redacted transcript the protected user chose to
 * log; the guardian never receives more than the owner already stored.
 */
export const GuardianPage: React.FC<GuardianPageProps> = ({
  authUser,
  onBack,
  onGoToSignIn,
  onShowToast,
}) => {
  const [link, setLink] = useState<GuardianLinkIdentity | null>(() => readGuardianHint());
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const [incidents, setIncidents] = useState<GuardianIncident[]>([]);
  const [codeInput, setCodeInput] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [alertConfig, setAlertConfig] = useState<CaregiverAlertConfig | null>(() =>
    readCaregiverAlertConfig(),
  );
  const [alertTopicDraft, setAlertTopicDraft] = useState('');
  const [audioState, setAudioState] = useState<'idle' | 'waiting' | 'connected' | 'failed'>('idle');
  const [audioDetail, setAudioDetail] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioSessionRef = useRef<{ close: () => void } | null>(null);

  const refreshLink = useCallback(async (): Promise<void> => {
    const loaded = await loadGuardianLink();
    setLink(loaded);
  }, []);

  useEffect(() => {
    if (!authUser) {
      setLink(null);
      return;
    }
    void refreshLink();
  }, [authUser, refreshLink]);

  useEffect(() => {
    if (!link || !authUser) {
      setStatus(null);
      setIncidents([]);
      return;
    }
    const unsubscribeStatus = subscribeLiveStatus(link.ownerUid, setStatus);
    const unsubscribeIncidents = subscribeGuardianIncidents(
      link.ownerUid,
      authUser.uid,
      setIncidents,
    );
    return () => {
      unsubscribeStatus();
      unsubscribeIncidents();
    };
  }, [link, authUser]);

  const handleClaim = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setClaimError(null);
    const code = normalisePairingCode(codeInput);
    if (code.length < 6) {
      setClaimError('Enter the 8-character code from Adamant.');
      return;
    }
    setClaimBusy(true);
    try {
      const claimed = await claimPairingCode(code, 'Protected user');
      if (!claimed) {
        setClaimError('That code is invalid, expired, or already used.');
        return;
      }
      setLink(claimed);
      setCodeInput('');
      onShowToast('Guardian link established.');
    } finally {
      setClaimBusy(false);
    }
  };

  const handleUnlink = async (): Promise<void> => {
    const ok = await revokeGuardianLink();
    if (ok) {
      setLink(null);
      setStatus(null);
      setIncidents([]);
      onShowToast('Guardian link removed.');
    } else {
      onShowToast('Could not remove the guardian link.');
    }
  };

  /**
   * Join the protected user's one-way audio session.
   *
   * The caregiver's microphone is never published — this only subscribes to
   * the protected user's stream. The audio is played locally and is not
   * recorded or forwarded anywhere.
   */
  const handleJoinAudio = useCallback(async (): Promise<void> => {
    if (!link) return;
    audioSessionRef.current?.close();
    setAudioState('waiting');
    setAudioDetail('Calling the protected user…');
    try {
      const session = await receiveGuardianAudio(link.ownerUid, {
        onRemoteStream: (stream) => {
          if (audioRef.current) {
            audioRef.current.srcObject = stream;
            void audioRef.current.play().catch(() => undefined);
          }
          setAudioState('connected');
          setAudioDetail('You are listening in. Your microphone stays off.');
        },
        onState: (state, detail) => {
          setAudioState(state === 'closed' ? 'idle' : state);
          setAudioDetail(detail);
        },
      });
      audioSessionRef.current = session;
    } catch {
      setAudioState('failed');
      setAudioDetail('Could not start the audio session.');
    }
  }, [link]);

  const handleLeaveAudio = (): void => {
    audioSessionRef.current?.close();
    audioSessionRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
    setAudioState('idle');
    setAudioDetail('');
  };

  useEffect(
    () => () => {
      audioSessionRef.current?.close();
    },
    [],
  );

  const handleSaveTopic = (e: React.FormEvent): void => {
    e.preventDefault();
    const topic = alertTopicDraft.trim();
    if (!topic) return;
    const config = { baseUrl: defaultAlertBaseUrl(), topic };
    saveCaregiverAlertConfig(config);
    setAlertConfig(config);
    setAlertTopicDraft('');
    onShowToast('Caregiver alert topic saved on this device.');
  };

  const handleTestAlert = async (): Promise<void> => {
    const sent = await sendCaregiverAlert(
      alertConfig,
      buildChallengeAlert(`${window.location.origin}/guardian`),
    );
    onShowToast(sent ? 'Test alert sent.' : 'Test alert failed to send.');
  };

  if (!authUser) {
    return (
      <main className="page-shell page-enter" role="main">
        <div className="obs-panel verification-sheet">
          <span className="verification-safe">Sign in to link a protected user.</span>
          <div className="verification-actions">
            <button type="button" className="btn-ivory" onClick={onGoToSignIn}>
              Sign in
            </button>
            <button type="button" className="btn-ghost" onClick={onBack}>
              Back
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main key="guardian" className="page-shell page-enter" role="main">
      <header className="page-header">
        <div>
          <h1>Guardian Link</h1>
          <p className="page-subtitle">
            Live risk level and redacted incident log for someone you look after. No audio is
            ever shared — only the risk index and the redacted log the protected user chose to
            keep.
          </p>
        </div>
        <button type="button" className="btn-ghost" onClick={onBack}>
          Back to monitor
        </button>
      </header>

      {link ? (
        <>
          <section className="obs-panel guardian-status-panel" aria-live="polite">
            <div className="guardian-status-head">
              <span className="risk-label">Protected user</span>
              <strong className="guardian-owner-name">{link.ownerDisplayName}</strong>
            </div>
            <div className="monitor-top-row">
              <div className="obs-panel risk-index-panel">
                <span
                  className={`risk-numeral${status?.riskLevel === 'CHALLENGE' ? ' risk-challenge' : ''}`}
                  aria-label={`Risk index ${status?.riskIndex ?? 0} out of 100`}
                >
                  {status?.riskIndex ?? '—'}
                </span>
                <span className="risk-label">Risk Index</span>
                {status ? (
                  <div
                    className={`risk-verdict ${status.riskLevel === 'CHALLENGE' ? 'risk-verdict-scam' : status.riskLevel === 'VERIFY' ? 'risk-verdict-verifying' : 'risk-verdict-safe'}`}
                  >
                    {status.riskLevel === 'CHALLENGE'
                      ? 'Safe-Word Challenge'
                      : status.riskLevel === 'VERIFY'
                        ? 'Caution'
                        : 'Safe'}
                  </div>
                ) : (
                  <div className="risk-verdict risk-verdict-verifying">Waiting for signal</div>
                )}
              </div>
            </div>
            <p className="guardian-status-note">
              {status
                ? `Last update ${status.updatedAtLabel}.`
                : 'No live signal yet — the protected user has not started a monitored call.'}
            </p>
            <button type="button" className="btn-ghost-sm" onClick={handleUnlink}>
              Remove this link
            </button>
          </section>

          <section className="obs-panel guardian-incidents-panel">
            <h2 className="panel-title">Incident Timeline — Redacted Logs Only</h2>
            {incidents.length === 0 ? (
              <p className="empty-state">
                No incidents shared yet. The protected user chooses which incidents a guardian can
                see.
              </p>
            ) : (
              <ul className="incident-list">
                {incidents.map((incident) => (
                  <li key={incident.id} className="incident-row">
                    <div className="incident-row-head">
                      <span className="incident-risk">{incident.riskIndex}</span>
                      <span className="incident-category">{incident.scamCategory}</span>
                      <span className="incident-time">{incident.createdAtLabel}</span>
                    </div>
                    {incident.flaggedPhrases.length > 0 && (
                      <div className="incident-flags">
                        {incident.flaggedPhrases.map((phrase, i) => (
                          <span key={`${incident.id}-flag-${i}`} className="flag-chip">
                            {phrase}
                          </span>
                        ))}
                      </div>
                    )}
                    {incident.redactedTranscript && (
                      <p className="incident-transcript">{incident.redactedTranscript}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <section className="obs-panel guardian-link-panel">
          <h2 className="panel-title">Link a protected user</h2>
          <p className="panel-note">
            Ask them to open Adamant, go to Profile, and generate a pairing code. The code expires
            in 15 minutes and can be used once.
          </p>
          <form className="guardian-code-form" onSubmit={handleClaim}>
            <div className="vault-field">
              <label htmlFor="guardian-code">Pairing code</label>
              <input
                id="guardian-code"
                type="text"
                value={codeInput}
                maxLength={12}
                placeholder="e.g. 7K2M9QXR"
                autoComplete="one-time-code"
                onChange={(e) => setCodeInput(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-ivory" disabled={claimBusy}>
              {claimBusy ? 'Linking…' : 'Link'}
            </button>
          </form>
          {claimError && (
            <p className="auth-error" role="alert">
              {claimError}
            </p>
          )}
        </section>
      )}

      {link && (
        <section className="obs-panel guardian-audio-panel">
          <h2 className="panel-title">Listen in</h2>
          <p className="panel-note">
            Optional. Opens a one-way audio channel so you can hear the call and intervene if the
            Safe-Word Challenge is raised. Your microphone stays off — the protected user publishes,
            you listen. Nothing is recorded.
          </p>
          <div className="verification-actions">
            {audioState === 'connected' ? (
              <button type="button" className="btn-ghost" onClick={handleLeaveAudio}>
                Leave the call
              </button>
            ) : (
              <button
                type="button"
                className="btn-ivory"
                onClick={() => void handleJoinAudio()}
                disabled={audioState === 'waiting'}
              >
                {audioState === 'waiting' ? 'Connecting…' : 'Listen to the call'}
              </button>
            )}
          </div>
          {audioDetail && (
            <p className="guardian-status-note" aria-live="polite">
              {audioDetail}
            </p>
          )}
          <audio ref={audioRef} autoPlay playsInline className="guardian-audio-element" />
        </section>
      )}

      <section className="obs-panel guardian-alert-panel">
        <h2 className="panel-title">Caregiver push alerts</h2>
        <p className="panel-note">
          Optional. Sends a notification to the ntfy app when a Safe-Word Challenge is raised. The
          notification carries <strong>a risk level and a link only</strong> — never the transcript,
          never a phone number, never audio.
        </p>
        {alertConfig ? (
          <div className="guardian-alert-active">
            <p className="guardian-alert-topic-label">
              Topic: <code>{alertConfig.topic}</code>
            </p>
            <p className="panel-note">
              Treat this topic like a password — anyone who knows it can read the alerts. Subscribe
              with the same topic in the ntfy app.
            </p>
            <div className="verification-actions">
              <button type="button" className="btn-ghost-sm" onClick={handleTestAlert}>
                Send a test alert
              </button>
            </div>
          </div>
        ) : (
          <form className="guardian-code-form" onSubmit={handleSaveTopic}>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setAlertTopicDraft(generateAlertTopic())}
            >
              Generate a private topic
            </button>
            <div className="vault-field">
              <label htmlFor="guardian-topic">ntfy topic</label>
              <input
                id="guardian-topic"
                type="text"
                value={alertTopicDraft}
                placeholder="ntfy topic"
                onChange={(e) => setAlertTopicDraft(e.target.value)}
              />
            </div>
            <button type="submit" className="btn-ivory" disabled={!alertTopicDraft.trim()}>
              Save
            </button>
          </form>
        )}
      </section>
    </main>
  );
};
