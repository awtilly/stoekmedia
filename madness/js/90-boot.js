/* ── Boot ── */
const params = new URLSearchParams(window.location.search);
const tabParam = params.get("tab");
let urlRoom = sanitizeRoomCode(params.get("room")); // "" (falsy) for junk => lobby
// Invite links carry the room's invite code. Keep it on this device and out of the address bar.
if(urlRoom && params.get("key")){
  rememberJoinKey(urlRoom, params.get("key"));
  const url = new URL(window.location);
  url.searchParams.delete("key");
  window.history.replaceState({}, "", url);
}
// The tab a home-screen shortcut asks for is used once, below. Left in the address it sent every later reload
// (the "new version" Refresh button, New Tournament) back to that tab, whichever tab the person was on.
if(tabParam){
  const url = new URL(window.location);
  url.searchParams.delete("tab");
  window.history.replaceState({}, "", url);
}

// Home-screen shortcuts (manifest.json) open ./?tab=... with no room param.
// Fall back to the most recently used room so they land in the right tournament.
if(!urlRoom && tabParam){
  const recent = getRecentRooms()[0];
  if(recent) urlRoom = sanitizeRoomCode(recent.code);
}

if(urlRoom){
  roomId = urlRoom;
  if(!params.get("room")){
    const url = new URL(window.location);
    url.searchParams.set("room", roomId);
    window.history.replaceState({}, "", url);
  }
  loadState();
  if(!S.bracket) S.bracket = {South:Array(15).fill(null), East:Array(15).fill(null), Midwest:Array(15).fill(null), West:Array(15).fill(null), ff:Array(3).fill(null)};
  if(!S.bracketRegion) S.bracketRegion = "South";
  if(!S.games) S.games = [];
  syncGames();
  checkAdminSession();
  connectToRoom(roomId);
  if (tabParam && ['live','bracket','leaderboard','draft'].includes(tabParam)) {
    S.phase = tabParam;
  }
  render();
  // Opened straight onto the Live tab: the tab is remembered per device, and the home-screen shortcut asks for it.
  // navigate() is what normally starts the score updates and it has not run, so the tab sat empty until the
  // person left it and came back. Only once the app shell is up (not behind the join screen).
  if(S.phase === 'live' && document.getElementById('c')) startLiveRefresh();
  else if(S.phase === 'live') startLiveWhenShellAppears();
} else {
  if (tabParam === 'live') {
    // No room known at all: render the app shell first, otherwise refreshLiveScores()
    // finds no #c element and the page stays blank.
    loadState();
    S.phase = 'live';
    render();
    startLiveRefresh();
  } else {
    renderLobby();
  }
}

/* Opened on the Live tab before the app shell could be drawn: a phone with no stored copy of the pool waits for the
 * room document, or stands at the join screen. The score updates are started once, when the shell appears; before,
 * the tab said "No games found" until the person left it and came back. Nothing is started for another pool, on
 * another tab, or when the updates are already running. */
function startLiveWhenShellAppears(){
  if(typeof MutationObserver !== 'function' || !document.body) return;
  const room = roomId;
  const obs = new MutationObserver(() => {
    if(!document.getElementById('c')) return;
    obs.disconnect();
    if(roomId === room && S.phase === 'live' && !liveRefreshTimer) startLiveRefresh();
  });
  obs.observe(document.body, { childList: true, subtree: true });
}

/* ── Service Worker & Install Banner ── */
// isNativeShell (00-constants.js): no service worker for the capacitor:// scheme, and "install" makes no sense.

// Universal links: an invite link tapped on an iPhone with the app installed opens the app with that URL.
function openInviteUrl(href){
  let u;
  try { u = new URL(href); } catch(e){ return; }
  const code = sanitizeRoomCode(u.searchParams.get('room'));
  if(!code) return;
  rememberJoinKey(code, u.searchParams.get('key'));
  if(code === roomId){ render(); return; }
  window.location.href = './?room=' + encodeURIComponent(code);
}
if(isNativeShell && window.Capacitor.Plugins && window.Capacitor.Plugins.App){
  const capApp = window.Capacitor.Plugins.App;
  capApp.addListener('appUrlOpen', e => openInviteUrl(e && e.url));
  // The launch URL stays the same for the app's lifetime: act on it once, not on every reload.
  capApp.getLaunchUrl().then(r => {
    if(!r || !r.url || sessionStorage.getItem('mm4_launch_url') === r.url) return;
    sessionStorage.setItem('mm4_launch_url', r.url);
    openInviteUrl(r.url);
  }).catch(() => {});
}

if('serviceWorker' in navigator && !isNativeShell){
  navigator.serviceWorker.register('sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const newSW = reg.installing;
      if(!newSW) return;
      newSW.addEventListener('statechange', () => {
        if(newSW.state === 'activated' && navigator.serviceWorker.controller){
          showUpdateBanner();
        }
      });
    });
  }).catch(err => console.warn('SW registration failed:', err));
}

function showUpdateBanner(){
  if(document.getElementById('update-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'update-banner';
  banner.className = 'update-banner';
  banner.innerHTML = `<span>A new version is available.</span><button class="btn-install" onclick="location.reload()">Refresh</button><button class="btn-dismiss" onclick="this.parentElement.remove()">&times;</button>`;
  document.body.appendChild(banner);
}

let deferredInstallPrompt = null;
const INSTALL_DISMISS_KEY = 'mm4_install_dismissed';
const INSTALL_DISMISS_DAYS = 14;

function installBannerDismissed(){
  try {
    const ts = Number(localStorage.getItem(INSTALL_DISMISS_KEY));
    return ts > 0 && Date.now() - ts < INSTALL_DISMISS_DAYS * 86400 * 1000;
  } catch(e){ return false; }
}

function isStandalone(){
  return isNativeShell
    || window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function showInstallBanner(){
  if(isStandalone()) return;
  if(installBannerDismissed()) return;
  if(document.getElementById('install-banner')) return;

  const isIOS = isIOSDevice();
  const banner = document.createElement('div');
  banner.id = 'install-banner';
  banner.className = 'install-banner';
  banner.innerHTML = `
    <img class="install-banner-icon" src="icons/icon-192.png" alt="App icon">
    <div class="install-banner-text">
      Install Madness Draft
      <small>${isIOS ? 'Tap Share then "Add to Home Screen"' : 'Add to your home screen for quick access'}</small>
    </div>
    ${isIOS ? '' : '<button class="btn-install" onclick="installApp()">Install</button>'}
    <button class="btn-dismiss" onclick="dismissInstallBanner(true)">&times;</button>`;
  document.body.appendChild(banner);
  repositionInstallBanner();
}

function dismissInstallBanner(remember){
  const banner = document.getElementById('install-banner');
  if(banner) banner.remove();
  // Remember an explicit dismissal so the banner does not come back on every visit.
  if(remember){ try { localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now())); } catch(e){} }
}

function repositionInstallBanner(){
  const banner = document.getElementById('install-banner');
  if(!banner) return;
  const bottomNav = document.querySelector('.bottom-nav');
  if(bottomNav && window.innerWidth <= 700){
    banner.style.bottom = bottomNav.offsetHeight + 'px';
    banner.style.paddingBottom = '14px';
  } else {
    banner.style.bottom = '';
    banner.style.paddingBottom = '';
  }
}

async function installApp(){
  if(!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  const result = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  dismissInstallBanner();
  if(result.outcome === 'accepted') showToast('App installed!');
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  showInstallBanner();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  dismissInstallBanner();
  showToast('App installed!');
});

// On iOS, show the banner after a short delay since there's no beforeinstallprompt
if(isIOSDevice() && !isStandalone()){
  setTimeout(showInstallBanner, 2000);
}
