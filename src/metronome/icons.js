// Thick-stroke icons (2.6 on a 24 grid) so they stay readable at arm's length.
const wrap = (body, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;

export const ICONS = {
  play: wrap('<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>'),
  stop: wrap('<rect x="5.5" y="5.5" width="13" height="13" rx="2" fill="currentColor"/>'),
  menu: wrap('<path d="M4 6.5h16M4 12h16M4 17.5h16"/>'),
  sun: wrap('<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/>'),
  moon: wrap('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  tap: wrap('<path d="M9 11V5.5a2 2 0 0 1 4 0V11"/><path d="M13 9.5a2 2 0 0 1 4 0V13a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L3 15a2 2 0 0 1 3.2-2.4L9 15"/>'),
  ring: wrap('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="3.5" r="1.6" fill="currentColor"/><circle cx="20.5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="20.5" r="1.6" fill="currentColor"/><circle cx="3.5" cy="12" r="1.6" fill="currentColor"/>'),
  bars: wrap('<path d="M5 19V9M10 19V5M15 19v-7M20 19v-4"/>'),
  close: wrap('<path d="M6 6l12 12M18 6L6 18"/>'),
  minus: wrap('<path d="M5 12h14"/>'),
  plus: wrap('<path d="M12 5v14M5 12h14"/>'),
};
