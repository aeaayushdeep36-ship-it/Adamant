import React from 'react';
import { renderRedactedText } from '../lib/redactedText';

export type PrivacyStreamMode = 'ephemeral-audio' | 'strict-text-only';

interface PrivacyTabProps {
  rawTranscript: string;
  redactedText: string;
  redactionCount: number;
  privacyMode: PrivacyStreamMode;
  simulateRateLimit: boolean;
  acousticScore: number;
  onExportReport: () => void;
  onChangePrivacyMode: (next: PrivacyStreamMode) => void;
  onChangeSimulateRateLimit: (next: boolean) => void;
}

export const PrivacyTab: React.FC<PrivacyTabProps> = ({
  rawTranscript,
  redactedText,
  redactionCount,
  privacyMode,
  simulateRateLimit,
  acousticScore,
  onExportReport,
  onChangePrivacyMode,
  onChangeSimulateRateLimit,
}) => {
  return (
    <main key="privacy" className="page-shell page-enter" role="main">
    <div className="privacy-grid">
      <div className="obs-panel privacy-panel">
        <div className="panel-header">
          <span className="panel-title">Local Browser RAM</span>
          <span className="btn-ghost-sm" style={{ cursor: 'default' }}>Never Stored</span>
        </div>
        <div className="privacy-body">
          {!rawTranscript ? (
            <span style={{ color: 'var(--ink-muted)', fontSize: 14 }}>
              Start a scenario, upload an audio file, or enable Live Mic to inspect live PII scrubbing.
            </span>
          ) : (
            renderRedactedText(redactedText, 'blur')
          )}
        </div>
        <div className="privacy-footer">Captured locally on device</div>
      </div>

      <div className="obs-panel privacy-panel">
        <div className="panel-header">
          <span className="panel-title">Redacted Edge Payload</span>
          <span className="btn-ghost-sm" style={{ cursor: 'default' }}>
            {privacyMode === 'strict-text-only' ? 'Text Only · No Audio' : 'Audio + Text'}
          </span>
        </div>
        <div className="payload-body">
          {'{'}
          {'\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>"endpoint"</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>
            "
            {privacyMode === 'strict-text-only' ? '/api/analyze' : '/api/analyze-audio'}
            "
          </span>
          {',\n  '}
          {privacyMode === 'ephemeral-audio' && (
            <>
              <span style={{ color: 'var(--ink-secondary)' }}>"audioBase64"</span>
              {': '}
              <span style={{ color: 'var(--ink-secondary)' }}>
                "2.8 s · 16 kHz mono WAV · base64 · never stored"
              </span>
              {',\n  '}
            </>
          )}
          <span style={{ color: 'var(--ink-secondary)' }}>"acousticScore"</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>{acousticScore}</span>
          {',\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>"model"</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>"gemini-3.5-flash-lite"</span>
          {',\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>"redactedTranscript"</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>"</span>
          {renderRedactedText(redactedText, 'tag')}
          <span style={{ color: 'var(--ink-secondary)' }}>"</span>
          {',\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>"audioBytesStored"</span>
          {': 0'}
          {'\n}'}
        </div>
        <div className="privacy-footer">
          {privacyMode === 'strict-text-only'
            ? 'Text-only payload · zero bytes of audio leave the device'
            : 'Ephemeral audio payload · streamed for analysis, never persisted'}
        </div>
      </div>
    </div>

    <div className="privacy-status-row">
      <span className="privacy-status-text">
        {redactionCount} PII Items Scrubbed · 0 Bytes Stored ·{' '}
        {privacyMode === 'strict-text-only'
          ? '0 B Audio Uploaded'
          : 'Audio streamed, never persisted'}{' '}
        · Edge Cache Ready
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
        <button type="button" className="btn-ghost-sm" onClick={onExportReport}>
          Export Report
        </button>
        <label className="toggle-wrap" htmlFor="strict-privacy-toggle">
          <span className="toggle-label">Strict 0 B Audio</span>
          <span className="toggle-switch">
            <input
              id="strict-privacy-toggle"
              type="checkbox"
              checked={privacyMode === 'strict-text-only'}
              onChange={(e) =>
                onChangePrivacyMode(e.target.checked ? 'strict-text-only' : 'ephemeral-audio')
              }
            />
            <span className="toggle-track" />
          </span>
        </label>
        <label className="toggle-wrap" htmlFor="rate-limit-toggle">
          <span className="toggle-label">Simulate 429 Fallback</span>
          <span className="toggle-switch">
            <input
              id="rate-limit-toggle"
              type="checkbox"
              checked={simulateRateLimit}
              onChange={(e) => onChangeSimulateRateLimit(e.target.checked)}
            />
            <span className="toggle-track" />
          </span>
        </label>
      </div>
    </div>
  </main>
  );
};
