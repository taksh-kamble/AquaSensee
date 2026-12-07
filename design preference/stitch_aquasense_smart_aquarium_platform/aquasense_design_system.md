---
name: "AquaSense Design System"
description: "Clean, calm, light-theme SaaS design system for AquaSense AI & IoT Smart Aquarium Management."
---

## Overview

AquaSense is a modern, trustworthy SaaS platform for smart aquarium monitoring, automated feeding, controlled water replacement, and AI fish disease screening. The visual language balances scientific precision with calm aquatic clarity: crisp white cards rest on a soft off-white canvas, anchored by ocean-inspired aqua blue and teal accents.

- **Target audience:** Home aquarium enthusiasts, reef keepers, and aquascapers managing connected IoT hardware.
- **Design style:** Corporate / Modern SaaS with soft tonal separation, subtle hairline borders, and high-legibility tabular telemetry.
- **Do's and Don'ts:**
  - **Do:** Keep the interface in light mode with generous whitespace, crisp 1px borders, and clear status badges paired with icons.
  - **Do:** Use `tabular-nums` for all sensor readings, timestamps, percentages, and table figures.
  - **Don't:** Use completely black or dark interfaces, excessive gradients, backdrop-blur glassmorphism, oversized headings, or cartoonish illustrations.

## Colors

The palette pairs a high-contrast ocean primary (`#006480`) for interactive actions with the brand's signature **Aqua Blue** (`#159BC4`) and **Ocean Teal** (`#16A995`) for data visualization, active navigation highlights, and secondary accents. Semantic status colors (soft green, amber, soft red) are reserved strictly for sensor health, operation states, and safety alerts.

```yaml
colors:
  aqua-blue: "#159BC4"
  ocean-teal: "#16A995"
  aqua-soft: "#E0F4FF"
  teal-soft: "#E0F7F4"
  success: "#15803D"
  on-success: "#FFFFFF"
  success-container: "#DCFCE7"
  on-success-container: "#14532D"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#78350F"
  error: "#BA1A1A"
  on-error: "#FFFFFF"
  error-container: "#FEE2E2"
  on-error-container: "#7F1D1D"
  light:
    primary: "#006480"
    on-primary: "#FFFFFF"
    primary-container: "#E0F4FF"
    on-primary-container: "#003546"
    secondary: "#006B5D"
    on-secondary: "#FFFFFF"
    secondary-container: "#E0F7F4"
    on-secondary-container: "#003730"
    background: "#F7FAFC"
    on-background: "#181C1E"
    surface: "#F7FAFC"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F1F5F8"
    surface-container: "#E9EFF4"
    surface-container-high: "#E0E8EE"
    on-surface: "#181C1E"
    on-surface-variant: "#475569"
    outline: "#64748B"
    outline-variant: "#E2E8F0"
```

## Typography

**Inter** serves as both the headline and body typeface for clean, neutral SaaS legibility across dense telemetry tables and control panels. **JetBrains Mono** is used sparingly for device IDs, sensor identifiers, and precise timestamps. Headings stay restrained and functional—never oversized.

```yaml
typography:
  display-lg:
    fontFamily: "Inter"
    fontSize: 36px
    fontWeight: 600
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Inter"
    fontSize: 28px
    fontWeight: 600
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Inter"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 32px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.15px
  title-lg:
    fontFamily: "Inter"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 26px
    letterSpacing: 0px
  title-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-sm:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Inter"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Inter"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

Desktop screens use a persistent 260px left sidebar, a 64px top navigation bar, and a 12-column fluid main content grid inside a max-width 1440px container. On tablet and mobile viewports, the sidebar collapses into a slide-over drawer, multi-column metric and chart grids stack cleanly to 1–2 columns, and data tables scroll horizontally inside their card containers.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy is achieved through clean tonal contrast between the `#F7FAFC` page canvas and `#FFFFFF` card surfaces (`surface-container-lowest`), reinforced by subtle `1px` `outline-variant` (`#E2E8F0`) borders and restrained ambient shadows (`shadow-sm`). Modals and confirmation dialogs use a crisp elevated white surface over a semi-transparent slate scrim without heavy backdrop blur.

## Shapes

Cards and primary containers use `12px` (`rounded-md`) to `16px` (`rounded-lg`) corner radii, while buttons, inputs, and inner list rows step down to `8px` (`rounded`) so nested geometry feels intentional. Status pills and avatars use `9999px` (`rounded-full`).

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 20px
  full: 9999px
```

## Motion & Micro-interaction

Interactions are crisp, immediate, and calm. State transitions on buttons, toggles, and navigation items resolve in 150ms. Modals and drawers decelerate smoothly over 200ms. Nothing loops or bounces.

```yaml
motion:
  state-change:
    duration: 150ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tone:** Clear, calm, and reassuring—like a knowledgeable aquatic technician. Never alarmist, never playful or slangy.
- **Capitalisation:** Sentence case for greetings, descriptions, table cells, and alerts; Title Case for page titles, navigation items, and card headers.
- **Action labels:** Verb-first and explicit about outcome (`Feed Now`, `Manage Water`, `Start Water Change`, `Emergency Stop`, `Analyze Fish`, `Update Profile`).
- **Safety & disclaimers:** Water-change controls require explicit confirmation and clear emergency-stop visibility; AI disease screening always includes the preliminary-screening disclaimer.
- **Numbers & units:** Always include units (`27.4°C`, `85%`, `320 NTU`, `24h`) with `tabular-nums`.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Modal** → `@components/modal.html` — `modal-standard`, `modal-alert`, `modal-drawer`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
