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
function _showModal(html) {
  return new Promise(resolve => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `<div class="modal-box">${html}</div>`;
    document.body.appendChild(overlay);
    requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('show')));

    overlay._resolve = resolve;
    overlay._close = (val) => {
      overlay.classList.remove('show');
      setTimeout(() => { overlay.remove(); resolve(val); }, 200);
    };

    overlay.addEventListener('click', e => { if (e.target === overlay) overlay._close(null); });

    const input = overlay.querySelector('.modal-input');
    if (input) setTimeout(() => input.focus(), 100);
  });
}

function appPrompt(message, { title = '', placeholder = '', defaultValue = '' } = {}) {
  const id = 'mp_' + Date.now();
  const html = `
    ${title ? `<div class="modal-title">${escapeHtml(title)}</div>` : ''}
    <div class="modal-msg">${escapeHtml(message)}</div>
    <input class="modal-input" id="${id}" placeholder="${escapeHtml(placeholder)}" value="${escapeHtml(defaultValue)}">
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

