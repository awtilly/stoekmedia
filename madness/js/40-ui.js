/* ── Toast Notifications ── */
let _toastTimer = null;
function showToast(message, duration = 3000){
  let toast = document.getElementById('toast');
  if(!toast){
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.className = 'toast show';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => { toast.className = 'toast'; }, duration);
}

/* ── Spoken names for screen readers (VoiceOver, TalkBack) ──
 * The pages are HTML strings, and some controls in them are a bare symbol or a bare field: a screen reader says
 * "black up-pointing triangle, button" or just "button". nameControls gives each of those a name after every
 * redraw. It only fills blanks: a control that already has an aria-label keeps it. */
function nameControls(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const all = (sel) => Array.from(root.querySelectorAll(sel));
  const text = (el) => el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : '';
  const name = (el, label) => { if (label && !el.getAttribute('aria-label')) el.setAttribute('aria-label', label); };
  const attr = (el, k) => String(el.getAttribute(k) || '');
  // the lobby's move arrows and remove button: say whose row it is
  all('.player-row button').forEach(b => {
    const row = b.closest('.player-row'), who = text(row && row.querySelector('span:nth-child(2)')), on = attr(b, 'onclick');
    if (!who) return;
    if (on.indexOf('movePlayer(') === 0) name(b, 'Move ' + who + (on.indexOf(',-1)') > 0 ? ' up' : ' down'));
    else if (on.indexOf('removePlayer') === 0) name(b, 'Remove ' + who);
  });
  // a button that shows only a symbol and has a tooltip: the tooltip is its name (the day arrows on Scores)
  all('button[title]').forEach(b => { if (!/[A-Za-z0-9]/.test(text(b))) name(b, attr(b, 'title')); });
  // on / off switches: say what they switch, and which way they are
  all('button.toggle').forEach(b => {
    const side = b.previousElementSibling;
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', b.classList.contains('on') ? 'true' : 'false');
    name(b, text(side && side.firstElementChild ? side.firstElementChild : side));
  });
  all('input[onchange^="changeScoring("]').forEach(i => name(i, text(i.previousElementSibling) + ' points'));
  all('select.seed-filter').forEach(s => name(s, 'Filter teams by seed'));
  // any other field: the short caption right before it is its name
  all('input, select, textarea').forEach(f => {
    if (attr(f, 'type') === 'hidden') return;
    const side = f.previousElementSibling;
    if (!side || !/^(DIV|SPAN|LABEL)$/.test(side.tagName)) return;
    if (attr(f, 'placeholder') && !side.classList.contains('label')) return; // an example text stays the name unless a real caption stands there
    const caption = text(side.firstElementChild ? side.firstElementChild : side);
    if (caption && caption.length <= 40) name(f, caption);
  });
  // dialogs: announced as a dialog, the text box carries the question (no aria-modal: not tried with VoiceOver)
  all('.modal-box').forEach(box => {
    const about = text(box.querySelector('.modal-title')), ask = text(box.querySelector('.modal-msg'));
    box.setAttribute('role', 'dialog');
    name(box, about || ask);
    const input = box.querySelector('.modal-input');
    if (input) name(input, ask || about);
  });
  // the little drawings inside buttons say nothing
  all('button svg').forEach(s => s.setAttribute('aria-hidden', 'true'));
  // the short messages at the bottom of the screen are a status line (spoken when they change)
  all('#toast').forEach(t => t.setAttribute('role', 'status'));
}
if (typeof MutationObserver === 'function' && typeof document !== 'undefined' && document.documentElement) {
  new MutationObserver(() => nameControls(document)).observe(document.documentElement, { childList: true, subtree: true });
  // A screen reader speaks a status line only when it was on the page BEFORE the message was written into it,
  // so the (empty, invisible) toast element is put there now instead of with the first message.
  if (document.body && !document.getElementById('toast')) {
    const line = document.createElement('div');
    line.id = 'toast';
    line.className = 'toast';
    line.setAttribute('role', 'status');
    document.body.appendChild(line);
  }
}

/* ── In-App Modal System ── */
const MODAL_TAP_GUARD_MS = 350; // longer than a double tap, shorter than anybody reads a dialog
/* A dialog is gone 0.2 s after it is answered, and on a phone its buttons stand right over the tab bar (in the lobby:
 * over whatever is at the bottom of the screen). The second tap of a double tap on "Cancel" or on the confirm button
 * came when the dialog had left and pressed what was under it: a player who double tapped "Draft …" was on the
 * Scores tab the next moment. For as long as the guard at opening lasts, counted from the answer, a tap at the place
 * where the box stood is dropped. A click without a place (a key press, a click made by code) is not a tap and passes,
 * and so does a tap on a dialog that opened in the meantime: that one has its own guard. */
function _dropTapsWhereModalStood(overlay) {
  if (overlay._closing) return;
  overlay._closing = true;
  let r = null;
  try { r = overlay.querySelector('.modal-box').getBoundingClientRect(); } catch (e) { /* test double: no box to measure */ }
  if (!r || !r.width || !r.height) return;
  const until = Date.now() + MODAL_TAP_GUARD_MS;
  const drop = e => {
    if (Date.now() >= until) { document.removeEventListener('click', drop, true); return; }
    if (!e.clientX && !e.clientY) return;
    if (e.target && e.target.closest && e.target.closest('.modal-overlay')) return;
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { e.stopImmediatePropagation(); e.preventDefault(); }
  };
  document.addEventListener('click', drop, true);
  setTimeout(() => document.removeEventListener('click', drop, true), MODAL_TAP_GUARD_MS);
}

/* Tab and Shift+Tab (an iPad keyboard, a desktop) stay inside the open dialog. Without this the third Tab, or the
   first Shift+Tab, put the focus on a button of the page BEHIND the dialog, where Enter pressed it unseen. */
function _keepTabInModal(overlay, e) {
  const stops = [...overlay.querySelectorAll('button, input, select, textarea, a[href]')].filter(el => !el.disabled && el.getClientRects().length);
  if (!stops.length) { e.preventDefault(); return; }
  const at = stops.indexOf(document.activeElement), last = stops.length - 1;
  // inside and not at the edge: the browser's own Tab does the right thing
  if (at >= 0 && (e.shiftKey ? at > 0 : at < last)) return;
  e.preventDefault();
  stops[e.shiftKey ? last : 0].focus();
}

function _showModal(html) {
  return new Promise(resolve => {
    const opener = document.activeElement; // whatever was tapped or clicked to open this
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal-box">${html}</div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('show')));

    overlay._resolve = resolve;
    overlay._close = (val) => {
      document.removeEventListener('keydown', onKey);
      overlay.classList.remove('show');
      _dropTapsWhereModalStood(overlay);
      setTimeout(() => { overlay.remove(); try { if (overlay._refocus) overlay._refocus(); } catch (e) {} resolve(val); }, 200);
    };

    // The dialog is on the screen, and takes taps, from the moment it is added. The second tap of a double tap on
    // whatever opened it landed on the dialog: outside the box it cancelled the dialog at once, on a button it
    // answered it unread. Taps in the first moment are dropped (registered first, so it runs before the line below).
    const openedAt = Date.now();
    overlay.addEventListener('click', e => { if (Date.now() - openedAt < MODAL_TAP_GUARD_MS) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay._close(null); });
    // Escape (desktop, iPad keyboard) is the same as a tap outside the box; only the modal on top answers.
    const onKey = e => {
      if (e.key !== 'Escape' && e.key !== 'Tab') return;
      const all = document.querySelectorAll('.modal-overlay'); if (all[all.length - 1] !== overlay) return;
      if (e.key === 'Escape') overlay._close(null); else _keepTabInModal(overlay, e);
    };
    document.addEventListener('keydown', onKey);

    const input = overlay.querySelector('.modal-input');
    if (input) {
      // Focus synchronously: iOS Safari only opens the keyboard for a focus() that runs inside the
      // user's tap, so a delayed focus leaves the PIN/name box without a keyboard until it is tapped.
      try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
      setTimeout(() => { if (document.activeElement !== input) input.focus(); }, 100);
    } else {
      // A confirm or alert has no input, so focus stayed on the button that opened it: Enter or Space on a
      // keyboard then pressed THAT button again and stacked a second dialog on top. Focus moves to the box
      // (not to a button: a held Enter must not confirm) and goes back to the opener when the dialog closes.
      try {
        const box = overlay.querySelector('.modal-box');
        box.tabIndex = -1; box.style.outline = 'none';
        box.focus({ preventScroll: true });
        overlay._refocus = () => { if (opener && opener !== document.body && opener.isConnected && (!document.activeElement || document.activeElement === document.body)) opener.focus({ preventScroll: true }); };
      } catch (e) { /* no focusable box (old engine, test double): the dialog works as before */ }
    }
  });
}

/* Attributes for appPrompt's <input>. PIN prompts (the message says "4-digit", or the caller passes
   inputmode: 'numeric') are masked like the join screen's PIN box (a commissioner unlocking admin on a
   screen cast to the TV must not show the PIN) and get the phone number pad, a 4-character cap and no
   autocorrect/suggestions; every other prompt keeps exactly the attributes it had.
   A PIN that is being chosen ("Set a 4-digit PIN...") stays visible: there is no type-it-again step, so a
   masked typo would leave the room's admin, or a seat, behind a PIN nobody knows. */
function promptInputAttrs(message, { placeholder = '', defaultValue = '', inputmode = '' } = {}) {
  const numeric = inputmode === 'numeric' || /(^|[^0-9a-z])4-digit([^0-9a-z]|$)/i.test(message || '');
  let attrs = `placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}"`;
  const choosing = /(^|[^a-z])set([^a-z]|$)/i.test(message || '');
  if (numeric) attrs += (choosing ? '' : ' type="password"') + ' inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done"';
  else if (inputmode) attrs += ` inputmode="${escapeHtml(inputmode)}"`;
  return attrs;
}

function appPrompt(message, { title = '', placeholder = '', defaultValue = '', inputmode = '' } = {}) {
  const id = 'mp_' + Date.now();
  const html = `
    ${title ? `<div class="modal-title">${escapeHtml(title)}</div>` : ''}
    <div class="modal-msg">${escapeHtml(message)}</div>
    <input class="modal-input" id="${id}" ${promptInputAttrs(message, { placeholder, defaultValue, inputmode })}>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="this.closest('.modal-overlay')._close(null)">Cancel</button>
      <button class="btn btn-primary" onclick="this.closest('.modal-overlay')._close(document.getElementById('${id}').value)">OK</button>
    </div>`;
  const p = _showModal(html);
  // Allow enter key to submit
  setTimeout(() => {
    const input = document.getElementById(id);
    if (input) input.addEventListener('keydown', e => { if (e.key === 'Enter') input.closest('.modal-overlay')._close(input.value); });
  }, 50);
  return p;
}

function appConfirm(message, { title = '', confirmLabel = 'Confirm', danger = false } = {}) {
  const html = `
    ${title ? `<div class="modal-title">${escapeHtml(title)}</div>` : ''}
    <div class="modal-msg">${escapeHtml(message)}</div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="this.closest('.modal-overlay')._close(false)">Cancel</button>
      <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" onclick="this.closest('.modal-overlay')._close(true)">${escapeHtml(confirmLabel)}</button>
    </div>`;
  return _showModal(html);
}

function appAlert(message, { title = '' } = {}) {
  const html = `
    ${title ? `<div class="modal-title">${escapeHtml(title)}</div>` : ''}
    <div class="modal-msg">${escapeHtml(message)}</div>
    <div class="modal-actions">
      <button class="btn btn-primary" onclick="this.closest('.modal-overlay')._close(true)">OK</button>
    </div>`;
  return _showModal(html);
}

