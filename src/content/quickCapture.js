import browser from 'webextension-polyfill';

let panel;
let captureButton;
let enabled = false;
export const isPickerEnabled = () => enabled;
let toasts;

function mount() {
  if (panel?.isConnected) return;
  panel = document.createElement('div');
  panel.style.cssText = 'all:initial!important; position:fixed!important; inset:0!important; pointer-events:none!important; z-index:2147483647!important';
  const root = panel.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    button, .notice { pointer-events:auto; font: 500 14px/20px system-ui,sans-serif;
      background:#182638; color:white; border:0; border-radius:7px; padding:8px 12px;
      box-shadow:0 3px 14px #0f172a29; }
    button { cursor:pointer; }
    button:hover { background:#255ba9; }
    button[hidden] { display:none; }
    .clip { position:absolute; padding:5px 8px; background:#1d4ed8; }
    .stack { position:absolute; bottom:24px; left:50%; transform:translateX(-50%);
      display:grid; justify-items:center; gap:6px; max-width:90vw; }
    .notice { display:flex; align-items:center; gap:12px; overflow-wrap:anywhere; }
    .notice button { padding:0; color:#9cdcff; background:transparent; box-shadow:none; white-space:nowrap; }
    .notice button:hover { text-decoration:underline; }
  `;
  captureButton = document.createElement('button');
  captureButton.className = 'clip';
  captureButton.hidden = true;
  captureButton.textContent = '✦';
  captureButton.onmousedown = (event) => event.preventDefault();
  captureButton.onclick = (event) => {
    if (!event.isTrusted) return;
    const text = window.getSelection()?.toString().trim();
    captureButton.hidden = true;
    if (text) browser.runtime.sendMessage({ type: 'QUICK_SELECTION', text }).catch(console.error);
  };
  toasts = document.createElement('div');
  toasts.className = 'stack';
  toasts.setAttribute('role', 'status');
  root.append(style, captureButton, toasts);
  document.documentElement.append(panel);
}

function showPicker() {
  const selection = window.getSelection();
  captureButton.hidden = true;
  if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) return;
  captureButton.style.left = Math.max(4, Math.min(rect.right + 4, innerWidth - 40)) + 'px';
  captureButton.style.top = Math.max(4, rect.bottom + 40 < innerHeight ? rect.bottom + 5 : rect.top - 36) + 'px';
  captureButton.hidden = false;
}

function hidePicker() {
  captureButton.hidden = true;
}

export function togglePicker(label) {
  mount();
  enabled = !enabled;
  captureButton.title = label;
  captureButton.setAttribute('aria-label', label);
  const listen = enabled ? 'addEventListener' : 'removeEventListener';
  document[listen]('selectionchange', showPicker);
  document[listen]('scroll', hidePicker, true);
  window[listen]('resize', hidePicker);
  if (enabled) showPicker();
  else hidePicker();
  return enabled;
}

export function showQuickResult(message) {
  mount();
  const notice = document.createElement('div');
  notice.className = 'notice';
  notice.textContent = message.text;
  toasts.append(notice);
  const duration = message.id ? Math.max(0, message.until - Date.now()) : 3000;
  const timer = setTimeout(() => notice.remove(), duration);
  if (!message.id) return;
  const undo = document.createElement('button');
  undo.textContent = message.undo;
  undo.onclick = async (event) => {
    if (!event.isTrusted) return;
    clearTimeout(timer);
    undo.disabled = true;
    const removed = await browser.runtime.sendMessage({ type: 'UNDO_QUICK', id: message.id }).catch(() => false);
    notice.textContent = removed ? message.undone : message.expired;
    setTimeout(() => notice.remove(), 1800);
  };
  notice.append(undo);
}
