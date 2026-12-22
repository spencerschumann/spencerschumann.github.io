import { h, openSheet, field, stepper, toggle, icon } from './ui.js';
import { state, save, resetProgress } from './store.js';
import { rest, wake } from './audio.js';
import * as board from './fingerboard.js';
import * as rhythm from './rhythm.js';
import * as ear from './ear.js';

export const VERSION = '1.1.0'; // and in sw.js

const tabs = { board, rhythm, ear };
const buttons = [...document.querySelectorAll('nav [data-tab]')];
let current = null;

for (const [k, m] of Object.entries(tabs)) m.mount(document.getElementById('tab-' + k));

function show(k) {
  if (current === k) return;
  if (current) tabs[current].hide();
  current = k;
  for (const key in tabs) document.getElementById('tab-' + key).hidden = key !== k;
  for (const b of buttons) b.setAttribute('aria-current', b.dataset.tab === k ? 'page' : 'false');
  tabs[k].show?.();
  state.tab = k;
  save();
}
for (const b of buttons) b.onclick = () => show(b.dataset.tab);
const asked = new URLSearchParams(location.search).get('tab'); // from a home screen shortcut
show(tabs[asked] ? asked : tabs[state.tab] ? state.tab : 'board');

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { tabs[current].hide(); rest(); } else { wake(); tabs[current].show?.(); }
});

const gear = document.getElementById('gear');
gear.append(icon('gear'));
gear.onclick = openSettings;

function openSettings() {
  tabs[current].hide(); // nothing sounds behind the sheet
  const s = state.settings;
  let measuring = null;
  const lagEl = h('span', { class: 'muted' }), host = h('div', { class: 'cal-host' });
  const showLag = () => { lagEl.textContent = s.tap ? s.tap.ms + ' ms' : 'Not measured'; };
  showLag();
  const calBtn = h('button', { class: 'btn', onClick: () => {
    calBtn.disabled = true;
    measuring = rhythm.calibrate(host, (lag) => {
      measuring = null;
      calBtn.disabled = false;
      host.replaceChildren();
      if (lag === 'unsteady') lagEl.textContent = 'Not steady enough';
      else if (lag) { s.tap = { ms: lag.ms }; save(); showLag(); }
    });
  } }, 'Measure');
  openSheet('Settings', h('div', {},
    field('A4', stepper(s.a4, { min: 430, max: 446, fmt: (v) => v + ' Hz', labels: ['Lower', 'Higher'] }, (v) => { s.a4 = v; save(); })),
    field('Vibrate on the beat', toggle(s.haptics, (v) => { s.haptics = v; save(); }, 'Vibrate on the beat')),
    field('Tap lag', lagEl, calBtn),
    host,
    field('Scores', h('button', { class: 'btn', onClick: () => { if (confirm('Clear all scores? Settings stay.')) resetProgress(); } }, 'Clear')),
    h('p', { class: 'about' }, 'Pureza Pocket ' + VERSION + ' · notation font Bravura (SIL OFL)'),
  ), () => { measuring?.cancel(); tabs[current].show?.(); });
}

// Offline copy. A new version downloads in the background and takes over when the app is next out of sight.
const sw = navigator.serviceWorker;
if (sw && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  let had = !!sw.controller;
  sw.addEventListener('controllerchange', () => { if (had) location.reload(); had = true; });
  sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.active?.postMessage('repair');
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) reg.waiting?.postMessage('take-over');
      else reg.update().catch(() => { /* offline */ });
    });
  }).catch(() => { /* it still runs, online */ });
}
