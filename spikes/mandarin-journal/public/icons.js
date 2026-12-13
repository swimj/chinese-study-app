// Line drawings inherit the ink of their labelled control.
const ICONS = {
  quote: 'M10 5H4v8h4c0 3-1 4-4 6m16-14h-6v8h4c0 3-1 4-4 6',
  question: 'M4 4h16v13h-9l-5 4v-4H4zM10 8a2 2 0 1 1 3 1.7c-.9.5-1 1-1 1.8M12 14h.01',
  image: 'M3 5h18v14H3zM3 17l6-6 4 4 3-3 5 5M16.5 8.5a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  read: 'M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zm0 0v14',
  talk: 'M4 4h13v10H9l-4 3v-3H3V5zm15 4h2v11h-2v3l-4-3h-5v-2',
  practice: 'm4 17-1 4 4-1L20 7l-3-3zM14 7l3 3',
  scrapbook: 'M6 3h14v18H6zM3 7h5m-5 5h5m-5 5h5m4-9 5 1-1 5-5-1z',
  bookmark: 'M6 3h12v18l-6-4-6 4z',
  resume: 'M11 3h8v13l-4-3-4 3zM3 16h5m-3-3 3 3-3 3',
  ask: 'M4 5h16v11H9l-5 4z',
  flag: 'M5 21V4m0 0c2.5-1.5 4.5-1.5 7 0s4.5 1.5 7 0v8c-2.5 1.5-4.5 1.5-7 0s-4.5-1.5-7 0',
};

export function withIcon(el, name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  el.prepend(svg);
  return el;
}
