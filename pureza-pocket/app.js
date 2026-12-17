import { h, openSheet, field, stepper, toggle, icon } from './ui.js';
import { state, save, resetProgress } from './store.js';
import { signed } from './util.js';
import * as board from './fingerboard.js';
import * as rhythm from './rhythm.js';
import * as ear from './ear.js';

export const VERSION = '1.0.0';

const tabs = { board, rhythm, ear };
let current = null;

for (const [k, m] of Object.entries(tabs)) m.mount(document.getElementById('tab-' + k));

function show(k) {
  if (current === k) return;
  if (current) tabs[current].hide?.();
  current = k;
  for (const key in tabs) document.getElementById('tab-' + key).hidden = key !== k;
  document.querySelectorAll('nav.tabs button').forEach((b) => b.setAttribute('aria-current', b.dataset.tab === k ? 'page' : 'false'));
  tabs[k].show?.();
  state.tab = k;
  save();
}

document.querySelectorAll('nav.tabs button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
show(tabs[state.tab] ? state.tab : 'board');

document.addEventListener('visibilitychange', () => {
  if (document.hidden) tabs[current].hide?.();
  else tabs[current].show?.();
});

const gear = document.getElementById('gear');
gear.append(icon('gear'));
gear.onclick = openSettings;

function openSettings() {
  const s = state.settings;
  const offsetText = () => (s.tapOffsetMs ? signed(s.tapOffsetMs) + ' ms' : 'Not set');
  const offEl = h('span', { class: 'muted' }, offsetText());
  const calHost = h('div', { class: 'cal-host' });
  const calBtn = h('button', { class: 'btn', onClick: () => {
    calBtn.disabled = true;
    rhythm.calibrate(calHost, (ms) => {
      calBtn.disabled = false;
      calHost.replaceChildren();
      if (ms != null) { s.tapOffsetMs = ms; save(); offEl.textContent = offsetText(); }
      else offEl.textContent = 'Try again';
    });
  } }, 'Calibrate');
  const body = h('div', {},
    field('A4', stepper(s.a4, { min: 430, max: 446, fmt: (v) => v + ' Hz' }, (v) => { s.a4 = v; save(); })),
    field('Vibrate on the beat', toggle(s.haptics, (v) => { s.haptics = v; save(); }, 'Vibrate on the beat')),
    field('Tap timing', offEl, calBtn),
    calHost,
    field('Progress', h('button', { class: 'btn', onClick: () => {
      if (confirm('Clear all scores and progress? Settings stay.')) { resetProgress(); location.reload(); }
    } }, 'Clear')),
    h('p', { class: 'about' }, 'Pureza Pocket ' + VERSION + ' · notation font Bravura (SIL OFL)'),
  );
  openSheet('Settings', body);
}

if ('serviceWorker' in navigator && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  navigator.serviceWorker.register('sw.js');
}
