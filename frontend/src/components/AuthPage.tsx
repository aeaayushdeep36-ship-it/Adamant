import React from 'react';

interface AuthPageProps {
  authMode: 'signin' | 'signup';
  firstName: string;
  lastName: string;
  mobileNumber: string;
  authEmail: string;
  authPassword: string;
  confirmPassword: string;
  authError: string | null;
  authBusy: boolean;
  onBack: () => void;
  onGoogleSignIn: () => void;
  onEmailAuth: (e: React.FormEvent) => void;
  onChangeFirstName: (val: string) => void;
  onChangeLastName: (val: string) => void;
  onChangeMobileNumber: (val: string) => void;
  onChangeEmail: (val: string) => void;
  onChangePassword: (val: string) => void;
  onChangeConfirmPassword: (val: string) => void;
  onToggleMode: () => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({
  authMode,
  firstName,
  lastName,
  mobileNumber,
  authEmail,
  authPassword,
  confirmPassword,
  authError,
  authBusy,
  onBack,
  onGoogleSignIn,
  onEmailAuth,
  onChangeFirstName,
  onChangeLastName,
  onChangeMobileNumber,
  onChangeEmail,
  onChangePassword,
  onChangeConfirmPassword,
  onToggleMode,
}) => (
  <main key="auth" className="page-shell page-enter" role="main">
    <div className="vault-centering" style={{ paddingTop: 20 }}>
      <div className="vault-card" style={{ maxWidth: 460 }}>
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

        {authBusy ? (
          <div className="auth-loading-state">
            <div className="obs-spinner-lg" />
            <p className="auth-loading-text">Verifying account with Firebase...</p>
          </div>
        ) : (
          <>
            <h1 className="vault-heading">
              {authMode === 'signin' ? 'Sign in to Adamant' : 'Create Verified Account'}
            </h1>
            <p className="vault-sub">
              Sign in with Google or Email to unlock Upload Audio, Live Mic &amp; Vault Sync
            </p>

            <div style={{ marginTop: 26 }}>
              <button
                type="button"
                className="btn-google"
                disabled={authBusy}
                onClick={onGoogleSignIn}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.37 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.37 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
                <span>Sign in with Google</span>
              </button>
            </div>

            <div className="auth-divider">or</div>

            <form onSubmit={onEmailAuth}>
              <div className="vault-fields" style={{ marginTop: 0 }}>
                {authMode === 'signup' && (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                      <div className="vault-field">
                        <label htmlFor="auth-first-name">First Name</label>
                        <input
                          id="auth-first-name"
                          type="text"
                          value={firstName}
                          onChange={(e) => onChangeFirstName(e.target.value)}
                          placeholder="First name"
                          autoComplete="given-name"
                          required
                        />
                      </div>
                      <div className="vault-field">
                        <label htmlFor="auth-last-name">Last Name</label>
                        <input
                          id="auth-last-name"
                          type="text"
                          value={lastName}
                          onChange={(e) => onChangeLastName(e.target.value)}
                          placeholder="Last name"
                          autoComplete="family-name"
                          required
                        />
                      </div>
                    </div>
                    <div className="vault-field">
                      <label htmlFor="auth-mobile">Mobile Number</label>
                      <input
                        id="auth-mobile"
                        type="tel"
                        value={mobileNumber}
                        onChange={(e) => onChangeMobileNumber(e.target.value)}
                        placeholder="+91 98765 43210"
                        autoComplete="tel"
                        required
                      />
                    </div>
                  </>
                )}

                <div className="vault-field">
                  <label htmlFor="auth-email">Email</label>
                  <input
                    id="auth-email"
                    type="email"
                    value={authEmail}
                    onChange={(e) => onChangeEmail(e.target.value)}
                    placeholder="you@gmail.com"
                    autoComplete="email"
                    required
                  />
                </div>
                <div className="vault-field">
                  <label htmlFor="auth-password">Password</label>
                  <input
                    id="auth-password"
                    type="password"
                    value={authPassword}
                    onChange={(e) => onChangePassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'}
                    required
                  />
                </div>

                {authMode === 'signup' && (
                  <div className="vault-field">
                    <label htmlFor="auth-confirm-password">Re-enter Password</label>
                    <input
                      id="auth-confirm-password"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => onChangeConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      autoComplete="new-password"
                      required
                    />
                  </div>
                )}
              </div>

              {authError && (
                <div className="auth-error" role="alert">
                  {authError}
                </div>
              )}

              <div style={{ marginTop: 22 }}>
                <button
                  type="submit"
                  className="btn-ivory"
                  style={{ width: '100%' }}
                  disabled={authBusy}
                >
                  {authMode === 'signin' ? 'Sign In' : 'Create Account'}
                </button>
              </div>
            </form>

            <div className="auth-switch-row">
              {authMode === 'signin' ? 'New to Adamant?' : 'Already have an account?'}
              <button type="button" className="auth-switch-btn" onClick={onToggleMode}>
                {authMode === 'signin' ? 'Create account' : 'Sign in'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  </main>
);
