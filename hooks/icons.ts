// Line icons on a 16x16 grid for the desktop, drawn as images. An image can't take the
// theme's text color, so they are one mid gray that reads on light and dark alike, and only
// what needs attention has a color. The terminal draws the glyph beside each icon instead.
import { AMBER, BLUE, GRAY } from './charts'

const line = (body: string, color: string = GRAY): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="${color}" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`

const REFRESH = '<path d="M13.3 8.3a5.3 5.3 0 1 1-1.5-4l1.7 1.7M13.5 2.9V6h-3.1"/>'
const BRANCH =
  '<circle cx="4.6" cy="3.6" r="1.7"/><circle cx="4.6" cy="12.4" r="1.7"/><circle cx="11.6" cy="5" r="1.7"/><path d="M4.6 5.3v5.4M11.6 6.7c0 2.6-2 2.9-4 3-1.6.1-2.7.3-3 1.2"/>'
const FILTER = '<path d="M2.5 4.2h11M4.7 8h6.6M6.9 11.8h2.2"/>'
const SLIDERS =
  '<path d="M2.4 5h5.1M11.5 5h2.1M2.4 11h2.1M8.5 11h5.1"/><circle cx="9.5" cy="5" r="1.8"/><circle cx="6.5" cy="11" r="1.8"/>'

export const ICONS = {
  folder: { glyph: '▪', source: line('<path d="M2 5V4.4A1.4 1.4 0 0 1 3.4 3h2.3c.4 0 .8.2 1 .5l.7 1h5.2A1.4 1.4 0 0 1 14 5.9v5.7a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.6Z"/>') },
  repo: { glyph: '◆', source: line('<path d="M3.3 12.3V3.6A1.6 1.6 0 0 1 4.9 2h7.8v12H4.9a1.65 1.65 0 0 1 0-3.3h7.8"/>') },
  worktree: { glyph: '◇', source: line('<circle cx="8" cy="12.6" r="1.6"/><circle cx="4" cy="3.5" r="1.6"/><circle cx="12" cy="3.5" r="1.6"/><path d="M4 5.1c0 2.3 1.3 2.7 4 2.7s4-.4 4-2.7M8 7.8V11"/>') },
  submodule: { glyph: '◈', source: line('<rect x="2.3" y="2.3" width="11.4" height="11.4" rx="2.2"/><rect x="5.7" y="5.7" width="4.6" height="4.6" rx="1"/>') },
  branch: { glyph: '⎇', source: line(BRANCH) },
  warning: { glyph: '⚠', source: line('<path d="M8 2.6 14.2 13.2H1.8ZM8 6.6v3M8 11.4v.05"/>', AMBER) },
  refresh: { glyph: '⟳', source: line(REFRESH) },
  // turns while a refresh someone asked for is running
  refreshing: {
    glyph: '⟳',
    source: line(`<g>${REFRESH}<animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="0.9s" repeatCount="indefinite"/></g>`, BLUE),
  },
  filter: { glyph: '≡', source: line(FILTER) },
  filterOn: { glyph: '≡', source: line(FILTER, BLUE) },
  settings: { glyph: '⋯', source: line(SLIDERS) },
  settingsOn: { glyph: '✕', source: line(SLIDERS, BLUE) },
  copy: { glyph: '⧉', source: line('<rect x="5.6" y="5.6" width="8" height="8" rx="1.6"/><path d="M10.4 3.4a1.3 1.3 0 0 0-1.2-1H3.7a1.3 1.3 0 0 0-1.3 1.3v5.5c0 .6.4 1.1 1 1.2"/>') },
  target: { glyph: '⤴', source: line('<circle cx="8" cy="8" r="3.4"/><path d="M8 1.9v2.7M8 11.4v2.7M1.9 8h2.7M11.4 8h2.7"/>') },
  open: { glyph: '▾', source: line('<path d="M4.5 6.3 8 9.8l3.5-3.5"/>') },
  closed: { glyph: '▸', source: line('<path d="M6.3 4.5 9.8 8l-3.5 3.5"/>') },
} as const satisfies Record<string, { glyph: string; source: string }>

export type IconName = keyof typeof ICONS

const toggle = (track: string, x: number): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18" viewBox="0 0 32 18"><rect width="32" height="18" rx="9" ${track}/><circle cx="${x}" cy="9" r="6.6" fill="#fff"/></svg>`

/** An on/off switch, 32 by 18. */
export const SWITCH = { on: toggle(`fill="${BLUE}"`, 23), off: toggle(`fill="${GRAY}" fill-opacity=".45"`, 9) }
