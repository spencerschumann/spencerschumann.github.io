/** Build an element: h('button', { class: 'btn', onClick }, 'Start'). */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** One-of-many buttons. items: [[value, label], …]. el.set(v) changes it without a callback. */
export function segmented(items, value, onChange, cls = '') {
  const el = h('div', { class: 'seg ' + cls, role: 'radiogroup' });
  const render = () =>
    el.replaceChildren(...items.map(([v, label]) =>
      h('button', {
        role: 'radio', 'aria-checked': String(v === value),
        onClick: () => { if (v === value) return; value = v; render(); onChange(v); },
      }, label)));
  render();
  el.set = (v) => { value = v; render(); };
  return el;
}

/** Many-of-many chips. items: [[value, label], …]; selected: Set or array. */
export function chips(items, selected, onChange) {
  const sel = new Set(selected);
  const el = h('div', { class: 'chips' });
  const render = () =>
    el.replaceChildren(...items.map(([v, label]) =>
      h('button', {
        class: 'chip', 'aria-pressed': String(sel.has(v)),
        onClick: () => {
          if (sel.has(v)) { if (sel.size > 1) sel.delete(v); } else sel.add(v);
          render();
          onChange([...sel]);
        },
      }, label)));
  render();
  return el;
}

/** − value +, repeating while held. labels: what the two buttons do. */
export function stepper(value, { min, max, step = 1, fmt = (v) => v, labels = ['Slower', 'Faster'] }, onChange) {
  const out = h('span', { class: 'step-val' }, fmt(value));
  const set = (v) => {
    value = Math.max(min, Math.min(max, v));
    out.textContent = fmt(value);
    onChange(value);
  };
  let timer = 0;
  const stop = () => clearInterval(timer);
  const btn = (d, label) => h('button', {
    class: 'step-btn', 'aria-label': label,
    onPointerdown: () => {
      stop();
      set(value + d);
      let n = 0;
      timer = setInterval(() => { if (++n > 2) set(value + d * (n > 12 ? 5 : 1)); }, 130);
    },
    onPointerup: stop, onPointerleave: stop, onPointercancel: stop,
    onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); set(value + d); } },
  }, d < 0 ? '−' : '+');
  return h('div', { class: 'stepper' }, btn(-step, labels[0]), out, btn(step, labels[1]));
}

export function select(items, value, onChange, label) {
  const el = h('select', { 'aria-label': label, onChange: () => onChange(el.value) },
    ...items.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
  return el;
}

export function toggle(on, onChange, label) {
  const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': label, onChange: () => onChange(input.checked) });
  input.checked = on;
  return input;
}

export const field = (label, ...controls) =>
  h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), h('div', { class: 'field-ctl' }, ...controls));

/** A bottom sheet; Back, Escape and a tap outside close it. Returns a close function. */
export function openSheet(title, body, onClose) {
  const close = () => dlg.close();
  const dlg = h('dialog', { class: 'sheet', 'aria-label': title, onClick: (e) => { if (e.target === dlg) close(); } },
    h('div', { class: 'sheet-in' },
      h('div', { class: 'sheet-head' }, h('h2', {}, title),
        h('button', { class: 'icon', 'aria-label': 'Close', onClick: close }, icon('close'))),
      body));
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  return close;
}

const ICONS = {
  gear: '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4Z"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  play: '<path d="M8 5v14l11-7Z" fill="currentColor"/>',
  replay: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>',
  next: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4h-4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
};
export function icon(name, size = 22) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('class', 'ic');
  s.innerHTML = ICONS[name];
  return s;
}
