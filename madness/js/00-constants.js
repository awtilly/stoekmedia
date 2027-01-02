// App display name, used by the lobby/join/header <h1> and the share/notification titles.
// Store name decided 2026-10-31: "Madness Draft" (never "March Madness", an NCAA mark). Change it here, once.
const APP_NAME = 'Madness Draft';
const APP_NAME_ACCENT = 'Madness'; // the leading part of APP_NAME the <h1> highlights
function appTitleHTML(){
  const i = APP_NAME.startsWith(APP_NAME_ACCENT) ? APP_NAME_ACCENT.length : APP_NAME.length;
  return '<h1><span>' + escapeHtml(APP_NAME.slice(0, i)) + '</span>' + escapeHtml(APP_NAME.slice(i)) + '</h1>';
}
// Inside a Capacitor shell (see docs/ios-app-store-plan.md) the web code is bundled in the app. Declared here,
// not in 90-boot.js, because the first render() runs before 90-boot.js reaches its later declarations.
const isNativeShell = !!(typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
// Invite links always point at the website: it serves everyone, and opens the app instead for people who have it
// (universal links, /.well-known/apple-app-site-association at the site root).
const SITE_URL = 'https://stoekmedia.com/madness/';
const APP_STORE_URL = 'https://apps.apple.com/app/id6829126016';
/* The privacy policy and the help page, reachable from inside the app (the App Store asks for the privacy link in
 * the app itself, not only in the listing). Always the public pages, in a new tab: inside the iOS shell a relative
 * link would replace the app with a page that has no way back, an outside https link opens in Safari.
 * Here, next to SITE_URL: the join screen's check page loads this file and 50-auth.js without 60-rooms.js. */
function legalLinksHTML(){
  const a = (file, text) => `<a href="${SITE_URL}${file}" target="_blank" rel="noopener" style="color:inherit;display:inline-block;padding:12px 10px">${text}</a>`;
  return `<p class="legal-links" style="margin-top:6px;font-size:12px;color:var(--g400);text-align:center">${a('privacy.html', 'Privacy')} \u00b7 ${a('support.html', 'Help')}</p>`;
}
// The tournament a room plays for. The title game is in early April, so from May on a new room is
// for next March's bracket, not the one that just finished (and would import with every result known).
function tournamentYear(now = new Date()){ return now.getMonth() >= 4 ? now.getFullYear() + 1 : now.getFullYear(); }
const RN = {1:"Round of 64", 2:"Round of 32", 3:"Sweet 16", 4:"Elite 8", 5:"Final Four", 6:"Championship"};
// iPadOS 13+ sends a Macintosh user agent; the touch-point check catches it.
const isIOSDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const REGIONS = ["South","East","Midwest","West"];
const SEEDS = Array.from({length:16}, (_,i) => i+1);
const R1_SEEDS = [[1,16],[8,9],[5,12],[4,13],[6,11],[3,14],[7,10],[2,15]];
const FEEDERS = {8:[0,1], 9:[2,3], 10:[4,5], 11:[6,7], 12:[8,9], 13:[10,11], 14:[12,13]};

// crypto.randomUUID() only exists from Safari / WKWebView 15.4 and only on https; the iOS app installs from
// iOS 15.0. Without it Join, Add player, Add team and the bracket import all stopped with a TypeError, so the
// same kind of id (a version 4 UUID) is built from crypto.getRandomValues() there.
const generateId = () => {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, x => (x < 16 ? '0' : '') + x.toString(16)).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
};

/* The round line under a score card. NCAA.com writes a mark into a round title as a code ("First Four&#174;",
 * from 2027 "Opening Round&#8482;"), and the line is drawn escaped, so a code left in would be shown letter for
 * letter. The app's own score reader takes the marks off; scores read from the server's document carry whatever
 * the server's copy of the reader left in. */
function plainRoundNote(note){ return String(note == null ? '' : note).replace(/&#174;|&reg;|\u00ae|&#8482;|&trade;|\u2122/g, '').trim(); }

// localStorage key for the cached copy of S. One key per room so entering room B never shows or
// uploads room A's players and picks; "mm4" is kept for offline play (no room).
const stateKey = () => roomId ? 'mm4_state_' + roomId : 'mm4';

