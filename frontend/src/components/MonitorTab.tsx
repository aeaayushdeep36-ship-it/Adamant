import React from 'react';
import type { AcousticMetrics } from '../lib/acousticAnalyzer';
import type { BayesianRiskState, CallerType, ScamTaxonomyId } from '../lib/bayesianRiskEngine';
import type { BehavioralDimensions } from '../lib/localPreFilter';
import { Oscilloscope } from './Oscilloscope';

const CALLER_TYPE_LABELS: Record<CallerType, string> = {
  SYNTHETIC_VOICE_CLONE: 'Synthetic Clone',
  HUMAN_SCAMMER: 'Human Scammer',
  LIKELY_AUTHENTIC: 'Authentic',
};

function highlightDynamicPhrases(text: string, phrases: string[]): React.ReactNode {
  if (!text) return null;
  const cleanPhrases = Array.from(
    new Set(phrases.map((p) => p.trim()).filter((p) => p.length >= 2)),
  ).sort((a, b) => b.length - a.length);

  if (cleanPhrases.length === 0) return text;

  const escaped = cleanPhrases.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(pattern);

  return parts.map((part, i) => {
    const isMatch = cleanPhrases.some((p) => p.toLowerCase() === part.toLowerCase());
    return isMatch ? (
      <span key={i} className="cue-underline">
        {part}
      </span>
    ) : (
      <React.Fragment key={i}>{part}</React.Fragment>
    );
  });
}

interface MonitorTabProps {
  oscTimeDomainRef: React.MutableRefObject<Float32Array | null>;
  oscFreqDomainRef: React.MutableRefObject<Uint8Array | null>;
  oscRmsRef: React.MutableRefObject<number>;
  bayesian: BayesianRiskState;
  isMonitoring: boolean;
  isAudioPreparing: boolean;
  finalVerdict: 'SAFE' | 'SCAM' | null;
  acousticScore: number;
  acousticDetails: AcousticMetrics | null;
  callerType: CallerType;
  scamCategory: ScamTaxonomyId;
  analysisSource: 'gemini-flash-lite' | 'local-fallback';
  apiCallCount: number;
  rawTranscript: string;
  flaggedPhrases: string[];
  detectedLanguage: string;
  bufferSec: number;
  dimensions: BehavioralDimensions;
  challengePrompt: {
    question: string;
    primaryLabel: string;
    toastMsg: string;
    primaryHref: string | null;
  };
  safeWordAnswerHint: string;
  onEndChallengeCall: (toastMsg: string) => void;
  onAcknowledgeCaller: () => void;
  onShowToast: (msg: string) => void;
}

export const MonitorTab: React.FC<MonitorTabProps> = ({
  oscTimeDomainRef,
  oscFreqDomainRef,
  oscRmsRef,
  bayesian,
  isMonitoring,
  isAudioPreparing,
  finalVerdict,
  acousticScore,
  acousticDetails,
  callerType,
  analysisSource,
  apiCallCount,
  rawTranscript,
  flaggedPhrases,
  detectedLanguage,
  bufferSec,
  dimensions,
  challengePrompt,
  safeWordAnswerHint,
  onEndChallengeCall,
  onAcknowledgeCaller,
  onShowToast,
}) => {
  const sparklinePoints = (() => {
    const hist = bayesian.history;
    if (hist.length < 2) return '0,24 220,24';
    return hist
      .map((val, idx) => {
        const x = (idx / (hist.length - 1)) * 220;
        const y = 26 - (Math.max(0, Math.min(100, val)) / 100) * 22;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  })();

  const flatness = acousticDetails ? acousticDetails.spectralFlatness.toFixed(2) : '0.00';
  const jitter = acousticDetails ? acousticDetails.pitchJitterRisk.toFixed(2) : '0.00';
  const rolloff = acousticDetails ? acousticDetails.highFreqRolloff.toFixed(2) : '0.00';

  const renderVerificationSheet = (): React.ReactNode => {
    if (bayesian.riskLevel === 'CHALLENGE') {
      return (
        <>
          <p className="safeword-question">{challengePrompt.question}</p>
          <span className="verification-verify-text">{bayesian.triggerReason}</span>
          <div className="verification-actions">
            {challengePrompt.primaryHref ? (
              <a
                className="btn-ivory"
                href={challengePrompt.primaryHref}
                onClick={() => onEndChallengeCall(challengePrompt.toastMsg)}
              >
                {challengePrompt.primaryLabel}
              </a>
            ) : (
              <button
                type="button"
                className="btn-ivory"
                onClick={() => onEndChallengeCall(challengePrompt.toastMsg)}
              >
                {challengePrompt.primaryLabel}
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={onAcknowledgeCaller}>
              I know this caller
            </button>
          </div>
        </>
      );
    }
    if (bayesian.riskLevel === 'VERIFY') {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            flexWrap: 'wrap',
            justifyContent: 'center',
          }}
        >
          <span className="verification-verify-text">{bayesian.triggerReason}</span>
          <button
            type="button"
            className="btn-ghost-sm"
            onClick={() => onShowToast(`Safe-Word hint: ${safeWordAnswerHint}`)}
          >
            Show Safe-Word
          </button>
        </div>
      );
    }
    return (
      <span className="verification-safe">
        Monitoring privately · Select a call scenario below, upload audio, or enable Live Mic
      </span>
    );
  };

  return (
    <main key="monitor" className="page-shell page-enter" role="main">
      <div className="monitor-top-row">
        <Oscilloscope
          timeDomainRef={oscTimeDomainRef}
          freqDomainRef={oscFreqDomainRef}
          rmsRef={oscRmsRef}
        />

        <div className="obs-panel risk-index-panel">
          <span
            className={`risk-numeral${bayesian.riskLevel === 'CHALLENGE' ? ' risk-challenge' : ''}`}
            aria-label={`Risk index ${bayesian.riskIndex} out of 100`}
          >
            {bayesian.riskIndex}
          </span>
          <span className="risk-label">Risk Index</span>
          {(isMonitoring || isAudioPreparing) && (
            <div className="risk-verdict risk-verdict-verifying" aria-live="polite">
              <span>Verifying</span>
              <span className="btn-spinner" aria-hidden="true" />
            </div>
          )}
          {!isMonitoring && !isAudioPreparing && finalVerdict && (
            <div
              className={`risk-verdict ${finalVerdict === 'SCAM' ? 'risk-verdict-scam' : 'risk-verdict-safe'}`}
              aria-live="polite"
            >
              {finalVerdict === 'SCAM' ? 'Scam' : 'Safe'}
            </div>
          )}
        </div>
      </div>

      <div className="obs-panel verification-sheet">{renderVerificationSheet()}</div>

      <div className="telemetry-strip" aria-live="polite">
        Voice <span className="t-num">{acousticScore}</span>
        {' · '}
        Intent <span className="t-num">{bayesian.behavioralComposite}</span>
        {' · '}
        {CALLER_TYPE_LABELS[callerType]}
        {analysisSource === 'local-fallback' && <span className="t-source"> · local</span>}
        {analysisSource === 'gemini-flash-lite' && (
          <span className="t-source"> · Flash-Lite ({apiCallCount})</span>
        )}
      </div>

      <div className="monitor-bottom-row">
        <div className="obs-panel transcript-panel">
          <div className="panel-header">
            <span className="panel-title">Live Ephemeral Transcript</span>
            <span className="panel-meta">
              {detectedLanguage.toUpperCase()} · {bufferSec.toFixed(1)}s RAM Buffer
            </span>
          </div>
          <div className="transcript-body">
            {rawTranscript ? (
              highlightDynamicPhrases(rawTranscript, flaggedPhrases)
            ) : isAudioPreparing ? (
              <span className="transcript-placeholder">
                <span className="btn-spinner" aria-hidden="true" /> Analyzing opening audio with
                Gemini 3.5 Flash-Lite...
              </span>
            ) : isMonitoring ? (
              <span className="transcript-placeholder">
                Streaming live audio to Gemini 3.5 Flash-Lite...
              </span>
            ) : (
              <span className="transcript-placeholder">
                Monitoring privately — select a scenario below, upload audio, or start Live Mic
              </span>
            )}
          </div>
        </div>

        <div className="obs-panel forensics-panel">
          <div className="panel-header">
            <span className="panel-title">Signal Forensics</span>
          </div>
          <div className="forensics-body">
            {(
              [
                { label: 'Urgency', value: dimensions.urgency },
                { label: 'Secrecy', value: dimensions.secrecy },
                { label: 'Payment', value: dimensions.paymentPressure },
                { label: 'Authority', value: dimensions.impersonation },
              ] as { label: string; value: number }[]
            ).map(({ label, value }) => (
              <div key={label} className="metric-row">
                <div className="metric-label-row">
                  <span className="metric-label">{label}</span>
                  <span className="metric-score">{value}</span>
                </div>
                <div className="metric-track">
                  <div
                    className="metric-fill"
                    style={{ width: `${value}%` }}
                    role="progressbar"
                    aria-valuenow={value}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${label} ${value} out of 100`}
                  />
                </div>
              </div>
            ))}
          </div>
          <div className="sparkline-wrap" aria-label="Bayesian cumulative risk trajectory">
            <span className="sparkline-label">Risk Ratio</span>
            <svg className="sparkline-svg" viewBox="0 0 220 28" preserveAspectRatio="none">
              <polyline
                fill="none"
                stroke="var(--accent-amber)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={sparklinePoints}
              />
            </svg>
          </div>
          <div className="dsp-footer">
            Flatness {flatness} · Jitter {jitter} · Rolloff {rolloff}
          </div>
        </div>
      </div>
    </main>
  );
};
