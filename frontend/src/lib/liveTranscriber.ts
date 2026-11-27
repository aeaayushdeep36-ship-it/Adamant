/**
 * Browser-Native Live Speech-to-Text Transcriber (Web Speech API).
 * Keeps raw voice capture local to the browser with continuous interim updates
 * and clean teardown when a call ends.
 */

export interface TranscriberCallbacks {
  onTranscript: (fullTranscript: string, isFinal: boolean) => void;
  onStatus: (status: 'listening' | 'unsupported' | 'stopped' | 'error', detail?: string) => void;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export class LiveTranscriber {
  private recognition: SpeechRecognitionLike | null = null;
  private active = false;
  private committedText = '';

  static isSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  start(callbacks: TranscriberCallbacks, lang = 'en-IN'): boolean {
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;

    if (!Ctor) {
      callbacks.onStatus(
        'unsupported',
        'Web Speech API is unavailable in this browser. Use Chrome/Edge or the Call Simulator.',
      );
      return false;
    }

    this.stop();
    this.active = true;
    this.committedText = '';

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = lang;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = '';
      let sawFinal = false;

      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const segment = event.results[i][0]?.transcript ?? '';
        if (event.results[i].isFinal) {
          this.committedText = `${this.committedText} ${segment}`.trim();
          // Keep rolling window concise (~120 words max) for fast PII scrubbing
          const words = this.committedText.split(/\s+/);
          if (words.length > 120) {
            this.committedText = words.slice(-120).join(' ');
          }
          sawFinal = true;
        } else {
          interim += ` ${segment}`;
        }
      }

      const combined = `${this.committedText} ${interim}`.trim();
      if (combined) {
        callbacks.onTranscript(combined, sawFinal);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'no-speech') return;
      callbacks.onStatus('error', `Speech recognition error: ${ev.error}`);
    };

    rec.onend = () => {
      // Auto-restart continuous session if the user has not ended the call
      if (this.active && this.recognition) {
        try {
          this.recognition.start();
        } catch {
          // Ignore duplicate start race
        }
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      callbacks.onStatus('listening');
      return true;
    } catch {
      callbacks.onStatus('error', 'Could not start speech recognition.');
      return false;
    }
  }

  stop(): void {
    this.active = false;
    this.committedText = '';
    if (this.recognition) {
      this.recognition.onend = null;
      try {
        this.recognition.stop();
      } catch {
        // Ignore already-stopped errors
      }
      this.recognition = null;
    }
  }
}
