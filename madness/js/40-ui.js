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
    const onKey = e => { if (e.key !== 'Escape') return; const all = document.querySelectorAll('.modal-overlay'); if (all[all.length - 1] === overlay) overlay._close(null); };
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

