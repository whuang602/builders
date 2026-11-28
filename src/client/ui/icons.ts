import type { BuildingType, GearId, ItemId } from '../../shared/types.ts';

export type HotbarToolId = 'inspect' | 'demolish' | BuildingType;

/**
 * Crisp inline directional arrow / chevron for recipe & logistics I/O flows.
 */
export function renderChevronSvg(size = 12): string {
  return `<svg class="svg-icon svg-chevron" width="${size}" height="${size}" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M2 6h7.5M6.5 3l3 3-3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * Geometric 16x16 / 20x20 inline SVG icons for all 11 Sector 01 resources & components.
 * Zero purple accents; tuned for matte obsidian telemetry surfaces.
 */
export function renderItemIcon(id: ItemId, size = 16): string {
  let body = '';

  switch (id) {
    case 'ferrium_ore':
      body = `
        <polygon points="10,2.2 16.8,6.2 15.6,14.8 9.4,17.8 3.4,13.8 4.2,6.4" fill="#b45309" stroke="#fbbf24" stroke-width="1.2" stroke-linejoin="round"/>
        <polygon points="10,2.2 16.8,6.2 10.6,10.2 4.2,6.4" fill="#f59e0b"/>
        <polyline points="4.2,6.4 10.6,10.2 9.4,17.8" stroke="#fde68a" stroke-width="1.1" stroke-linejoin="round"/>
        <line x1="10.6" y1="10.2" x2="15.6" y2="14.8" stroke="#fcd34d" stroke-width="1"/>
      `;
      break;

    case 'aether_quartz':
      body = `
        <polygon points="10,1.8 14,6.5 12.6,17.2 7.4,17.2 6,6.5" fill="#0284c7" stroke="#7dd3fc" stroke-width="1.15" stroke-linejoin="round"/>
        <polygon points="10,1.8 14,6.5 10,8.6 6,6.5" fill="#38bdf8"/>
        <polygon points="4.6,8.2 7.6,10.2 7.2,17.2 3.2,15.4" fill="#0369a1" stroke="#38bdf8" stroke-width="1" stroke-linejoin="round"/>
        <polygon points="15.4,8.8 17,14.8 12.8,17.2 13,10.8" fill="#0ea5e9" stroke="#bae6fd" stroke-width="1" stroke-linejoin="round"/>
        <line x1="10" y1="1.8" x2="10" y2="17.2" stroke="#e0f2fe" stroke-width="1"/>
      `;
      break;

    case 'vita_pod':
      body = `
        <path d="M10 2.5C14.2 5 15.8 9.6 13.8 14.5C12.7 16.8 11.4 17.8 10 17.8C8.6 17.8 7.3 16.8 6.2 14.5C4.2 9.6 5.8 5 10 2.5Z" fill="#059669" stroke="#34d399" stroke-width="1.2"/>
        <path d="M10 3.2V17" stroke="#a7f3d0" stroke-width="1.2" stroke-linecap="round"/>
        <path d="M6.8 8.4C8.4 9.2 11.6 9.2 13.2 8.4M6.6 12.2C8.4 13 11.6 13 13.4 12.2" stroke="#6ee7b7" stroke-width="1" stroke-linecap="round"/>
        <path d="M7.5 2.4L10 3.8L12.5 2.4" stroke="#6ee7b7" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;

    case 'vita_seed':
      body = `
        <path d="M10 6.5C12.8 8.8 13.6 12.2 12.2 15.2C11.5 16.6 10.8 17.4 10 17.4C9.2 17.4 8.5 16.6 7.8 15.2C6.4 12.2 7.2 8.8 10 6.5Z" fill="#65a30d" stroke="#a3e635" stroke-width="1.2"/>
        <path d="M10 6.8V2.6" stroke="#bef264" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M10 5.4C7.8 5.2 6.2 3.8 6 2.2C7.8 2.2 9.4 3.4 10 5.4Z" fill="#a3e635"/>
        <path d="M10 5.4C12.2 5.2 13.8 3.8 14 2.2C12.2 2.2 10.6 3.4 10 5.4Z" fill="#bef264"/>
      `;
      break;

    case 'ferrium_plate':
      body = `
        <polygon points="4.2,3.5 16.5,3.5 15.8,16.5 3.5,16.5" fill="#d97706" stroke="#fde047" stroke-width="1.15" stroke-linejoin="round"/>
        <polygon points="5.6,5.2 14.8,5.2 14.3,14.8 5.1,14.8" fill="#fbbf24"/>
        <line x1="6.6" y1="13.2" x2="13.4" y2="6.8" stroke="#92400e" stroke-width="1.3" stroke-linecap="round"/>
        <circle cx="6.7" cy="6.6" r="0.85" fill="#78350f"/>
        <circle cx="13.4" cy="6.6" r="0.85" fill="#78350f"/>
        <circle cx="6.4" cy="13.4" r="0.85" fill="#78350f"/>
        <circle cx="13.1" cy="13.4" r="0.85" fill="#78350f"/>
      `;
      break;

    case 'quartz_powder':
      body = `
        <polygon points="2.5,16.5 7.6,9.2 12.2,16.5" fill="#0284c7" stroke="#7dd3fc" stroke-width="1.1" stroke-linejoin="round"/>
        <polygon points="7.2,16.5 12.2,8.4 17.5,16.5" fill="#38bdf8" stroke="#bae6fd" stroke-width="1.1" stroke-linejoin="round"/>
        <polygon points="5.2,16.5 10,10.6 14.8,16.5" fill="#7dd3fc"/>
        <rect x="9.1" y="3.1" width="2" height="2" transform="rotate(45 10.1 4.1)" fill="#e0f2fe"/>
        <rect x="5.2" y="5.2" width="1.7" height="1.7" transform="rotate(45 6 6)" fill="#bae6fd"/>
        <rect x="14.2" y="4.8" width="1.7" height="1.7" transform="rotate(45 15 5.6)" fill="#bae6fd"/>
      `;
      break;

    case 'bio_fiber':
      body = `
        <rect x="4" y="2.8" width="12" height="2.2" rx="1" fill="#047857" stroke="#6ee7b7" stroke-width="1"/>
        <rect x="4" y="15" width="12" height="2.2" rx="1" fill="#047857" stroke="#6ee7b7" stroke-width="1"/>
        <rect x="5.6" y="5" width="8.8" height="10" fill="#065f46"/>
        <path d="M5.8 6.5L14.2 9.5M5.8 9.8L14.2 12.8M14.2 6.5L5.8 9.5M14.2 9.8L5.8 12.8" stroke="#34d399" stroke-width="1.25" stroke-linecap="round"/>
      `;
      break;

    case 'mech_frame':
      body = `
        <rect x="2.4" y="2.4" width="15.2" height="15.2" rx="1.4" fill="#0f172a" stroke="#cbd5e1" stroke-width="2"/>
        <line x1="4.8" y1="4.8" x2="15.2" y2="15.2" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round"/>
        <line x1="15.2" y1="4.8" x2="4.8" y2="15.2" stroke="#f59e0b" stroke-width="1.6" stroke-linecap="round"/>
        <rect x="7.4" y="7.4" width="5.2" height="5.2" rx="0.8" fill="#0f172a" stroke="#94a3b8" stroke-width="1.35"/>
        <rect x="1.6" y="1.6" width="4" height="4" rx="0.6" fill="#e2e8f0" stroke="#475569" stroke-width="0.7"/>
        <rect x="14.4" y="1.6" width="4" height="4" rx="0.6" fill="#e2e8f0" stroke="#475569" stroke-width="0.7"/>
        <rect x="1.6" y="14.4" width="4" height="4" rx="0.6" fill="#e2e8f0" stroke="#475569" stroke-width="0.7"/>
        <rect x="14.4" y="14.4" width="4" height="4" rx="0.6" fill="#e2e8f0" stroke="#475569" stroke-width="0.7"/>
      `;
      break;

    case 'power_cell':
      body = `
        <rect x="7.5" y="1.8" width="5" height="2" rx="0.6" fill="#a5f3fc"/>
        <rect x="4.8" y="3.8" width="10.4" height="13.8" rx="1.8" fill="#0e7490" stroke="#22d3ee" stroke-width="1.25"/>
        <path d="M10.8 6.4L8.2 10.6H10.6L9.2 14.8L12.4 10.1H10L10.8 6.4Z" fill="#ecfeff"/>
      `;
      break;

    case 'pulse_cartridge':
      body = `
        <path d="M7.2 7.2L10 2.2L12.8 7.2H7.2Z" fill="#fda4af" stroke="#ffe4e6" stroke-width="1" stroke-linejoin="round"/>
        <rect x="6.5" y="7.2" width="7" height="8.4" rx="0.8" fill="#e11d48" stroke="#fb7185" stroke-width="1.2"/>
        <line x1="6.5" y1="10.4" x2="13.5" y2="10.4" stroke="#fecdd3" stroke-width="1.3"/>
        <rect x="5.6" y="15.6" width="8.8" height="2" rx="0.6" fill="#fda4af"/>
      `;
      break;

    case 'stabilizer_core':
      body = `
        <polygon points="7,2.2 13,2.2 17.8,7 17.8,13 13,17.8 7,17.8 2.2,13 2.2,7" fill="#141c26" stroke="#fde047" stroke-width="1.35" stroke-linejoin="round"/>
        <line x1="10" y1="2.2" x2="10" y2="5.5" stroke="#fde047" stroke-width="1.3"/>
        <line x1="10" y1="14.5" x2="10" y2="17.8" stroke="#fde047" stroke-width="1.3"/>
        <line x1="2.2" y1="10" x2="5.5" y2="10" stroke="#fde047" stroke-width="1.3"/>
        <line x1="14.5" y1="10" x2="17.8" y2="10" stroke="#fde047" stroke-width="1.3"/>
        <polygon points="10,5.4 14.6,10 10,14.6 5.4,10" fill="#38bdf8" stroke="#fef9c3" stroke-width="1.2" stroke-linejoin="round"/>
        <circle cx="10" cy="10" r="1.5" fill="#fef9c3"/>
      `;
      break;
  }

  return `<svg class="svg-icon item-icon" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">${body}</svg>`;
}

/**
 * Architectural 22x22 inline SVG icons for all 14 Hotbar tools + 3 Special Sector Landmarks.
 * Uses currentColor strokes and subtle translucent fills so active/hover/locked states theme cleanly.
 */
export function renderToolIcon(tool: HotbarToolId, size = 22): string {
  let body = '';

  switch (tool) {
    case 'inspect':
      body = `
        <path d="M3.5 7.5V3.5h4M14.5 3.5h4v4M18.5 14.5v4h-4M7.5 18.5h-4v-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="11" cy="11" r="4" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="11" cy="11" r="1.25" fill="currentColor"/>
      `;
      break;

    case 'demolish':
      body = `
        <polygon points="7.2,2.8 14.8,2.8 19.2,7.2 19.2,14.8 14.8,19.2 7.2,19.2 2.8,14.8 2.8,7.2" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <path d="M7.6 7.6l6.8 6.8M14.4 7.6l-6.8 6.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      `;
      break;

    case 'belt':
      body = `
        <rect x="4.5" y="2.5" width="13" height="17" rx="1.8" fill="currentColor" fill-opacity="0.1" stroke="currentColor" stroke-width="1.45"/>
        <path d="M8 15.2L11 12.2L14 15.2M8 9.8L11 6.8L14 9.8" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="4.5" y1="6" x2="6.5" y2="6" stroke="currentColor" stroke-width="1.3"/>
        <line x1="15.5" y1="6" x2="17.5" y2="6" stroke="currentColor" stroke-width="1.3"/>
        <line x1="4.5" y1="16" x2="6.5" y2="16" stroke="currentColor" stroke-width="1.3"/>
        <line x1="15.5" y1="16" x2="17.5" y2="16" stroke="currentColor" stroke-width="1.3"/>
      `;
      break;

    case 'splitter':
      body = `
        <rect x="7.5" y="8.5" width="7" height="5" rx="1" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.4"/>
        <path d="M11 19.5V13.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M11 8.5V3M8.8 5.2L11 3L13.2 5.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M7.5 11H2.5M4.6 8.9L2.5 11L4.6 13.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M14.5 11H19.5M17.4 8.9L19.5 11L17.4 13.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;

    case 'merger':
      body = `
        <rect x="7.5" y="8" width="7" height="5" rx="1" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.4"/>
        <path d="M11 8V2.5M8.6 5L11 2.5L13.4 5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M2.5 10.5H7.5M5.3 8.5L7.5 10.5L5.3 12.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M19.5 10.5H14.5M16.7 8.5L14.5 10.5L16.7 12.5" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M11 19.5V13M9 15.2L11 13L13 15.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;

    case 'belt_bridge':
      body = `
        <path d="M2.2 11H6.8M15.2 11H19.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M17.6 9L19.8 11L17.6 13" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
        <rect x="8.2" y="2.5" width="5.6" height="17" rx="1.2" fill="currentColor" fill-opacity="0.16" stroke="currentColor" stroke-width="1.45"/>
        <path d="M9.4 7.2L11 5.4L12.6 7.2M9.4 14.8L11 13L12.6 14.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;

    case 'mining_rig':
      body = `
        <path d="M3.5 18.5H18.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M5 18.5L7.8 5.5H14.2L17 18.5" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <rect x="7.2" y="3" width="7.6" height="3" rx="0.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.35"/>
        <polygon points="9.2,6 12.8,6 11.8,14.5 11,17.2 10.2,14.5" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>
        <line x1="9.4" y1="9.2" x2="12.6" y2="10.4" stroke="currentColor" stroke-width="1.2"/>
        <line x1="9.6" y1="12.2" x2="12.4" y2="13.4" stroke="currentColor" stroke-width="1.2"/>
      `;
      break;

    case 'refiner':
      body = `
        <rect x="5" y="2.5" width="3.2" height="6.5" rx="0.6" stroke="currentColor" stroke-width="1.35"/>
        <rect x="10.2" y="4" width="3.2" height="5" rx="0.6" stroke="currentColor" stroke-width="1.35"/>
        <path d="M3.2 9H18.8V18.8H3.2V9Z" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <path d="M8.4 18.8V13.8C8.4 12.4 9.6 11.4 11 11.4C12.4 11.4 13.6 12.4 13.6 13.8V18.8" fill="currentColor" fill-opacity="0.3" stroke="currentColor" stroke-width="1.35"/>
      `;
      break;

    case 'relay_pylon':
      body = `
        <path d="M6.2 19.2L9.8 5.5H12.2L15.8 19.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="4.8" y1="19.2" x2="17.2" y2="19.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <line x1="5.2" y1="8.8" x2="16.8" y2="8.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
        <line x1="7.8" y1="13.6" x2="14.2" y2="13.6" stroke="currentColor" stroke-width="1.25"/>
        <polygon points="11,2.2 13,4.2 11,6.2 9,4.2" fill="currentColor"/>
        <path d="M4.2 5.2C2.8 6.8 2.8 9.4 4.2 11M17.8 5.2C19.2 6.8 19.2 9.4 17.8 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>
      `;
      break;

    case 'assembler':
      body = `
        <path d="M2.8 4H19.2M4 4V18.5M18 4V18.5M2.8 18.5H19.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
        <path d="M6.8 4L9.2 8.8M15.2 4L12.8 8.8" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/>
        <rect x="8" y="9.8" width="6" height="5.4" rx="1" fill="currentColor" fill-opacity="0.25" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="11" cy="12.5" r="1.1" fill="currentColor"/>
      `;
      break;

    case 'thermal_bank':
      body = `
        <rect x="3.5" y="4.5" width="15" height="14" rx="1.8" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.45"/>
        <line x1="6" y1="2.5" x2="6" y2="4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <line x1="11" y1="2.5" x2="11" y2="4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <line x1="16" y1="2.5" x2="16" y2="4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <path d="M11.8 6.8L8.6 11.6H11.2L9.8 16.2L13.6 11H11L11.8 6.8Z" fill="currentColor"/>
      `;
      break;

    case 'planter':
      body = `
        <path d="M3.2 15.2C3.2 10.2 6.7 6.2 11 6.2C15.3 6.2 18.8 10.2 18.8 15.2" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.45"/>
        <rect x="2.6" y="15.2" width="16.8" height="3.3" rx="0.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.4"/>
        <path d="M11 15V9.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
        <path d="M11 12.2C9 12 7.8 10.8 7.8 9.2C9.4 9.2 10.6 10.4 11 12.2Z" fill="currentColor"/>
        <path d="M11 11.4C13 11.2 14.2 10 14.2 8.4C12.6 8.4 11.4 9.6 11 11.4Z" fill="currentColor"/>
      `;
      break;

    case 'pulse_turret':
      body = `
        <polygon points="4.5,19 7,14 15,14 17.5,19" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <path d="M7.2 14V9.8C7.2 8.4 8.4 7.4 10 7.4H13.2V14" fill="currentColor" fill-opacity="0.15" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <line x1="13.2" y1="9.2" x2="19.5" y2="9.2" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>
        <line x1="13.2" y1="11.8" x2="18.2" y2="11.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
        <circle cx="10.2" cy="10.7" r="1.2" fill="currentColor"/>
      `;
      break;

    case 'stash_port':
      body = `
        <polygon points="7,2.8 15,2.8 19.2,7 19.2,15 15,19.2 7,19.2 2.8,15 2.8,7" fill="currentColor" fill-opacity="0.12" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <path d="M8.5 14.5V7M6.5 9.2L8.5 7L10.5 9.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M13.5 7.5V15M11.5 12.8L13.5 15L15.5 12.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      `;
      break;

    case 'anchor_core':
      body = `
        <rect x="3" y="3" width="16" height="16" rx="2" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.5"/>
        <polygon points="11,5.5 16.5,11 11,16.5 5.5,11" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="11" cy="11" r="1.8" fill="currentColor"/>
      `;
      break;

    case 'outpost_alpha':
      body = `
        <polygon points="11,2.5 19,7 19,15 11,19.5 3,15 3,7" fill="currentColor" fill-opacity="0.14" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>
        <circle cx="11" cy="11" r="3.2" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="11" cy="11" r="1.2" fill="currentColor"/>
      `;
      break;

    case 'orbital_spire':
      body = `
        <polygon points="11,2 14.2,17.5 18.5,19.2 3.5,19.2 7.8,17.5" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/>
        <line x1="11" y1="2" x2="11" y2="19.2" stroke="currentColor" stroke-width="1.3"/>
        <circle cx="11" cy="7.5" r="2.2" stroke="currentColor" stroke-width="1.3"/>
      `;
      break;
  }

  return `<svg class="svg-icon tool-icon" width="${size}" height="${size}" viewBox="0 0 22 22" fill="none" aria-hidden="true">${body}</svg>`;
}

/**
 * Crisp 16x16 inline SVG icons for Squad Armory equipment cards.
 */
export function renderGearIcon(id: GearId, size = 16): string {
  let body = '';

  switch (id) {
    case 'zipline_harness':
      body = `
        <line x1="2" y1="4" x2="18" y2="8" stroke="#38bdf8" stroke-width="1.4" stroke-linecap="round"/>
        <circle cx="10" cy="6" r="2.1" fill="#0d1219" stroke="#f59e0b" stroke-width="1.4"/>
        <path d="M10 8.2V13.5C10 15.2 8.8 16.5 7.4 16.5C6.2 16.5 5.4 15.6 5.4 14.5" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>
      `;
      break;

    case 'exo_boots':
      body = `
        <path d="M6.5 3.5H11.5V10.5L16.5 14V16.8H4.5V12.5L6.5 10V3.5Z" fill="#065f46" stroke="#34d399" stroke-width="1.35" stroke-linejoin="round"/>
        <line x1="4.5" y1="14.8" x2="16.5" y2="14.8" stroke="#a7f3d0" stroke-width="1.2"/>
      `;
      break;

    case 'build_drone_mk2':
      body = `
        <line x1="3.5" y1="5.5" x2="16.5" y2="5.5" stroke="#38bdf8" stroke-width="1.3" stroke-linecap="round"/>
        <circle cx="4.5" cy="5.5" r="2" stroke="#7dd3fc" stroke-width="1.2"/>
        <circle cx="15.5" cy="5.5" r="2" stroke="#7dd3fc" stroke-width="1.2"/>
        <polygon points="7,7.5 13,7.5 11.8,13 8.2,13" fill="#0284c7" stroke="#bae6fd" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M10 13V17.2" stroke="#f59e0b" stroke-width="1.5" stroke-linecap="round"/>
      `;
      break;

    case 'arc_carbine':
      body = `
        <path d="M2.2 11.5L5.2 8.2H14.5V10.8H11.2L9.8 14.5H7.4L8.2 11.5H5.2L3.8 14.2H2.2V11.5Z" fill="#0e7490" stroke="#38bdf8" stroke-width="1.3" stroke-linejoin="round"/>
        <line x1="14.5" y1="9.2" x2="18.2" y2="9.2" stroke="#7dd3fc" stroke-width="1.5" stroke-linecap="round"/>
      `;
      break;
  }

  return `<svg class="svg-icon gear-icon" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" aria-hidden="true">${body}</svg>`;
}
