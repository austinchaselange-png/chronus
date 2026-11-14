'use strict';

// App icon choices (Settings › General › App icon). Each is a 96×96 SVG.
// The pick changes the taskbar/window icon, the tray icon and the sidebar
// brand mark. The .exe itself always carries "dial" (R2).
(function () {
  const ring = (r, c, w, len, off, total) =>
    `<circle cx="48" cy="48" r="${r}" fill="none" stroke="${c}" stroke-width="${w}" stroke-dasharray="${len} ${total}"${off ? ` stroke-dashoffset="-${off}"` : ''} transform="rotate(-90 48 48)"/>`;
  const tile = (bg = '#1c1c1e') => `<rect width="96" height="96" rx="22" fill="${bg}"/>`;
  const hands = (c = '#f2f2f7', a = 'M48 48V31', b = 'M48 48l12 7', w = 4.5) =>
    `<path d="${a}${b.replace('M48 48', 'M48 48')}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
  const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96">${body}</svg>`;
  const grid = cells =>
    cells
      .map(
        ([x, y, c, o = 1]) =>
          `<rect x="${x}" y="${y}" width="12" height="12" rx="3" fill="${c}"${o < 1 ? ` opacity="${o}"` : ''}/>`,
      )
      .join('');

  const ICONS = [
    // Clock + ring family
    {
      id: 'dial',
      name: 'Dial',
      group: 'Clock',
      svg: svg(
        '<circle cx="48" cy="48" r="46" fill="#48484a"/><path d="M48 48V2A46 46 0 0 1 91.2 63.7z" fill="#0a84ff"/><path d="M48 48L91.2 63.7A46 46 0 0 1 18.4 83.2z" fill="#30d158"/><path d="M48 48L18.4 83.2A46 46 0 0 1 12.8 18.4z" fill="#bf5af2"/><circle cx="48" cy="48" r="27" fill="#1c1c1e"/><path d="M48 48V30M48 48l12 7" stroke="#fff" stroke-width="7" stroke-linecap="round" fill="none"/>',
      ),
    },
    {
      id: 'ring-hands',
      name: 'Ring and hands',
      group: 'Clock',
      svg: svg(
        tile() +
          '<circle cx="48" cy="48" r="30" fill="none" stroke="#2c2c2e" stroke-width="8"/>' +
          ring(30, '#0a84ff', 8, 62, 0, 189) +
          ring(30, '#30d158', 8, 38, 66, 189) +
          ring(30, '#bf5af2', 8, 30, 108, 189) +
          hands() +
          '<circle cx="48" cy="48" r="3.5" fill="#f2f2f7"/>',
      ),
    },
    {
      id: 'ticks',
      name: 'Coloured ticks',
      group: 'Clock',
      svg: svg(
        tile() +
          '<g stroke-width="5" stroke-linecap="round"><path d="M48 15v6M64.5 19.4l-3 5.2M76.6 31.5l-5.2 3M81 48h-6" stroke="#0a84ff"/><path d="M76.6 64.5l-5.2-3M64.5 76.6l-3-5.2" stroke="#30d158"/><path d="M48 81v-6M31.5 76.6l3-5.2" stroke="#bf5af2"/><path d="M19.4 64.5l5.2-3M15 48h6M19.4 31.5l5.2 3M31.5 19.4l3 5.2" stroke="#48484a"/></g>' +
          hands('#f2f2f7', 'M48 48V30', 'M48 48l13-8') +
          '<circle cx="48" cy="48" r="4" fill="#ff9f0a"/>',
      ),
    },
    {
      id: 'light-face',
      name: 'Light face',
      group: 'Clock',
      svg: svg(
        tile() +
          '<circle cx="48" cy="48" r="31" fill="#f2f2f7"/>' +
          ring(31, '#0a84ff', 6, 70, 0, 195) +
          ring(31, '#30d158', 6, 40, 74, 195) +
          hands('#1c1c1e', 'M48 48V30', 'M48 48l11 7') +
          '<circle cx="48" cy="48" r="3.5" fill="#ff453a"/>',
      ),
    },
    {
      id: 'blue-arc',
      name: 'Blue arc',
      group: 'Clock',
      svg: svg(
        tile() +
          '<circle cx="48" cy="48" r="29" fill="none" stroke="#2c2c2e" stroke-width="10"/><circle cx="48" cy="48" r="29" fill="none" stroke="#0a84ff" stroke-width="10" stroke-linecap="round" stroke-dasharray="110 182" transform="rotate(-90 48 48)"/><path d="M48 48V33" stroke="#f2f2f7" stroke-width="5" stroke-linecap="round"/><path d="M48 48l9 9" stroke="#8e8e93" stroke-width="4" stroke-linecap="round"/><circle cx="48" cy="48" r="3.5" fill="#f2f2f7"/>',
      ),
    },
    {
      id: 'split-arcs',
      name: 'Split arcs',
      group: 'Clock',
      svg: svg(
        tile() +
          '<g fill="none" stroke-width="6" stroke-linecap="round"><path d="M48 17a31 31 0 0 1 29 20" stroke="#0a84ff"/><path d="M79 44a31 31 0 0 1-9 26" stroke="#30d158"/><path d="M64 75a31 31 0 0 1-28 2" stroke="#bf5af2"/><path d="M29 72a31 31 0 0 1-12-22" stroke="#ff9f0a"/><path d="M18 40a31 31 0 0 1 22-22" stroke="#48484a"/></g>' +
          hands('#f2f2f7', 'M48 48V31', 'M48 48l-11 8'),
      ),
    },
    {
      id: 'indigo-ring',
      name: 'Indigo tile',
      group: 'Clock',
      svg: svg(
        tile('#5e5ce6') +
          '<circle cx="48" cy="48" r="30" fill="#1c1c1e"/>' +
          ring(30, '#0a84ff', 7, 60, 0, 189) +
          ring(30, '#30d158', 7, 40, 64, 189) +
          ring(30, '#ff9f0a', 7, 30, 108, 189) +
          hands('#f2f2f7', 'M48 48V32', 'M48 48l11 6'),
      ),
    },
    {
      id: 'stopwatch-ring',
      name: 'Stopwatch ring',
      group: 'Clock',
      svg: svg(
        tile() +
          '<rect x="42" y="9" width="12" height="6" rx="3" fill="#8e8e93"/><circle cx="48" cy="51" r="29" fill="none" stroke="#2c2c2e" stroke-width="8"/><circle cx="48" cy="51" r="29" fill="none" stroke="#0a84ff" stroke-width="8" stroke-dasharray="60 182" transform="rotate(-90 48 51)"/><circle cx="48" cy="51" r="29" fill="none" stroke="#30d158" stroke-width="8" stroke-dasharray="40 182" stroke-dashoffset="-64" transform="rotate(-90 48 51)"/><path d="M48 51V35" stroke="#f2f2f7" stroke-width="4.5" stroke-linecap="round"/><circle cx="48" cy="51" r="3.5" fill="#f2f2f7"/>',
      ),
    },
    {
      id: 'stopwatch',
      name: 'Stopwatch',
      group: 'Clock',
      svg: svg(
        tile('#5e5ce6') +
          '<circle cx="48" cy="50" r="27" fill="none" stroke="#fff" stroke-width="6"/><path d="M48 50V35" stroke="#fff" stroke-width="6" stroke-linecap="round"/><rect x="42" y="13" width="12" height="7" rx="3" fill="#fff"/>',
      ),
    },
    // Ring family
    {
      id: 'day-ring-light',
      name: 'Day ring',
      group: 'Ring',
      svg: svg(
        tile('#f2f2f7') +
          '<circle cx="48" cy="48" r="30" fill="none" stroke="#e5e5ea" stroke-width="10"/>' +
          ring(30, '#0a84ff', 10, 60, 0, 189) +
          ring(30, '#30d158', 10, 40, 63, 189) +
          ring(30, '#ff9f0a', 10, 35, 106, 189) +
          ring(30, '#bf5af2', 10, 30, 144, 189) +
          '<path d="M48 48V30M48 48l10 6" stroke="#1c1c1e" stroke-width="4" stroke-linecap="round"/>',
      ),
    },
    {
      id: 'ring-gaps',
      name: 'Ring with gaps',
      group: 'Ring',
      svg: svg(
        tile() +
          '<circle cx="48" cy="48" r="28" fill="none" stroke="#2c2c2e" stroke-width="11"/>' +
          ring(28, '#0a84ff', 11, 58, 0, 176) +
          ring(28, '#30d158', 11, 36, 62, 176) +
          ring(28, '#bf5af2', 11, 30, 102, 176) +
          '<circle cx="48" cy="48" r="4" fill="#f2f2f7"/>',
      ),
    },
    {
      id: 'nested',
      name: 'Nested rings',
      group: 'Ring',
      svg: svg(
        tile('#000') +
          '<circle cx="48" cy="48" r="32" fill="none" stroke="#0a84ff" stroke-width="5" stroke-dasharray="140 201" stroke-linecap="round" transform="rotate(-90 48 48)"/><circle cx="48" cy="48" r="22" fill="none" stroke="#30d158" stroke-width="5" stroke-dasharray="80 138" stroke-linecap="round" transform="rotate(-90 48 48)"/><circle cx="48" cy="48" r="12" fill="none" stroke="#bf5af2" stroke-width="5" stroke-dasharray="50 75" stroke-linecap="round" transform="rotate(-90 48 48)"/>',
      ),
    },
    {
      id: 'donut',
      name: 'Donut',
      group: 'Ring',
      svg: svg(
        tile() +
          '<path d="M48 48V16a32 32 0 0 1 30 21z" fill="#0a84ff"/><path d="M48 48l30-11a32 32 0 0 1-8 34z" fill="#30d158"/><path d="M48 48l22 23a32 32 0 0 1-40 3z" fill="#bf5af2"/><path d="M48 48L30 74a32 32 0 0 1 18-58z" fill="#2c2c2e"/><circle cx="48" cy="48" r="13" fill="#1c1c1e"/>',
      ),
    },
    {
      id: 'slice',
      name: 'Slice of time',
      group: 'Ring',
      svg: svg(
        tile('#ff9f0a') +
          '<path d="M48 18a30 30 0 1 0 30 30H48z" fill="#fff"/><path d="M52 14a30 30 0 0 1 30 30H52z" fill="#fff" opacity=".55"/>',
      ),
    },
    // Grid family
    {
      id: 'grid',
      name: 'Half-hour grid',
      group: 'Grid',
      svg: svg(
        tile() +
          '<g transform="translate(18 18)">' +
          grid([
            [0, 0, '#0a84ff'],
            [15, 0, '#0a84ff'],
            [30, 0, '#30d158'],
            [45, 0, '#3a3a3c'],
            [0, 15, '#bf5af2'],
            [15, 15, '#ff9f0a'],
            [30, 15, '#ff9f0a'],
            [45, 15, '#30d158'],
            [0, 30, '#0a84ff'],
            [15, 30, '#3a3a3c'],
            [30, 30, '#bf5af2'],
            [45, 30, '#bf5af2'],
            [0, 45, '#30d158'],
            [15, 45, '#0a84ff'],
            [30, 45, '#3a3a3c'],
            [45, 45, '#3a3a3c'],
          ]) +
          '</g>',
      ),
    },
    {
      id: 'grid-graphite',
      name: 'Graphite grid',
      group: 'Grid',
      svg: svg(
        tile() +
          '<g transform="translate(20 20)">' +
          grid([
            [0, 0, '#2c2c2e'],
            [15, 0, '#2c2c2e'],
            [30, 0, '#2c2c2e'],
            [45, 0, '#2c2c2e'],
            [0, 15, '#2c2c2e'],
            [45, 15, '#2c2c2e'],
            [0, 30, '#2c2c2e'],
            [15, 45, '#2c2c2e'],
            [30, 45, '#2c2c2e'],
            [45, 45, '#2c2c2e'],
          ]) +
          '<rect x="15" y="15" width="27" height="12" rx="3.5" fill="#0a84ff"/><rect x="15" y="30" width="42" height="12" rx="3.5" fill="#30d158"/><rect y="45" width="12" height="12" rx="3.5" fill="#bf5af2"/></g>',
      ),
    },
    {
      id: 'four-cells',
      name: 'Four cells',
      group: 'Grid',
      svg: svg(
        tile() +
          '<g transform="translate(20 20)"><rect width="27" height="27" rx="7" fill="#0a84ff"/><rect x="30" width="27" height="27" rx="7" fill="#30d158"/><rect y="30" width="27" height="27" rx="7" fill="#bf5af2"/><rect x="30" y="30" width="27" height="27" rx="7" fill="#2c2c2e" stroke="#48484a" stroke-width="1.5" stroke-dasharray="4 3"/></g>',
      ),
    },
    {
      id: 'one-row',
      name: 'One row',
      group: 'Grid',
      svg: svg(
        tile() +
          '<g transform="translate(14 30)"><rect width="16" height="36" rx="5" fill="#2c2c2e"/><rect x="18" width="16" height="36" rx="5" fill="#0a84ff"/><rect x="36" width="16" height="36" rx="5" fill="#0a84ff"/><rect x="54" width="16" height="36" rx="5" fill="#2c2c2e"/></g><rect x="14" y="18" width="68" height="5" rx="2.5" fill="#3a3a3c"/><rect x="40" y="16" width="4" height="9" rx="2" fill="#ff453a"/>',
      ),
    },
    // Rows family
    {
      id: 'rows',
      name: 'Stacked days',
      group: 'Rows',
      svg: svg(
        tile() +
          '<rect x="16" y="22" width="64" height="12" rx="6" fill="#0a84ff"/><rect x="16" y="42" width="40" height="12" rx="6" fill="#30d158"/><rect x="60" y="42" width="20" height="12" rx="6" fill="#ff9f0a"/><rect x="16" y="62" width="24" height="12" rx="6" fill="#bf5af2"/><rect x="44" y="62" width="36" height="12" rx="6" fill="#3a3a3c"/>',
      ),
    },
    {
      id: 'progress-rows',
      name: 'Progress rows',
      group: 'Rows',
      svg: svg(
        tile() +
          '<rect x="18" y="24" width="60" height="11" rx="5.5" fill="#2c2c2e"/><rect x="18" y="24" width="44" height="11" rx="5.5" fill="#0a84ff"/><rect x="18" y="42" width="60" height="11" rx="5.5" fill="#2c2c2e"/><rect x="18" y="42" width="30" height="11" rx="5.5" fill="#30d158"/><rect x="18" y="60" width="60" height="11" rx="5.5" fill="#2c2c2e"/><rect x="18" y="60" width="52" height="11" rx="5.5" fill="#bf5af2"/>',
      ),
    },
    {
      id: 'today-blue',
      name: 'Today in blue',
      group: 'Rows',
      svg: svg(
        tile() +
          '<rect x="20" y="22" width="56" height="10" rx="5" fill="#48484a"/><rect x="20" y="38" width="56" height="10" rx="5" fill="#636366"/><rect x="20" y="54" width="56" height="10" rx="5" fill="#8e8e93"/><rect x="20" y="70" width="34" height="10" rx="5" fill="#0a84ff"/>',
      ),
    },
    {
      id: 'tilted',
      name: 'Tilted stack',
      group: 'Rows',
      svg: svg(
        tile() +
          '<g transform="rotate(-8 48 48)"><rect x="14" y="26" width="58" height="12" rx="6" fill="#0a84ff"/><rect x="20" y="43" width="58" height="12" rx="6" fill="#30d158"/><rect x="26" y="60" width="52" height="12" rx="6" fill="#ff9f0a"/></g>',
      ),
    },
    {
      id: 'logged',
      name: 'Logged',
      group: 'Rows',
      svg: svg(
        tile('#2c2c2e') +
          '<rect x="20" y="20" width="56" height="56" rx="14" fill="none" stroke="#fff" stroke-width="5"/><path d="m35 49 9 9 18-20" fill="none" stroke="#30d158" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="72" cy="24" r="9" fill="#0a84ff" stroke="#2c2c2e" stroke-width="4"/>',
      ),
    },
  ];
  const DEFAULT = 'dial';
  const byId = id => ICONS.find(i => i.id === id) || ICONS[0];
  const url = icon => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(icon.svg);

  // Draw the SVG to a PNG (base64) for the window/tray icon.
  function png(icon, size = 256) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        c.getContext('2d').drawImage(img, 0, 0, size, size);
        resolve(c.toDataURL('image/png').split(',')[1]);
      };
      img.onerror = reject;
      img.src = url(icon);
    });
  }
  async function apply(id) {
    const icon = byId(id);
    const mark = document.querySelector('.brand-mark img');
    if (mark) mark.src = url(icon);
    const fav =
      document.querySelector('link[rel="icon"]') ||
      Object.assign(document.head.appendChild(document.createElement('link')), { rel: 'icon' });
    fav.href = url(icon);
    try {
      if (window.__TAURI__) await window.__TAURI__.core.invoke('set_app_icon', { png: await png(icon) });
    } catch (e) {
      console.warn('icon', e);
    }
  }
  function current() {
    return (typeof state !== 'undefined' && state?.preferences?.appIcon) || DEFAULT;
  }

  // Settings › General: an "App icon" group with every design.
  function groupHTML() {
    const cur = current(),
      groups = [...new Set(ICONS.map(i => i.group))];
    return `<div class="settings-group" id="app-icon-group"><h2>App icon</h2><div class="form-group app-icon-body">${groups
      .map(
        g =>
          `<div class="app-icon-sub">${g}</div><div class="app-icon-grid">${ICONS.filter(i => i.group === g)
            .map(
              i =>
                `<button type="button" class="app-icon-opt${i.id === cur ? ' on' : ''}" data-app-icon="${i.id}" title="${i.name}" aria-pressed="${i.id === cur}"><img src="${url(i)}" alt=""><span>${i.name}${i.id === DEFAULT ? ' <small>default</small>' : ''}</span></button>`,
            )
            .join('')}</div>`,
      )
      .join(
        '',
      )}</div><p class="section-foot">Changes the taskbar, window and tray icon. The Start menu and desktop shortcut keep the default (Dial).</p></div>`;
  }
  onRendered(() => {
    const pane = document.querySelector('[data-pane="general"]');
    if (!pane || pane.querySelector('#app-icon-group')) return;
    pane.insertAdjacentHTML('beforeend', groupHTML());
  });
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-app-icon]');
    if (!b) return;
    state.preferences.appIcon = b.dataset.appIcon;
    save();
    document.querySelectorAll('[data-app-icon]').forEach(x => {
      const on = x === b;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on);
    });
    apply(b.dataset.appIcon);
    toast(`App icon: ${byId(b.dataset.appIcon).name}`);
  });
  window.addEventListener('chrono:ready', () => apply(current()));

  window.ChronoIcons = { ICONS, DEFAULT, apply, png, url, byId };
})();
