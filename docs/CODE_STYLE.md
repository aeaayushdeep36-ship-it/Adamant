# Code Style & Engineering Conventions (CODE_STYLE.md) — Adamant

**Stack:** TypeScript 5 (strict mode) · React 18 + Vite (Cloudflare Pages) · Cloudflare Workers (TypeScript) · Pure CSS Custom Properties (Google Labs Design Tokens) · Vitest

---

## 1. TypeScript Rules

- **`strict: true` everywhere** (`noImplicitAny`, `strictNullChecks`, `noUnusedLocals`). Never use `any`; use `unknown` + type guards for external JSON responses (e.g., Gemini Flash-Lite responses).
- **Explicit return types** on all exported functions inside `src/lib/` and `worker/src/`.
- **Discriminated unions for state machines:** Represent risk states (`'SAFE' | 'VERIFY' | 'CHALLENGE'`) and call modes (`'idle' | 'live-mic' | 'simulator'`) as strict string literal unions rather than loose booleans.
- **No silent catches:** Every `catch (err)` must either degrade gracefully to the local fallback engine (with a typed reason code) or surface a clear inline UI error.

---

## 2. Architecture & File Organization

```text
adamant/
├── docs/                   # PRD, DESIGN_SYSTEM, DATABASE, SECURITY, CODE_STYLE, TESTING, AGENTS, ARCHITECTURE
├── frontend/               # Cloudflare Pages (React + Vite + TypeScript)
│   ├── src/
│   │   ├── lib/            # Pure, side-effect-free logic (piiScrubber, acousticAnalyzer, localPreFilter, fusionEngine, scenarios)
│   │   ├── styles/         # Google Labs design tokens & responsive layout CSS
│   │   ├── App.tsx         # Main Google Labs-inspired studio interface
│   │   └── main.tsx        # React entry point
│   ├── index.html
│   ├── package.json
│   └── vite.config.ts
├── worker/                 # Cloudflare Workers Edge Proxy (TypeScript)
│   ├── src/index.ts        # /api/analyze proxy → Gemini Flash-Lite + CORS + rate protection
│   ├── wrangler.toml       # Cloudflare Workers config (GEMINI_MODEL = gemini-3.5-flash-lite)
│   └── package.json
├── tests/                  # Vitest unit & contract tests
│   └── core.test.ts
└── README.md
```

- **Keep `src/lib/` 100% pure and DOM-free** (except `acousticAnalyzer.ts` Web Audio helpers) so every privacy, pre-filter, and fusion rule is directly unit-testable in Node/Vitest without browser mocks.

---

## 3. Naming & Formatting

- **Files:** `camelCase.ts` for logic modules (`piiScrubber.ts`, `fusionEngine.ts`), `PascalCase.tsx` for React components (`App.tsx`), `UPPER_SNAKE_CASE.md` for engineering docs.
- **Constants:** `UPPER_SNAKE_CASE` for risk thresholds (`VERIFY_THRESHOLD = 35`, `CHALLENGE_THRESHOLD = 65`, `API_GATE_INTERVAL_MS = 8500`).
- **CSS:** Semantic custom properties defined in `:root` matching `docs/DESIGN_SYSTEM.md` (`--bg-canvas`, `--ink-primary`, `--accent-primary`). Zero inline magic hex codes inside components.
- **Indentation:** 2 spaces, single quotes for TS strings, semicolons required, trailing commas in multiline objects/arrays.

---

## 4. Privacy & Logging Discipline

- **Never log raw audio or unredacted transcripts** via `console.log` in production builds or inside `worker/src/index.ts`.
- **Wrap all `localStorage` access in `try/catch`** so private browsing modes or sandboxed iframes never throw uncaught exceptions.
- **Clear timers & audio streams on unmount:** Every `setInterval`, `requestAnimationFrame`, `AudioContext`, and `MediaStreamTrack` must be cleaned up inside React `useEffect` cleanup functions and `stopCall()`.
