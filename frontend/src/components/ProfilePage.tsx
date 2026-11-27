import React from 'react';
import type { AuthUserSummary, StoredIncident } from '../lib/firebaseSync';

interface ProfilePageProps {
  authUser: AuthUserSummary | null;
  incidents: StoredIncident[];
  incidentsLoading: boolean;
  onBack: () => void;
  onGoToSignIn: () => void;
  onSignOut: () => void;
}

export const ProfilePage: React.FC<ProfilePageProps> = ({
  authUser,
  incidents,
  incidentsLoading,
  onBack,
  onGoToSignIn,
  onSignOut,
}) => (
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
                <div className="profile-email">{authUser.email || 'Verified account'}</div>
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

          <div className="obs-panel">
            <div className="panel-header">
              <span className="panel-title">Previous Recordings &amp; Scam Scores</span>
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
                No previous recordings or scam alerts saved yet. Run Upload Audio, Live Mic, or a
                scenario while signed in to save redacted incident scores.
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
