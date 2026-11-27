import React from 'react';
import { renderRedactedText } from '../lib/redactedText';

export type PrivacyStreamMode = 'ephemeral-audio' | 'strict-text-only';

interface PrivacyTabProps {
  rawTranscript: string;
  redactedText: string;
  redactionCount: number;
  privacyMode: PrivacyStreamMode;
  simulateRateLimit: boolean;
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
  onExportReport,
  onChangePrivacyMode,
  onChangeSimulateRateLimit,
}) => (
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
          <span className="btn-ghost-sm" style={{ cursor: 'default' }}>Gemini Flash-Lite</span>
        </div>
        <div className="payload-body">
          {'{'}
          {'\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;streamMode&quot;</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;{privacyMode}&quot;</span>
          {',\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;audioBytesStored&quot;</span>
          {': 0,\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;model&quot;</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;gemini-3.5-flash-lite&quot;</span>
          {',\n  '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;transcript&quot;</span>
          {': '}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;</span>
          {renderRedactedText(redactedText, 'tag')}
          <span style={{ color: 'var(--ink-secondary)' }}>&quot;</span>
          {'\n}'}
        </div>
        <div className="privacy-footer">Edge payload</div>
      </div>
    </div>

    <div className="privacy-status-row">
      <span className="privacy-status-text">
        {redactionCount} PII Items Scrubbed · 0 Bytes Stored · Edge Cache Ready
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
