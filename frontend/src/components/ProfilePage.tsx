import React, { useState } from 'react';
import type { AuthUserSummary, StoredIncident } from '../lib/firebaseSync';
import type { LinkedGuardian } from '../lib/guardianLink';

interface ProfilePageProps {
  authUser: AuthUserSummary | null;
  incidents: StoredIncident[];
  incidentsLoading: boolean;
  onBack: () => void;
  onGoToSignIn: () => void;
  onSignOut: () => void;
  onGeneratePairingCode: () => void;
  onOpenGuardian: () => void;
  pairingCode: string | null;
  linkedGuardians: LinkedGuardian[];
  sharingWith: string | null;
  onShareAudio: (guardianUid: string) => void;
  onUnlinkGuardian: (guardianUid: string) => void;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  authUser,
  incidents,
  incidentsLoading,
  onBack,
  onGoToSignIn,
  onSignOut,
  onGeneratePairingCode,
  onOpenGuardian,
  pairingCode,
  linkedGuardians,
  sharingWith,
  onShareAudio,
  onUnlinkGuardian,
  onChangePassword,
}) => {
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);

  const handlePasswordSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    if (!currentPw) {
      setPwError('Enter your current password.');
      return;
    }
    if (newPw.length < 6) {
      setPwError('New password must be at least 6 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await onChangePassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setPwSuccess('Password updated successfully.');
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <main key="profile" className="page-shell page-enter" role="main">
      <div className="profile-stack">
        <div>
          <button type="button" className="back-link" onClick={onBack}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
            <span>Back to Monitor</span>
          </button>
        </div>

        {!authUser ? (
          <div className="obs-panel-padded" style={{ textAlign: 'center', padding: '44px 28px' }}>
            <h1 className="vault-heading">Sign in required</h1>
            <p className="vault-sub" style={{ marginBottom: 22 }}>
              Sign in with Google or Email to view your profile and saved scam analysis history.
            </p>
            <button type="button" className="btn-ivory" onClick={onGoToSignIn}>
              Go to Sign In
            </button>
          </div>
        ) : (
          <>
            <div className="obs-panel-padded profile-header-card">
              <div className="profile-identity">
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName || 'User'}
                    className="profile-avatar-lg"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="profile-avatar-lg-fallback" aria-hidden="true">
                    {(authUser.displayName || authUser.email || 'U').charAt(0).toUpperCase()}
                  </span>
                )}
                <div>
                  <div className="profile-name">
                    {authUser.displayName || authUser.email?.split('@')[0] || 'Verified User'}
                  </div>
                  <div className="profile-email">
                    {authUser.email || 'Verified account'}
                    {authUser.phoneNumber ? ` · ${authUser.phoneNumber}` : ''}
                  </div>
                  <span className="profile-meta-pill">{authUser.providerLabel}</span>
                </div>
              </div>
              <button
                type="button"
                className="btn-ghost"
                style={{ color: '#E07060', borderColor: 'rgba(200, 90, 75, 0.35)' }}
                onClick={onSignOut}
              >
                Sign Out
              </button>
            </div>

            {authUser.providerId === 'password' && (
              <div className="obs-panel-padded">
                <div className="panel-header" style={{ padding: 0, marginBottom: 18 }}>
                  <span className="panel-title">Change Password</span>
                  <span className="panel-meta">One Password Per Email Account</span>
                </div>
                <form onSubmit={(e) => void handlePasswordSubmit(e)}>
                  <div className="vault-fields" style={{ marginTop: 0 }}>
                    <div className="vault-field">
                      <label htmlFor="profile-current-pw">Current Password</label>
                      <input
                        id="profile-current-pw"
                        type="password"
                        value={currentPw}
                        onChange={(e) => setCurrentPw(e.target.value)}
                        placeholder="Enter current password"
                        autoComplete="current-password"
                        required
                      />
                    </div>
                    <div className="vault-field">
                      <label htmlFor="profile-new-pw">New Password</label>
                      <input
                        id="profile-new-pw"
                        type="password"
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        placeholder="Minimum 6 characters"
                        autoComplete="new-password"
                        required
                      />
                    </div>
                    <div className="vault-field">
                      <label htmlFor="profile-confirm-pw">Confirm New Password</label>
                      <input
                        id="profile-confirm-pw"
                        type="password"
                        value={confirmPw}
                        onChange={(e) => setConfirmPw(e.target.value)}
                        placeholder="Re-enter new password"
                        autoComplete="new-password"
                        required
                      />
                    </div>
                  </div>

                  {pwError && (
                    <div className="auth-error" role="alert">
                      {pwError}
                    </div>
                  )}
                  {pwSuccess && (
                    <div
                      role="status"
                      style={{
                        marginTop: 14,
                        padding: '10px 14px',
                        borderRadius: 10,
                        fontSize: 13,
                        color: '#34d399',
                        border: '1px solid rgba(52, 211, 153, 0.35)',
                        background: 'rgba(52, 211, 153, 0.08)',
                      }}
                    >
                      {pwSuccess}
                    </div>
                  )}

                  <div style={{ marginTop: 18 }}>
                    <button type="submit" className="btn-ivory" disabled={pwBusy}>
                      {pwBusy ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="obs-spinner" />
                          <span>Updating...</span>
                        </span>
                      ) : (
                        'Update Password'
                      )}
                    </button>
                  </div>
                </form>
              </div>
            )}

            <div className="obs-panel">
              <div className="panel-header">
                <span className="panel-title">Guardian Link</span>
                <span className="panel-meta">Risk Level Only · Never Audio</span>
              </div>

              <p className="panel-note">
                Link a relative so they can see your live risk level and the redacted incident log
                you choose to share. They never receive audio, and a caregiver alert carries a risk
                level and a link — never the transcript.
              </p>

              <div className="verification-actions">
                <button type="button" className="btn-ivory" onClick={onGeneratePairingCode}>
                  Generate pairing code
                </button>
                <button type="button" className="btn-ghost" onClick={onOpenGuardian}>
                  Open Guardian view
                </button>
              </div>

              {pairingCode && (
                <div className="guardian-code-display" role="status">
                  <span className="panel-title">Read this code to your caregiver</span>
                  <code className="guardian-code-value">{pairingCode}</code>
                  <span className="panel-meta">Expires in 15 minutes · single use</span>
                </div>
              )}

              {linkedGuardians.length > 0 && (
                <div className="guardian-linked-list">
                  <span className="panel-title">Linked caregivers</span>
                  {linkedGuardians.map((guardian) => (
                    <div key={guardian.guardianUid} className="guardian-linked-row">
                      <span className="guardian-linked-name">
                        {guardian.ownerDisplayName || 'Guardian'} · linked{' '}
                        {guardian.linkedAtLabel}
                      </span>
                      <span className="guardian-linked-actions">
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => onShareAudio(guardian.guardianUid)}
                          disabled={sharingWith === guardian.guardianUid}
                        >
                          {sharingWith === guardian.guardianUid
                            ? 'Sharing…'
                            : 'Share call audio'}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={() => onUnlinkGuardian(guardian.guardianUid)}
                        >
                          Revoke
                        </button>
                      </span>
                    </div>
                  ))}
                  <p className="panel-note">
                    &ldquo;Share call audio&rdquo; opens a one-way WebRTC channel so your caregiver
                    can hear the call and intervene. Your microphone is published; theirs stays off.
                    The audio is never recorded or stored.
                  </p>
                </div>
              )}
            </div>

            <div className="obs-panel">
              <div className="panel-header">
                <span className="panel-title">Incident Timeline — Redacted Logs Only</span>
                <span className="panel-meta">0 B Audio Stored · Redacted Logs Only</span>
              </div>

              {incidentsLoading ? (
                <div className="auth-loading-state">
                  <div className="obs-spinner-lg" />
                  <p className="auth-loading-text">Loading analysis history from Firestore...</p>
                </div>
              ) : incidents.length === 0 ? (
                <div
                  style={{
                    padding: '36px 24px',
                    textAlign: 'center',
                    color: 'var(--ink-muted)',
                    fontSize: 14,
                  }}
                >
                  No incidents logged yet. Run Upload Audio, Live Mic, or a scenario while signed in
                  to save redacted incident scores — no audio is ever stored.
                </div>
              ) : (
                <div className="incident-list">
                  {incidents.map((inc) => (
                    <div key={inc.id} className="incident-item">
                      <div className="incident-top">
                        <span className="incident-cat">{inc.scamCategory}</span>
                        <span className="incident-score-badge">Risk Index {inc.riskIndex}</span>
                      </div>
                      <div className="incident-transcript">
                        {inc.redactedTranscript || '(no transcript)'}
                      </div>
                      <div className="incident-meta">
                        {inc.createdAtLabel} · {inc.callerType} · {inc.audioBytesStored} B audio stored
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
};
