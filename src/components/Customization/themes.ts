// Customize Design's ready-made themes. Each one is a palette; `themeCss` turns it into the CSS that goes in the
// editor (and from there into the kind 30078 layout event). Keep this file free of React/NDK imports:
// test/themes.test.ts loads it with node --test and checks every text/background pair for contrast.
//
// The six "classic" themes are the ones the app first shipped with (initial commit 1e92275: Classic MySpace,
// Matrix, Y2K Glitter, Emo/Scene, 1996 GeoCities, Cyberpunk). The three in "more" came later (02a4f18).
// Rules here only touch colours, fonts, borders and backgrounds — never widths, margins, positions or
// display — so styles/mobile.css keeps the phone layout working under every theme.

export type ThemeGroup = 'classic' | 'more';

export type Theme = {
  id: string;
  label: string;
  group: ThemeGroup;
  /** One line put at the top of the CSS. */
  blurb: string;
  /** Body text font stack. */
  font: string;
  /** Font for section headers and the profile name; defaults to `font`. */
  headingFont?: string;
  /** Page background behind the profile (any CSS background value). */
  page: string;
  /** Solid colour of the page background, for the text that sits right on it. */
  pageSolid: string;
  /** Text drawn on the page background (only the page footer area). */
  pageText: string;
  /** The profile's boxes. */
  surface: string;
  /** Second box colour: alternating rows, the "extended network" box, inputs, idle tabs. */
  surfaceAlt: string;
  text: string;
  muted: string;
  link: string;
  linkHover: string;
  /** Profile banner frame + navigation bar. */
  frame: string;
  frameText: string;
  /** Section header background (any CSS background value) and its solid fallback for contrast. */
  header: string;
  headerSolid: string;
  headerText: string;
  /** Labels: interest names, note/comment author lines. */
  tag: string;
  tagText: string;
  /** Small headings drawn in body text ("About me:"). */
  accentText: string;
  /** Buttons. */
  button: string;
  buttonText: string;
  border: string;
  /** Corner rounding in px for boxes and headers (0 = square, the 2006 look). */
  radius: number;
  /** Optional extra rules (decoration only: shadows, borders, letter case). */
  extra?: string;
};

export const THEMES: Theme[] = [
  {
    id: 'classic',
    label: 'Classic MySpace',
    group: 'classic',
    blurb: 'Classic MySpace (2006): grey page, white boxes, blue frame, orange headers',
    font: 'Verdana, Arial, Helvetica, sans-serif',
    page: '#e5e5e5',
    pageSolid: '#e5e5e5',
    pageText: '#333333',
    surface: '#ffffff',
    surfaceAlt: '#f0f5ff',
    text: '#000000',
    muted: '#555555',
    link: '#003399',
    linkHover: '#cc6600',
    frame: '#003399',
    frameText: '#ffffff',
    header: '#ff9933',
    headerSolid: '#ff9933',
    headerText: '#000000',
    tag: '#b1d0f0',
    tagText: '#003399',
    accentText: '#b34700',
    button: '#ff9933',
    buttonText: '#000000',
    border: '#6699cc',
    radius: 0,
    extra: `.profile-container { border-color: #6699cc !important; }`,
  },
  {
    id: 'matrix',
    label: 'Matrix Code',
    group: 'classic',
    blurb: 'Matrix: green phosphor on black',
    font: '"Courier New", Courier, monospace',
    page: 'repeating-linear-gradient(0deg, #000 0px, #000 2px, #031a07 3px), #000',
    pageSolid: '#000000',
    pageText: '#39ff6a',
    surface: '#030a04',
    surfaceAlt: '#0a1f0e',
    text: '#c8ffd4',
    muted: '#7fcf93',
    link: '#39ff6a',
    linkHover: '#ffffff',
    frame: '#00140a',
    frameText: '#39ff6a',
    header: '#0f3d1a',
    headerSolid: '#0f3d1a',
    headerText: '#9dffb5',
    tag: '#0f3d1a',
    tagText: '#9dffb5',
    accentText: '#39ff6a',
    button: '#39ff6a',
    buttonText: '#001a07',
    border: '#1f6b33',
    radius: 0,
    extra: `.profile-container, .home-content { box-shadow: 0 0 18px rgba(57, 255, 106, 0.25) !important; }
.section-header, .home-box-header, .status-mood-header { letter-spacing: 1px; text-transform: uppercase; }`,
  },
  {
    id: 'y2k',
    label: 'Y2K Glitter',
    group: 'classic',
    blurb: 'Y2K Glitter: bubblegum pink, lilac, sparkle',
    font: '"Trebuchet MS", Verdana, sans-serif',
    page: 'radial-gradient(circle at 20% 30%, rgba(255,255,255,0.7) 0 2px, transparent 3px) 0 0 / 46px 46px, radial-gradient(circle at 70% 60%, rgba(255,255,255,0.5) 0 1.5px, transparent 2.5px) 0 0 / 31px 31px, linear-gradient(135deg, #ff9ad5 0%, #c8a2ff 100%) fixed',
    pageSolid: '#e39ee8',
    pageText: '#3b0a45',
    surface: '#fff7fc',
    surfaceAlt: '#ffe3f4',
    text: '#2b0b33',
    muted: '#6b3a74',
    link: '#b0127f',
    linkHover: '#6a1bd1',
    frame: '#c2187f',
    frameText: '#ffffff',
    header: 'linear-gradient(90deg, #c2187f, #7b2ff7)',
    headerSolid: '#c2187f',
    headerText: '#ffffff',
    tag: '#f6c6ff',
    tagText: '#5a1270',
    accentText: '#b0127f',
    button: '#c2187f',
    buttonText: '#ffffff',
    border: '#f29ad6',
    radius: 10,
    extra: `.profile-container, .home-content { box-shadow: 0 6px 24px rgba(176, 18, 127, 0.25) !important; }`,
  },
  {
    id: 'emo',
    label: 'Emo / Scene Night',
    group: 'classic',
    blurb: 'Emo / Scene: black, blood red, checkerboard',
    font: 'Verdana, Arial, sans-serif',
    headingFont: '"Arial Black", "Arial Bold", Gadget, sans-serif',
    page: 'repeating-conic-gradient(#111 0% 25%, #1c1c1c 0% 50%) 0 0 / 40px 40px, #111',
    pageSolid: '#151515',
    pageText: '#eeeeee',
    surface: '#0b0b0b',
    surfaceAlt: '#1a1a1a',
    text: '#eeeeee',
    muted: '#b3b3b3',
    link: '#ff5c5c',
    linkHover: '#ffffff',
    frame: '#000000',
    frameText: '#ff5c5c',
    header: '#b00000',
    headerSolid: '#b00000',
    headerText: '#ffffff',
    tag: '#2a0a0a',
    tagText: '#ff9a9a',
    accentText: '#ff5c5c',
    button: '#b00000',
    buttonText: '#ffffff',
    border: '#5c0000',
    radius: 0,
    extra: `.section-header, .home-box-header, .status-mood-header { text-transform: uppercase; letter-spacing: 1px; }
.profile-container, .home-content { border: 2px solid #b00000 !important; }`,
  },
  {
    id: 'geocities',
    label: '1996 GeoCities',
    group: 'classic',
    blurb: '1996 GeoCities: starry navy sky, silver Windows boxes',
    font: '"Times New Roman", Times, serif',
    headingFont: 'Arial, Helvetica, sans-serif',
    page: 'radial-gradient(circle, #ffffff 0 1px, transparent 1.5px) 0 0 / 53px 53px, radial-gradient(circle, #ffff99 0 1px, transparent 1.5px) 20px 30px / 71px 71px, #000060',
    pageSolid: '#000060',
    pageText: '#ffff66',
    surface: '#c0c0c0',
    surfaceAlt: '#d8d8d8',
    text: '#000000',
    muted: '#333333',
    link: '#0000cc',
    linkHover: '#cc0000',
    frame: '#000080',
    frameText: '#ffff66',
    header: 'linear-gradient(90deg, #000080, #0b3f9e)',
    headerSolid: '#0b3f9e',
    headerText: '#ffffff',
    tag: '#000080',
    tagText: '#ffffff',
    accentText: '#800000',
    button: '#c0c0c0',
    buttonText: '#000000',
    border: '#808080',
    radius: 0,
    extra: `.profile-container, .home-content, .home-box, .comment-form-box, .embedded-note { border: 2px outset #ffffff !important; }
input, textarea, select { border: 2px inset #ffffff !important; }
button, .post-status-btn, .post-comment-btn { border: 2px outset #ffffff !important; }
.profile-pic-box h1 { font-family: "Comic Sans MS", "Comic Sans", cursive !important; }`,
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    group: 'classic',
    blurb: 'Cyberpunk: hazard yellow, black panels, cyan neon',
    font: '"Helvetica Neue", Arial, sans-serif',
    headingFont: '"Arial Narrow", "Helvetica Neue", Arial, sans-serif',
    page: 'repeating-linear-gradient(-45deg, #fcee0a 0 28px, #e6d800 28px 56px), #fcee0a',
    pageSolid: '#fcee0a',
    pageText: '#000000',
    surface: '#0a0a10',
    surfaceAlt: '#161624',
    text: '#f2f2f2',
    muted: '#a9a9c2',
    link: '#00f0ff',
    linkHover: '#fcee0a',
    frame: '#000000',
    frameText: '#fcee0a',
    header: '#fcee0a',
    headerSolid: '#fcee0a',
    headerText: '#000000',
    tag: '#16243a',
    tagText: '#00f0ff',
    accentText: '#fcee0a',
    button: '#00f0ff',
    buttonText: '#000000',
    border: '#00b8c4',
    radius: 0,
    extra: `.section-header, .home-box-header, .status-mood-header { text-transform: uppercase; letter-spacing: 2px; }
.profile-container, .home-content { border-left: 4px solid #00f0ff !important; box-shadow: 6px 6px 0 #000 !important; }`,
  },
  {
    id: 'myspace2030',
    label: 'MySpace 2030',
    group: 'more',
    blurb: 'MySpace 2030: deep space, glass panels, cyan to violet',
    font: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    page: 'radial-gradient(ellipse at top, #1b2350 0%, #050510 70%) fixed, #050510',
    pageSolid: '#0a0d24',
    pageText: '#e6e9ff',
    surface: '#11142b',
    surfaceAlt: '#1b1f3d',
    text: '#e6e9ff',
    muted: '#a3a9d6',
    link: '#5fe1ff',
    linkHover: '#ffffff',
    frame: '#0b0e22',
    frameText: '#5fe1ff',
    header: 'linear-gradient(90deg, #0a6fa8, #6a2bc4)',
    headerSolid: '#3a4db6',
    headerText: '#ffffff',
    tag: '#232a5c',
    tagText: '#bfe9ff',
    accentText: '#5fe1ff',
    button: '#0a6fa8',
    buttonText: '#ffffff',
    border: '#2f3a78',
    radius: 12,
    extra: `.profile-container, .home-content { box-shadow: 0 10px 40px rgba(0, 0, 0, 0.5) !important; }`,
  },
  {
    id: 'retrogold',
    label: 'Retro Gold',
    group: 'more',
    blurb: 'Retro Gold: black lacquer and gold leaf',
    font: 'Georgia, "Times New Roman", serif',
    page: '#141414',
    pageSolid: '#141414',
    pageText: '#e8c766',
    surface: '#0c0c0c',
    surfaceAlt: '#1c1a14',
    text: '#f2e6c2',
    muted: '#bfae80',
    link: '#f0cf5c',
    linkHover: '#ffffff',
    frame: '#000000',
    frameText: '#e8c766',
    header: 'linear-gradient(180deg, #e3c25a 0%, #b8922c 100%)',
    headerSolid: '#c9a540',
    headerText: '#000000',
    tag: '#2a2412',
    tagText: '#f0cf5c',
    accentText: '#e8c766',
    button: '#d4af37',
    buttonText: '#000000',
    border: '#7a6620',
    radius: 0,
    extra: `.profile-container, .home-content { border: 2px solid #d4af37 !important; }
.section-header, .home-box-header, .status-mood-header { font-style: italic; }`,
  },
  {
    id: 'vaporwave',
    label: 'Vaporwave',
    group: 'more',
    blurb: 'Vaporwave: sunset pink to cyan, purple shadows',
    font: 'Verdana, Arial, sans-serif',
    headingFont: '"Courier New", Courier, monospace',
    page: 'linear-gradient(180deg, #ff71ce 0%, #b967ff 50%, #01cdfe 100%) fixed, #b967ff',
    pageSolid: '#b967ff',
    pageText: '#1a0033',
    surface: '#ffffff',
    surfaceAlt: '#f3e8ff',
    text: '#1a0033',
    muted: '#5a3a7a',
    link: '#7a1fd1',
    linkHover: '#c4007a',
    frame: '#2d0a57',
    frameText: '#01cdfe',
    header: 'linear-gradient(90deg, #6a1fc2, #0a6f9e)',
    headerSolid: '#4a3bb0',
    headerText: '#ffffff',
    tag: '#dff7ff',
    tagText: '#005a7a',
    accentText: '#a1007a',
    button: '#7a1fd1',
    buttonText: '#ffffff',
    border: '#01cdfe',
    radius: 0,
    extra: `.profile-container, .home-content { box-shadow: 8px 8px 0 #b967ff !important; }
.section-header, .home-box-header, .status-mood-header { letter-spacing: 2px; text-transform: uppercase; }`,
  },
];

/** The theme a new design starts from. */
export const DEFAULT_THEME_ID = 'classic';

export const themeById = (id: string): Theme | undefined => THEMES.find((t) => t.id === id);

/** The CSS for a theme, as it goes into the editor and the saved layout event. */
export const themeCss = (t: Theme): string => {
  const heading = t.headingFont ?? t.font;
  const r = `${t.radius}px`;
  return `/* ${t.blurb} */
:root {
  --myspace-bg: ${t.pageSolid};
  --myspace-bg-content: ${t.surface};
  --myspace-bg-alt: ${t.surfaceAlt};
  --myspace-text: ${t.text};
  --myspace-text-muted: ${t.muted};
  --myspace-text-light: ${t.muted};
  --myspace-link: ${t.link};
  --myspace-link-hover: ${t.linkHover};
  --myspace-blue: ${t.frame};
  --myspace-blue-dark: ${t.frame};
  --myspace-orange: ${t.headerSolid};
  --myspace-light-blue: ${t.tag};
  --myspace-light-blue-pale: ${t.surfaceAlt};
  --myspace-border: ${t.border};
  --myspace-border-blue: ${t.border};
  --myspace-border-dark: ${t.border};
  --myspace-gray-100: ${t.surfaceAlt};
  --myspace-gray-200: ${t.surfaceAlt};
  --myspace-font-family: ${t.font};
}
body {
  background: ${t.page} !important;
  color: ${t.pageText} !important;
  font-family: ${t.font} !important;
}

/* Boxes */
.profile-container, .home-content, .navbar-wrapper, .navbar-header,
.profile-tab-content-container, .comments-items-wrapper, .comment-form-box,
.embedded-note, .feed-item, .comment-item, .home-box, .status-mood-box,
.blurb-content, .top-8-section, .myspace-table td, .profile-box, .url-box {
  background: ${t.surface} !important;
  color: ${t.text} !important;
  border-color: ${t.border} !important;
}
.extended-network, .friend-pic-placeholder, .comment-item:not(.comment-reply) {
  background: ${t.surfaceAlt} !important;
  color: ${t.text} !important;
  border-color: ${t.border} !important;
}
.profile-container, .home-content { border: 1px solid ${t.border} !important; }
.profile-container *, .home-content * { border-color: ${t.border}; }

/* Frame: banner + navigation */
.profile-header { background-color: ${t.frame} !important; color: ${t.frameText} !important; }
.navbar-container { background: ${t.frame} !important; }
.navbar-container a { color: ${t.frameText} !important; }

/* Section headers */
.section-header, .home-box-header, .status-mood-header, .comment-form-header {
  background: ${t.header} !important;
  color: ${t.headerText} !important;
  font-family: ${heading} !important;
  border-color: ${t.headerSolid} !important;
  border-radius: ${r};
}
.section-header *, .home-box-header *, .status-mood-header *, .comment-form-header * { color: ${t.headerText} !important; }
.profile-pic-box h1, .extended-network h2, .extended-network h3 { font-family: ${heading} !important; color: ${t.text} !important; }
.profile-container, .home-content, .home-box, .comment-form-box, .profile-box { border-radius: ${r}; }

/* Profile tabs: idle ones, then the open one */
.profile-tabs button { background: ${t.surfaceAlt} !important; color: ${t.text} !important; border-color: ${t.border} !important; }
.profile-tabs button[style*="--myspace-orange"] { background: ${t.header} !important; color: ${t.headerText} !important; }

/* Labels */
.interests-table .label, td.label, .feed-header-line, .comment-header-line {
  background: ${t.tag} !important;
  color: ${t.tagText} !important;
}
.feed-header-line a, .comment-header-line a { color: ${t.tagText} !important; }

/* Site header */
.navbar-header h1 { color: ${t.link} !important; }
.navbar-header .slogan, .navbar-header .header-links, .navbar-header .powered-by { color: ${t.muted} !important; }
.navbar-header .powered-by span { color: ${t.link} !important; }

/* Notes and comments (their text is drawn in fixed greys) */
.comment-body, .comment-body span, .comment-body div, .feed-text, .feed-text span, .feed-text div,
.embedded-note span { color: ${t.text} !important; }
.embedded-note, .embedded-note div { color: ${t.muted} !important; }
.embedded-note > div[style*="bold"] { color: ${t.accentText} !important; }
.comment-body div[style*="245, 245, 245"], .embedded-note div[style*="245, 245, 245"] {
  background: ${t.surfaceAlt} !important;
  border-color: ${t.border} !important;
}
.comment-body a, .feed-text a, .embedded-note a { color: ${t.link} !important; }
.interaction-bar, .interaction-separator { color: ${t.muted} !important; }
.comment-header-line *, .feed-header-line * { color: ${t.tagText} !important; }

/* Badges */
.profile-badges-header h3 { background: ${t.header} !important; color: ${t.headerText} !important; }
.profile-badges-tab div { color: ${t.muted} !important; }

/* Text */
.blurbs-section h4 { color: ${t.accentText} !important; }
.last-login, .nip05, .personal-text { color: ${t.muted} !important; }
a { color: ${t.link} !important; }
a:hover { color: ${t.linkHover} !important; }

/* Controls */
input, textarea, select {
  background: ${t.surfaceAlt} !important;
  color: ${t.text} !important;
  border: 1px solid ${t.border} !important;
}
input::placeholder, textarea::placeholder { color: ${t.muted} !important; }
.btn-primary, .post-status-btn, .post-comment-btn {
  background: ${t.button} !important;
  color: ${t.buttonText} !important;
  border-color: ${t.border} !important;
}
${t.extra ? `\n/* Extras */\n${t.extra}\n` : ''}`;
};

/** Every theme's CSS by id, for the picker. */
export const THEME_CSS: Record<string, string> = Object.fromEntries(
  THEMES.map((t) => [t.id, themeCss(t)])
);

export const DEFAULT_CSS = THEME_CSS[DEFAULT_THEME_ID];

// ---- contrast (WCAG 2.x), used by test/themes.test.ts ----

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

export const luminance = (hex: string): number => {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return (
    0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255)
  );
};

export const contrast = (a: string, b: string): number => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** The text/background pairs a theme draws, named for test messages. */
export const textPairs = (t: Theme): [string, string, string][] => [
  ['text on surface', t.text, t.surface],
  ['text on surfaceAlt', t.text, t.surfaceAlt],
  ['muted on surface', t.muted, t.surface],
  ['muted on surfaceAlt', t.muted, t.surfaceAlt],
  ['link on surface', t.link, t.surface],
  ['link on surfaceAlt', t.link, t.surfaceAlt],
  ['accent on surface', t.accentText, t.surface],
  ['frame text on frame', t.frameText, t.frame],
  ['header text on header', t.headerText, t.headerSolid],
  ['label text on label', t.tagText, t.tag],
  ['button text on button', t.buttonText, t.button],
  ['page text on page', t.pageText, t.pageSolid],
];
