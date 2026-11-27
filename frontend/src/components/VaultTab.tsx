import React from 'react';

export interface FamilyVault {
  protectedUserName: string;
  trustedContactName: string;
  trustedContactPhone: string;
  safeWordQuestion: string;
  safeWordAnswerHint: string;
}

interface VaultTabProps {
  vaultDraft: FamilyVault;
  vaultSaving: boolean;
  onChangeDraft: (updater: (prev: FamilyVault) => FamilyVault) => void;
  onSave: () => void;
  onWipe: () => void;
}

export const VaultTab: React.FC<VaultTabProps> = ({
  vaultDraft,
  vaultSaving,
  onChangeDraft,
  onSave,
  onWipe,
}) => (
  <main key="vault" className="page-shell page-enter" role="main">
    <div className="vault-centering">
      <div className="vault-card">
        <h1 className="vault-heading">Family Safe-Word Vault</h1>
        <p className="vault-sub">Stored locally on this device only (demo defaults pre-filled)</p>

        <div className="vault-fields">
          <div className="vault-field">
            <label htmlFor="vault-contact">Trusted Contact</label>
            <input
              id="vault-contact"
              type="text"
              value={vaultDraft.trustedContactName}
              onChange={(e) =>
                onChangeDraft((v) => ({ ...v, trustedContactName: e.target.value }))
              }
              placeholder="e.g. Aarav (Son)"
              autoComplete="off"
            />
          </div>
          <div className="vault-field">
            <label htmlFor="vault-phone">Verified Number</label>
            <input
              id="vault-phone"
              type="tel"
              value={vaultDraft.trustedContactPhone}
              onChange={(e) =>
                onChangeDraft((v) => ({ ...v, trustedContactPhone: e.target.value }))
              }
              placeholder="+91 00000 00000"
              autoComplete="tel"
            />
          </div>
          <div className="vault-field">
            <label htmlFor="vault-question">Safe-Word Question</label>
            <input
              id="vault-question"
              type="text"
              value={vaultDraft.safeWordQuestion}
              onChange={(e) =>
                onChangeDraft((v) => ({ ...v, safeWordQuestion: e.target.value }))
              }
              placeholder="What was our first dog's name?"
              autoComplete="off"
            />
          </div>
          <div className="vault-field">
            <label htmlFor="vault-hint">Private Hint</label>
            <input
              id="vault-hint"
              type="text"
              value={vaultDraft.safeWordAnswerHint}
              onChange={(e) =>
                onChangeDraft((v) => ({ ...v, safeWordAnswerHint: e.target.value }))
              }
              placeholder="Biscuit"
              autoComplete="off"
            />
          </div>
        </div>

        <div className="vault-actions">
          <button type="button" className="btn-ivory" disabled={vaultSaving} onClick={onSave}>
            {vaultSaving ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span className="obs-spinner" />
                <span>Syncing...</span>
              </span>
            ) : (
              'Save Locally'
            )}
          </button>
          <button type="button" className="btn-ghost" onClick={onWipe}>
            Wipe Local Data
          </button>
        </div>
      </div>
    </div>
  </main>
);
