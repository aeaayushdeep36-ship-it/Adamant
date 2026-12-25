# Adamant — Obsidian Studio Dark Design System

> **Version:** 2.0.0 · Last updated: 2026-11-27  
> **Stack:** React 18 · TypeScript · Vite · Vanilla CSS Custom Properties  
> **Fonts:** Plus Jakarta Sans (UI/display) · JetBrains Mono (tabular numerals, DSP, code)

---

## 1. Design Philosophy

Adamant uses the **Obsidian Studio Dark** design language — a museum-grade, minimalist luxury dark console inspired by [Linear](https://linear.app), [Vercel](https://vercel.com), [Teenage Engineering](https://teenage.engineering), and [Pindrop Pulse](https://www.pindrop.com). Every element earns its space. No decorative chrome, no marketing hero sections. The UI opens directly into the live monitoring console.

**Core principles:**
- **Restraint over decoration** — a single warm amber-crimson accent palette; no neon, no gradients for decoration
- **Typography as interface** — oversized tabular numerals for risk scores, large calm text for transcripts
- **Structural integrity** — layout panels are architecturally stable regardless of content state
- **Privacy-first visual language** — PII regions are blurred or redacted in-situ; nothing sensitive appears in the UI chrome

---

## 2. Color Tokens

All tokens are defined as CSS custom properties on `:root` in `frontend/src/styles/adamant.css`.

### Surface Hierarchy

| Token | Hex | Usage |
|-------|-----|-------|
| `--bg-obsidian` | `#09090B` | Page canvas (body background). **Never pure `#000000`.** |
| `--bg-panel` | `#111114` | Elevated matte charcoal panel surfaces |
| `--bg-panel-hover` | `#16161A` | Subtle interactive hover on panels |
| `--bg-input` | `#0D0D10` | Recessed vault/form input fields |

### Border / Specular

| Token | Value | Usage |
|-------|-------|-------|
| `--border-specular` | `rgba(255, 255, 255, 0.08)` | 1px panel hairline borders, pill outlines |
| `--border-specular-top` | `rgba(255, 255, 255, 0.14)` | Subtle top-edge light catch on elevated panels |

### Ink Hierarchy

| Token | Hex | Usage |
|-------|-----|-------|
| `--ink-primary` | `#FAFAFA` | Crisp silver-white — headings, numerals, primary text |
| `--ink-secondary` | `#A1A1AA` | Labels, inactive nav items, secondary metadata |
| `--ink-muted` | `#71717A` | Micro-metadata, footers, captions, telemetry |

### Accent Palette

| Token | Hex | Usage |
|-------|-----|-------|
| `--accent-amber` | `#D98A6C` | Restrained warm amber-copper for Warning / scam highlights and progress bars |
| `--accent-crimson` | `#C85A4B` | Restrained warm crimson for corroborated high-risk (CHALLENGE) state |
| `--accent-ivory` | `#FAFAFA` | Primary solid pill button fill (uses `#09090B` text on ivory) |

> [!CAUTION]
> **Banned accent colors:** purple, cyan, neon-green, `#1D4ED8` (Tailwind blue), `#3B82F6` (Tailwind sky-blue). Any "cyber-hacker" glow, neon gradient, or box-shadow with saturated color is strictly forbidden.

---

## 3. Radius Scale

| Token | Value | Usage |
|-------|-------|-------|
| `--radius-panel` | `16px` | Elevated surface panels (oscilloscope, transcript, forensics, vault card) |
| `--radius-input` | `10px` | Input fields in Vault tab |
| `--radius-pill` | `9999px` | All pill buttons and nav tab container |

---

## 4. Typography

### Typefaces

| Role | Family | Loaded from |
|------|--------|-------------|
| **UI / Display** | `'Plus Jakarta Sans', system-ui, sans-serif` | Google Fonts CDN |
| **Tabular / Monospace** | `'JetBrains Mono', monospace` | Google Fonts CDN |

> [!IMPORTANT]
> `Inter` is **banned**. `Outfit` is **banned**. Only Plus Jakarta Sans and JetBrains Mono are permitted.

### Type Scale (key roles)

| Role | Size | Weight | Family | Color |
|------|------|--------|--------|-------|
| Risk Index numeral | `clamp(72px, 7.5vw, 108px)` | 500 | JetBrains Mono | `--ink-primary` |
| Safe-word question | `24px–28px` | 500 | Plus Jakarta Sans | `--ink-primary` |
| Transcript body | `22px` | 400 | Plus Jakarta Sans | `#E4E4E7` |
| Panel title | `16px` | 600 | Plus Jakarta Sans | `--ink-primary` |
| Nav wordmark | `14px` | 600 | Plus Jakarta Sans | `--ink-primary`, `letter-spacing: 0.22em` |
| Telemetry strip | `13.5px` | 400 | Plus Jakarta Sans | `--ink-muted` |
| DSP footer | `12px` | 400 | JetBrains Mono | `--ink-muted` |
| Status pill | `12.5px` | 400 | Plus Jakarta Sans | `--ink-secondary` |

---

## 5. Layout Grid

### Container

- **Max width:** `1180px`, centered
- **Horizontal padding:** `clamp(20px, 4vw, 40px)`
- **Responsive breakpoint:** `860px` — all grids collapse to single column

### Asymmetric Grid Splits

| View | Template | Gap |
|------|----------|-----|
| Monitor — Top Row | `minmax(0, 2.35fr) minmax(0, 1fr)` | `20px` |
| Monitor — Bottom Row | `minmax(0, 1.85fr) minmax(0, 1fr)` | `20px` |
| Privacy Tab | `1fr 1fr` | `20px` |

### Panel Heights

| Panel | Height |
|-------|--------|
| Oscilloscope (left top) | `300px` |
| Risk Index (right top) | `300px` |
| Verification Sheet | Auto (min-height stable) |

---

## 6. Component Patterns

### Top Navigation Bar

```
height: 60px
border-bottom: 1px solid var(--border-specular)
background: var(--bg-obsidian)
position: sticky, top: 0, z-index: 10
```

- **Brand:** Geometric shield SVG (`20×20`, `--ink-secondary` stroke) + uppercase wordmark `ADAMANT`
- **Nav tabs:** Dark glass pill container (`background: #141418`, `border-radius: 9999px`, `padding: 4px`). Active tab: `background: #27272A`, `color: #FAFAFA`
- **Status pill:** Clickable `0 B Audio Uploaded` pill on the right — clicking switches to Privacy tab

### Elevated Panels

All panels share:
```css
background: var(--bg-panel);
border: 1px solid var(--border-specular);
border-top-color: var(--border-specular-top);
border-radius: var(--radius-panel);  /* 16px */
```

The top-edge `border-specular-top` creates a subtle specular light catch — this is the only decorative border differentiation permitted.

### Oscilloscope Canvas

- Full-bleed `<canvas>` inside the 300px panel, `border-radius` inherited, `overflow: hidden`
- **60fps RAF animation** — continuous, never stopped
- DPI-correct sizing via `ResizeObserver` (multiply logical px by `window.devicePixelRatio`)
- **3 layered sine-spline ribbons** — NOT vertical bar charts:
  1. Primary: `rgba(250, 250, 250, 0.88)`, `lineWidth: 1.5`
  2. Secondary harmonic (amber): `rgba(217, 138, 108, 0.55)`, `lineWidth: 1.2`
  3. Tertiary harmonic (crimson): `rgba(200, 90, 75, 0.35)`, `lineWidth: 1.0`
- Faint `1px` center horizon line: `rgba(255, 255, 255, 0.08)`
- Wave intensity scales smoothly with real microphone RMS in Live Mic mode; driven by synthetic noise in Simulator mode

### Scam Phrase Highlighting (`.cue-underline`)

Matched manipulation phrases receive a warm amber-crimson gradient underline:
```css
background-image: linear-gradient(90deg,
  rgba(200,90,75,0.85),
  rgba(217,138,108,0.95),
  rgba(200,90,75,0.85));
background-size: 100% 2px;
background-position: 0 100%;
background-repeat: no-repeat;
padding-bottom: 3px;
text-shadow: 0 4px 14px rgba(217,138,108,0.35);
```

**Trigger phrases:** `do not tell`, `don't tell`, `right now`, `immediately`, `within 10 minutes`, `stay on the line`, `digital arrest`, `AnyDesk`, `OTP`, `gift cards`, `UPI`, `RTGS`, currency amounts, and similar.

### Signal Forensics Bars

4px-tall horizontal progress tracks:
```css
background: rgba(255, 255, 255, 0.08);  /* track */
/* fill: */
background: linear-gradient(90deg, #9F4A3E, #D98A6C);
```

### Floating Command Dock

```css
position: fixed;
bottom: 20px;
left: 50%;
transform: translateX(-50%);
background: rgba(17, 17, 20, 0.86);
backdrop-filter: blur(16px);
border: 1px solid rgba(255, 255, 255, 0.12);
border-radius: 9999px;
padding: 6px 10px;
```

Requires `padding-bottom: 110px` on the page content to prevent overlap.

### Buttons

| Class | Appearance |
|-------|------------|
| `.btn-ivory` | `background: #FAFAFA`, `color: #09090B`, `font-weight: 600`, `border-radius: 9999px` |
| `.btn-ghost` | `border: 1px solid rgba(255,255,255,0.16)`, `color: #D4D4D8`, transparent background |
| `.btn-ghost-sm` | Same as ghost but `font-size: 12px`, `padding: 4px 10px` |

### Toggle Switch (Privacy Tab)

Custom CSS toggle: `<input type="checkbox">` visually hidden, overlaid by `.toggle-track` pill animated with CSS `transition`.

### Guardian Link Patterns

The Guardian view is designed for the **relative**, not the senior: it is calmer, denser and more
informational, and it never reuses the senior-facing challenge overlay.

| Class | Purpose |
|-------|---------|
| `.guardian-code-display` | The pairing-code block: a label, the monospace code, and the expiry note |
| `.guardian-code-value` | The code itself, rendered in JetBrains Mono at display size so it can be read aloud |
| `.guardian-linked-list` / `.guardian-linked-row` | The list of caregivers linked to this account |
| `.guardian-linked-actions` | The per-guardian action row (`Share call audio` / `Revoke`) |
| `.guardian-audio-panel` | The "Listen in" panel on the caregiver's side |
| `.guardian-status-*` | Live risk index and level badges on the Guardian dashboard |
| `.guardian-incidents-panel` | The shared redacted incident timeline |
| `.guardian-alert-*` | The ntfy topic configuration block |

The caregiver's `<audio>` element uses `.guardian-audio-element { display: none }` — it is a media sink,
never a visible control, because the Guardian page is a status dashboard, not a player.

---

## 7. Risk Level States

The UI has three visual states driven by `fusion.riskLevel`:

| `riskLevel` | Verification Sheet Content | Panel Character |
|-------------|---------------------------|-----------------|
| `'SAFE'` | Calm single-line monitoring status | No accent color |
| `'VERIFY'` | Caution prompt with `Show Safe-Word` ghost pill | Subtle amber tint |
| `'CHALLENGE'` | Safe-Word question (from vault) + `End & Call [Name]` ivory pill + `I know this caller` ghost pill | Crimson accent |

> [!IMPORTANT]
> **Fusion invariant (non-negotiable):** A `CHALLENGE` state is NEVER triggered by acoustic score alone. It requires corroboration from behavioral dimensions (`urgency + secrecy + paymentPressure + authority`). This is enforced in `frontend/src/lib/bayesianRiskEngine.ts`: the acoustic channel only shifts log-odds once behavioural evidence clears `E ≥ 0.25`, and an acoustic-only state is hard-capped at risk index **54** — below the `CHALLENGE` threshold of **65**. (`fusionEngine.ts` contains only the 13-line acoustic smoothing helper and is not the decision point.)

---

## 8. Privacy & PII Visual Language

### Local Browser RAM panel

Raw transcript text is displayed with PII regions rendered as blurred/muted `.pii-blur` spans. The visual effect communicates that sensitive data was detected and isolated — but never sent.

### Redacted Edge Payload panel

Shows the JSON structure that would be sent to the Cloudflare Worker, with `[REDACT_TAG]` tokens highlighted in amber (`--accent-amber`). `audioBytesUploaded` is always `0` — no audio is ever uploaded.

---

## 9. Anti-Patterns (Strictly Banned)

| Pattern | Reason |
|---------|--------|
| Pure `#000000` background | Use `#09090B` (matte obsidian) |
| Purple, cyan, neon-green accents | Off-brand; use amber/crimson only |
| Tailwind blue `#1D4ED8` / `#3B82F6` | Off-brand |
| `Inter` or `Outfit` fonts | Use Plus Jakarta Sans + JetBrains Mono only |
| Emojis anywhere in UI | Use thin `1.5px` monochrome inline SVGs |
| `alert()`, `confirm()`, `prompt()` | Use `showToast()` inline status toasts |
| Marketing hero section / intro paragraph | Open straight into the live console |
| JSON dumps or debug checkboxes on Monitor screen | Monitor screen is clean; debug info in Privacy tab only |
| Giant pastel alert boxes (red/green/yellow) | Use restrained amber/crimson accent text only |
| Chunky vertical bar charts for audio | Use continuous sine/spline wave ribbons |
| Box-shadows with color (glow effects) | Forbidden |

---

## 10. Responsive Behavior

At `≤ 860px`:
- All multi-column grids collapse to `grid-template-columns: 1fr`
- Command Dock buttons wrap (horizontal scroll, `overflow-x: auto`)
- Oscilloscope panel height: `220px`
- Risk Index numeral: `clamp(56px, 14vw, 80px)`
- Transcript font: `18px`
- Vault card: full-width with `16px` padding

`prefers-reduced-motion` media query disables all CSS transitions and animations when the user has set their OS preference.

---

## 11. File Map

| File | Role |
|------|------|
| `frontend/index.html` | Dark canvas background, font preconnects, no flash of light background |
| `frontend/src/styles/adamant.css` | Complete Obsidian Studio Dark design system (tokens, layout, components, Guardian Link patterns) |
| `frontend/src/App.tsx` | 5-view layout shell (Monitor / Scenarios / Privacy / Profile / Guardian), oscilloscope RAF, `highlightManipulationPhrases()`, floating Command Dock |
| `frontend/src/components/GuardianPage.tsx` | The caregiver-facing dashboard: live status, shared incidents, "Listen in", ntfy alert setup |
| `docs/DESIGN_SYSTEM.md` | This document |

> [!NOTE]
> The following files are **read-only** — never modify them as part of UI changes:
> `piiScrubber.ts`, `acousticAnalyzer.ts`, `liveTranscriber.ts`,
> `bayesianRiskEngine.ts`, `localPreFilter.ts`, `fusionEngine.ts`, `scenarios.ts`,
> `worker/src/index.ts`, `tests/core.test.ts`
>
> *(There is no `onnxSpoofEngine.ts` — the acoustic channel is a hand-written DSP stack with no ML
> dependency. Any future ML model must be added behind the same `AcousticMetrics` interface.)*
