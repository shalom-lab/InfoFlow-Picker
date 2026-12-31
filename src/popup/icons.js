// Static line icons, rendered locally so the extension works offline.
const paths = {
  picker: 'M4 6V4h16v2 M12 4v16 M8 20h8 M4 10v5 M20 10v5',
  settings: 'M9 3l.6-1h4.8l.6 2 2 1.2 2-.5 2.4 4.2-1.5 1.6v3l1.5 1.6-2.4 4.2-2-.5-2 1.2-.6 2H9.6L9 20l-2-1.2-2 .5-2.4-4.2 1.5-1.6v-3L2.6 8.9 5 4.7l2 .5L9 4Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  github: 'M9 22v-3c-5 1.5-4-2-7-3m13 6v-4c0-1-.4-1.7-1-2 4-.5 7-2 7-7 0-1.5-.5-2.9-1.5-4 .4-1 .4-2 0-3-1.5 0-3 1-4 1.5a12 12 0 0 0-7 0c-1-.5-2.5-1.5-4-1.5-.4 1-.4 2 0 3-1 1.1-1.5 2.5-1.5 4 0 5 3 6.5 7 7-.6.3-1 1-1 2v1',
  back: 'M20 12H4m7-7-7 7 7 7',
  link: 'M10 7H7a5 5 0 0 0 0 10h3m4 0h3a5 5 0 0 0 0-10h-3 M8 12h8',
  edit: 'M4 16 17 3l4 4L8 20l-5 1Z M14 6l4 4',
  paste: 'M9 4H5v18h14V4h-4 M9 2h6v5H9Z M9 12h6m-6 4h4',
  addImage: 'M12 4H3v17h17v-9 M3 17l5-5 4 4 3-3 5 5 M18 2v7m-3.5-3.5h7 M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  pasteImage: 'M9 4H4v17h16V4h-5 M9 2h6v5H9Z M4 18l5-5 3 3 3-3 5 5',
  note: 'M13 3H4v18h16V11 M10 12l9-9 2 2-9 9-3 1Z M8 18h7',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  save: 'M5 4q0-2 2-2h10q2 0 2 2v18l-7-5-7 5Z',
  copy: 'M8 8h13v13H8Z M4 16H3V3h13v1',
  close: 'M6 6l12 12M6 18 18 6',
  zoom: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6 M7 10h6 M10 7v6',
  star: 'M12 2l3 6.5 7 .8-5.2 5 1.4 7L12 18l-6.2 3.3 1.4-7L2 9.3l7-.8Z',
};
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
export function renderIcons() {
  for (const el of document.querySelectorAll('[data-icon]')) el.append(icon(el.dataset.icon));
}
