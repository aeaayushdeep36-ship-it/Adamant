import React, { useCallback, useEffect, useRef } from 'react';

interface OscilloscopeProps {
  timeDomainRef: React.MutableRefObject<Float32Array | null>;
  freqDomainRef: React.MutableRefObject<Uint8Array | null>;
  rmsRef: React.MutableRefObject<number>;
}

export const Oscilloscope: React.FC<OscilloscopeProps> = ({
  timeDomainRef,
  freqDomainRef,
  rmsRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const phaseRef = useRef(0);

  const drawOscilloscope = useCallback((): void => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const dpr = window.devicePixelRatio || 1;
        const width = canvas.width / dpr;
        const height = canvas.height / dpr;
        if (width > 0 && height > 0) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const cx = height / 2;

          ctx.clearRect(0, 0, width, height);

          // Faint center horizon
          ctx.beginPath();
          ctx.moveTo(0, cx);
          ctx.lineTo(width, cx);
          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          ctx.lineWidth = 1;
          ctx.stroke();

          const livePcm = timeDomainRef.current;
          const liveFreq = freqDomainRef.current;
          const rms = rmsRef.current;
          const pts = 420;
          const step = width / pts;
          const phase = phaseRef.current;

          const drawLiveRibbon = (
            pcmShift: number,
            ampScale: number,
            freqBandStart: number,
            strokeStyle: string,
            lineWidth: number,
          ): void => {
            ctx.beginPath();
            for (let i = 0; i <= pts; i++) {
              const t = i / pts;
              const x = i * step;
              const edgeWin = Math.pow(Math.sin(Math.PI * t), 1.35);

              let sample = 0;
              if (livePcm && livePcm.length > 0 && rms > 0.0005) {
                const pcmIdx = Math.min(
                  livePcm.length - 1,
                  Math.floor(((i + pcmShift) % pts) / pts * (livePcm.length - 1)),
                );
                const rawSample = livePcm[pcmIdx];
                let bandEnergy = 1.0;
                if (liveFreq && liveFreq.length > 0) {
                  const binIdx = Math.min(
                    liveFreq.length - 1,
                    Math.floor(freqBandStart + t * (liveFreq.length * 0.35)),
                  );
                  bandEnergy = 0.75 + (liveFreq[binIdx] / 255) * 0.75;
                }
                sample = Math.max(-1, Math.min(1, rawSample * 3.8 * bandEnergy));
              } else {
                sample = Math.sin(t * 16 + phase + pcmShift * 0.08) * 0.025;
              }

              const y = cx + sample * (cx * 0.82) * ampScale * edgeWin;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = strokeStyle;
            ctx.lineWidth = lineWidth;
            ctx.stroke();
          };

          drawLiveRibbon(26, 0.72, 24, 'rgba(200, 90, 75, 0.42)', 1.0);
          drawLiveRibbon(12, 0.86, 8, 'rgba(217, 138, 108, 0.65)', 1.2);
          drawLiveRibbon(0, 1.0, 0, 'rgba(250, 250, 250, 0.9)', 1.45);

          const speedFactor = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.005 : 0.025;
          phaseRef.current = phase + speedFactor;
        }
      }
    }
    rafRef.current = requestAnimationFrame(drawOscilloscope);
  }, [freqDomainRef, rmsRef, timeDomainRef]);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(drawOscilloscope);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [drawOscilloscope]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const syncSize = (width: number, height: number): void => {
      if (width <= 0 || height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    };
    const parent = canvas.parentElement ?? canvas;
    syncSize(parent.clientWidth, parent.clientHeight);
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="obs-panel scope-panel" aria-label="Live audio oscilloscope">
      <canvas
        ref={canvasRef}
        className="scope-canvas"
        width={800}
        height={300}
        aria-hidden="true"
      />
    </div>
  );
};
