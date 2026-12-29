// Runs inside the page, isolated from its scripts. Reads what is visible, and acts with a pointer the user can follow.
globalThis.__tufy ??= (() => {
  const refs = new Map(), ids = new WeakMap(); let n = 0, host, cursor, leaveTimer; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ref = (el) => { let id = ids.get(el); if (!id) { id = `r${++n}`; ids.set(el, id); } refs.set(id, new WeakRef(el)); return id; };
  const get = (id) => { const el = refs.get(id)?.deref(); if (!el?.isConnected) throw new Error('That element is gone. Read the page again'); return el; };
  const clean = (s, m = 160) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, m);
  const seen = (el) => { if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false; const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; };
  const byId = (el, a) => (el.getAttribute(a) ?? '').split(/\s+/).map((i) => i && document.getElementById(i)?.textContent).filter(Boolean).join(' ');
  const label = (el) => clean(byId(el, 'aria-labelledby') || el.getAttribute('aria-label') || (el.labels?.length ? [...el.labels].map((l) => l.innerText).join(' ') : '') || (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ? el.placeholder || el.name || (/^(submit|button)$/.test(el.type) ? el.value : '') : el.innerText) || el.title || el.querySelector?.('img[alt]')?.alt || el.querySelector?.('svg title')?.textContent);
  const ROLES = /^(button|link|checkbox|radio|tab|menuitem|menuitemcheckbox|menuitemradio|option|switch|combobox|textbox|searchbox|slider|spinbutton)$/;
  const kind = (el) => { const r = el.getAttribute('role'); if (r && ROLES.test(r)) return r; const t = el.tagName; if (t === 'A') return el.href ? 'link' : ''; if (t === 'BUTTON' || t === 'SUMMARY') return 'button'; if (t === 'SELECT') return 'select'; if (t === 'TEXTAREA' || (el.isContentEditable && !el.parentElement?.isContentEditable)) return 'textbox'; if (t === 'INPUT') return { hidden: '', checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', image: 'button', file: 'file', password: 'password', range: 'slider' }[el.type] ?? 'textbox'; return el.hasAttribute('onclick') ? 'button' : ''; };
  const state = (el, k) => (k === 'password' ? '' : [k === 'checkbox' || k === 'radio' || k === 'switch' ? (el.checked ?? el.getAttribute('aria-checked') === 'true' ? 'checked' : 'unchecked') : '', /^(textbox|searchbox|combobox)$/.test(k) && (el.value || (el.isContentEditable && el.innerText)) ? `value ${JSON.stringify(clean(el.value || el.innerText, 80))}` : '', k === 'select' ? `chosen ${JSON.stringify(clean(el.selectedOptions[0]?.text))} of ${[...el.options].slice(0, 12).map((o) => clean(o.text, 30)).join(' | ')}` : '', el.disabled ? 'disabled' : ''].filter(Boolean).join(', '));

  function read({ max = 9000, find } = {}) {
    const lines = []; let size = 0, cut = false; const want = find?.toLowerCase();
    const add = (s) => { if (!s || lines.at(-1) === s || (want && !s.toLowerCase().includes(want))) return; if (size + s.length > max) { cut = true; return; } lines.push(s); size += s.length + 1; };
    const walk = (node) => {
      if (cut) return; if (node.nodeType === 3) { if (node.parentElement && seen(node.parentElement)) add(clean(node.textContent, 600)); return; }
      if (node.nodeType !== 1 || node === host || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|svg|HEAD)$/.test(node.tagName) || node.getAttribute('aria-hidden') === 'true') return;
      const k = kind(node); if (k) { if (!seen(node)) return; const s = state(node, k); const l = label(node); if (l || k !== 'link') add(`[${ref(node)}] ${k} ${JSON.stringify(l)}${s ? ` (${s})` : ''}`); if (k !== 'option') return; }
      if (/^H[1-6]$/.test(node.tagName)) { if (seen(node)) add(`# ${clean(node.innerText)}`); for (const a of node.querySelectorAll('a[href],button')) walk(a); return; }
      if (node.tagName === 'IFRAME') { if (seen(node)) add(`(embedded page from ${node.src ? new URL(node.src, location.href).host : 'this site'}, not readable)`); return; }
      for (const c of (node.shadowRoot ?? node).childNodes) walk(c);
    };
    walk(document.body); presence(); return lines.join('\n') + (cut ? '\n(There is more. Use find, or scroll.)' : '');
  }

  /** The glow and the pointer. Drawn in a closed shadow root, so pages can neither read nor click them. */
  const pos = { x: innerWidth * 0.5, y: innerHeight * 0.45 }; const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; const put = () => { cursor.at.style.transform = `translate(${pos.x}px,${pos.y}px)`; };
  function presence() {
    if (!host?.isConnected) {
      host = document.createElement('div'); host.setAttribute('aria-hidden', 'true'); host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647'; const s = host.attachShadow({ mode: 'closed' });
      s.innerHTML = `<style>
.g{position:fixed;inset:0;opacity:0;transition:opacity .35s;box-shadow:inset 0 0 0 2px #f08a3c,inset 0 0 34px #f08a3c66;animation:b 2.4s ease-in-out infinite}
.c{position:fixed;left:0;top:0;opacity:0;transition:opacity .25s;will-change:transform}.g.on,.c.on{opacity:1}
.h{position:absolute;left:-26px;top:-25px;width:76px;height:76px;border-radius:50%;background:radial-gradient(circle,#f08a3c70,#f08a3c26 45%,#f08a3c00 70%);animation:h 1.8s ease-in-out infinite}
svg{position:absolute;left:-3px;top:-3px;overflow:visible;filter:drop-shadow(0 2px 3px #0005);transform-origin:3px 3px;transition:transform .12s ease-out}.down svg{transform:scale(.8)}
.r{position:absolute;left:-22px;top:-22px;width:40px;height:40px;border-radius:50%;border:2.5px solid #f08a3c;opacity:0}.r.p{animation:p .5s ease-out}
@keyframes p{from{opacity:1;transform:scale(.2)}to{opacity:0;transform:scale(1.25)}}@keyframes h{50%{transform:scale(1.18);opacity:.75}}@keyframes b{50%{box-shadow:inset 0 0 0 2px #f08a3c,inset 0 0 54px #f08a3c88}}
@media(prefers-reduced-motion:reduce){.g,.h{animation:none}}</style><div class="g"></div><div class="c"><div class="h"></div><div class="r"></div><svg width="28" height="30" viewBox="0 0 28 30"><path d="M4.6 3.2 24 11.6c1.5.7 1.4 2.8-.2 3.2l-7.6 2.1-3.8 7c-.8 1.4-2.9 1.2-3.4-.4L2.6 5.2c-.4-1.3.8-2.5 2-2z" fill="#f08a3c" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg></div>`;
      document.documentElement.append(host); cursor = { glow: s.querySelector('.g'), at: s.querySelector('.c'), ring: s.querySelector('.r') }; put(); void cursor.at.offsetWidth;
    }
    cursor.glow.classList.add('on'); cursor.at.classList.add('on'); clearTimeout(leaveTimer); leaveTimer = setTimeout(leave, 45000);
  }
  function leave() { if (!cursor) return; cursor.glow.classList.remove('on'); cursor.at.classList.remove('on'); }
  /** Continues where the pointer was on the previous page. */
  const resume = (p) => { if (cursor || !p) return; pos.x = p.x * innerWidth; pos.y = p.y * innerHeight; };
  const where = () => ({ x: pos.x / innerWidth, y: pos.y / innerHeight });
  const shown = () => ({ opacity: cursor ? Number(getComputedStyle(cursor.at).opacity) : 0, x: pos.x, y: pos.y });
  /** Travels along a slight curve, slower for longer distances. Timed by the clock, so a tab that is not being drawn cannot hold it up. */
  async function glide(x, y) {
    const x0 = pos.x, y0 = pos.y, dx = x - x0, dy = y - y0, d = Math.hypot(dx, dy); const ms = calm || document.hidden || d < 4 ? 0 : Math.min(620, 200 + d * 0.5); const bend = Math.min(70, d * 0.14) * (dx < 0 ? 1 : -1); const t0 = performance.now();
    const step = () => { const t = ms ? Math.min(1, (performance.now() - t0) / ms) : 1; const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; const b = Math.sin(Math.PI * e) * bend; pos.x = x0 + dx * e - (d ? dy / d : 0) * b; pos.y = y0 + dy * e + (d ? dx / d : 0) * b; put(); return t < 1; };
    let live = true; const draw = () => { if (live && step()) requestAnimationFrame(draw); }; draw(); await wait(ms); live = false; pos.x = x; pos.y = y; put();
  }
  async function point(el) {
    presence(); el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); await wait(30); const r = el.getBoundingClientRect(); const x = r.x + Math.min(r.width / 2, 220), y = r.y + r.height / 2;
    return press(x, y);
  }
  async function press(x, y) {
    presence(); await glide(x, y); cursor.at.classList.add('down'); cursor.ring.classList.remove('p'); void cursor.ring.offsetWidth; cursor.ring.classList.add('p'); await wait(130); cursor.at.classList.remove('down'); return { x, y };
  }
  const fire = (el, type, p, C = MouseEvent) => el.dispatchEvent(new C(type, { bubbles: true, cancelable: true, composed: true, view: window, clientX: p.x, clientY: p.y, button: 0, buttons: /down/.test(type) ? 1 : 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
  async function click({ ref: id }) {
    const el = get(id); if (el.disabled) throw new Error('That control is disabled'); const p = await point(el); const a = el.closest('a[href]');
    // Chrome blocks new tabs from scripted clicks, so the extension opens them.
    if (a?.target === '_blank' && /^https?:/.test(a.href)) return { open: a.href };
    fire(el, 'pointerover', p, PointerEvent); fire(el, 'mouseover', p); fire(el, 'pointerdown', p, PointerEvent); fire(el, 'mousedown', p); el.focus?.({ preventScroll: true }); fire(el, 'pointerup', p, PointerEvent); fire(el, 'mouseup', p); el.click(); return {};
  }
  async function type({ ref: id, text, submit }) {
    const el = get(id); const k = kind(el); if (k === 'password') throw new Error('Tufy does not fill in passwords. Ask the user to type it'); await point(el); el.focus({ preventScroll: true });
    if (el.tagName === 'SELECT') { const o = [...el.options].find((x) => clean(x.text).toLowerCase() === text.toLowerCase()) ?? [...el.options].find((x) => x.text.toLowerCase().includes(text.toLowerCase())); if (!o) throw new Error('No such option'); el.value = o.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return clean(o.text); }
    const field = 'value' in el; if (!field && !el.isContentEditable) throw new Error('That is not a text field');
    // Frameworks watch the native setter, so the value goes through it.
    const set = field && Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')?.set;
    if (field) { const step = text.length <= 120 ? 1 : text.length; for (let i = step; ; i += step) { set.call(el, text.slice(0, i)); el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text[i - 1] ?? null, inputType: 'insertText' })); if (i >= text.length) break; await wait(14); } el.dispatchEvent(new Event('change', { bubbles: true })); }
    else { getSelection().selectAllChildren(el); document.execCommand('insertText', false, text); }
    if (submit) { await wait(60); const key = (t) => el.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true })); const go = key('keydown'); key('keypress'); key('keyup'); if (go && el.form && el.tagName !== 'TEXTAREA') el.form.requestSubmit(); else if (go && el.form && el.getAttribute('role') === 'combobox') el.form.requestSubmit(); }
    return field ? el.value.slice(0, 200) : clean(el.innerText);
  }
  async function scroll({ pages = 1 }) { presence(); scrollBy({ top: pages * innerHeight * 0.85, behavior: 'smooth' }); await wait(450); return null; }
  const describe = ({ ref: id }) => { const el = get(id); return { kind: kind(el), label: label(el) }; };
  return { read, click, type, scroll, describe, leave, resume, where, shown, presence, press };
})();
