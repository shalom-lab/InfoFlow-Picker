import { mountSettings } from '../options/settings.js';
import { editImages, hasDraft, isRecentDuplicate, repositoryUrl } from '../utils/capture.js';
import { icon, renderIcons } from './icons.js';
import './index.css';
import { getSyncImage } from '../utils/syncImages.js';
import { buildImagePayloadFromItem, persistImagesForSave } from '../utils/imagePayload.js';
import browser from 'webextension-polyfill';
import { getSettings, DEFAULT_CATEGORIES } from '../utils/storage.js';
import {
  clearSaveDraft,
  getPendingCapture,
  getSaveDraft,
  mergePendingIntoDraft,
  setSaveDraft,
  clearPendingCapture,
  normalizeDraftImageList,
  applyMergedImagesToDraft,
} from '../utils/draft.js';
import {
  createDraftImageId,
  hydrateDraftImageSlots,
  syncPickedImagesToIdb,
} from '../utils/draftImages.js';
import { t } from '../i18n/index.js';
import { sendToContentScript } from '../utils/injectContent.js';

const contentEl = document.getElementById('content');
const contentPasteBtn = document.getElementById('content-paste-btn');
const sourceUrlEl = document.getElementById('source-url');
const categoryEl = document.getElementById('category');
const notesEl = document.getElementById('notes');
const saveBtn = document.getElementById('save-btn');
const statusEl = document.getElementById('status');
const optionsBtn = document.getElementById('options-btn');
const imageInput = document.getElementById('image-input');
const imageSelectBtn = document.getElementById('image-select-btn');
const imagePasteBtn = document.getElementById('image-paste-btn');
const imagePreviewContainer = document.getElementById('image-preview-container');
const imagePreview = document.getElementById('image-preview');
const skipCompressionEl = document.getElementById('skip-image-compression');
const imageRemoveBtn = document.getElementById('image-remove-btn');
const imageGroupPanel = document.getElementById('image-group-panel');
const imageGroupHint = document.getElementById('image-group-hint');
const imageGroupGrid = document.getElementById('image-group-grid');
const imageGroupSelectAllBtn = document.getElementById('image-group-select-all');
const imageGroupSelectCurrentBtn = document.getElementById('image-group-select-current');
const imageLightbox = document.getElementById('image-lightbox');
const imageLightboxImg = document.getElementById('image-lightbox-img');
const imageLightboxClose = document.getElementById('image-lightbox-close');
const imageLightboxPrev = document.getElementById('image-lightbox-prev');
const imageLightboxNext = document.getElementById('image-lightbox-next');
const imageLightboxCounter = document.getElementById('image-lightbox-counter');
const retrySyncBtn = document.getElementById('retry-sync-btn');
const syncQueuePanel = document.getElementById('sync-queue-panel');
const syncQueueToggle = document.getElementById('sync-queue-toggle');
const syncQueueList = document.getElementById('sync-queue-list');

// 视图元素
const saveView = document.getElementById('save-view');
const settingsView = document.getElementById('settings-view');

const $ = id => document.getElementById(id);
const tr = key => t(currentLanguage, key);
let target;
let currentTab;
let draftWrites = Promise.resolve();
let storedImageIds = null;
let activeSelection = '';
let activeSettings;
let currentLanguage = 'zh';
let saving = false;
let isSettingsView = false;
let statusState = { key: 'statusIdle', tone: 'muted' };
let currentImageFile = null; // 存储图片文件对象或URL
let currentImageUrl = null; // 存储图片URL（用于预览）
/** @type {{ images: Array<{url: string, base64?: string, type?: string, arrayBuffer?: number[]}>, clickedIndex: number, selected: Set<number> } | null} */
let imageGroupState = null;
let persistDraftTimer = null;
let syncQueueExpanded = false;
let lastSyncSummary = null;
/** @type {string[]} */
let lightboxSources = [];
let lightboxIndex = 0;
/** @type {string[]} */
let syncQueueObjectUrls = [];
/** @type {Map<string, string[]>} */
let syncQueuePreviewMap = new Map();
/** Serialize select/paste append so concurrent pastes cannot drop earlier images. */
let imageAppendChain = Promise.resolve();

init().catch(error => {
  console.error('Could not open picker', error);
  setStatus('draftError', 'error');
});

async function init() {
  renderIcons();
  saveView.inert = true;
  const [settings, tabs] = await Promise.all([getSettings(), browser.tabs.query({ active: true, currentWindow: true })]);
  activeSettings = settings;
  currentTab = tabs[0];
  mountSettings(settings, language => {
    currentLanguage = language;
    applyTranslations();
  }, updated => {
    activeSettings = updated;
    configure(updated);
    toggleView();
    notify('settingsSaved');
  });
  configure(settings);
  clearImageState();
  try {
    await loadSavedFormState();
  } catch (error) {
    console.error('Could not restore draft', error);
    notify('draftError');
  }
  updateFields();
  saveView.inert = false;
  browser.tabs.sendMessage(currentTab?.id, { type: 'PICKER_STATUS' })
    .then(result => $('picker-btn').setAttribute('aria-pressed', Boolean(result?.enabled))).catch(() => {});
  browser.runtime.onMessage.addListener((message) => {
    if (message?.type !== 'QUEUE_CHANGED') return;
    refreshSyncStatus().catch((err) => console.error('Sync status refresh failed:', err));
  });

  browser.runtime.sendMessage({ type: 'KICK_SYNC' }).catch(console.error);
  refreshSyncStatus();
  document.getElementById('picker-btn').addEventListener('click', async () => {
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      const { enabled } = await sendToContentScript(tab.id, {
        type: 'TOGGLE_PICKER', label: t(currentLanguage, 'quickButton'),
      });
      await browser.tabs.sendMessage(tab.id, {
        type: 'QUICK_RESULT', text: t(currentLanguage, enabled ? 'pickerOn' : 'pickerOff'),
      });
      window.close();
    } catch {
      setStatus('pickerUnsupported', 'error');
    }
  });
  optionsBtn.addEventListener('click', toggleView);
  saveBtn.addEventListener('click', handleSave);

  retrySyncBtn?.addEventListener('click', handleRetrySync);
  syncQueueToggle?.addEventListener('click', handleSyncQueueToggle);
  syncQueueList?.addEventListener('click', handleSyncQueueListClick);
  contentPasteBtn?.addEventListener('click', handlePasteContentClick);
  imageSelectBtn.addEventListener('click', () => imageInput.click());
  imagePasteBtn?.addEventListener('click', handlePasteImageClick);
  imageInput.addEventListener('change', handleImageSelect);
  imageRemoveBtn.addEventListener('click', handleImageRemove);
  imagePreview.parentElement.addEventListener('click', () => {
    if (currentImageUrl) openLightbox([currentImageUrl], 0);
  });
  imageGroupSelectAllBtn.addEventListener('click', handleImageGroupSelectAll);
  imageGroupSelectCurrentBtn.addEventListener('click', handleImageGroupSelectCurrentOnly);
  imageLightboxClose?.addEventListener('click', closeLightbox);
  imageLightboxPrev?.addEventListener('click', (event) => {
    event.stopPropagation();
    stepLightbox(-1);
  });
  imageLightboxNext?.addEventListener('click', (event) => {
    event.stopPropagation();
    stepLightbox(1);
  });
  imageLightbox?.addEventListener('click', (event) => {
    if (event.target === imageLightbox) closeLightbox();
  });
  document.addEventListener('paste', handleDocumentPaste);
  document.addEventListener('keydown', handleLightboxKeydown);
  contentEl.addEventListener('input', schedulePersistDraft);
  notesEl.addEventListener('input', schedulePersistDraft);
  sourceUrlEl.addEventListener('input', schedulePersistDraft);
  categoryEl.addEventListener('change', () => {
    renderCategories();
    schedulePersistDraft();
  });
  $('edit-source').onclick = () => toggleField(sourceUrlEl, $('edit-source'));
  sourceUrlEl.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) toggleField(sourceUrlEl, $('edit-source'));
  };
  $('notes-btn').onclick = () => toggleField(notesEl, $('notes-btn'));
  $('more').onclick = () => {
    toggleField($('category-search'), $('more'));
    if (!$('category-search').hidden) $('filter').focus();
  };
  $('filter').oninput = renderCategories;
  $('filter').onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && !event.ctrlKey && !event.metaKey)
      $('matches').querySelector('button')?.click();
  };
  $('use-selection').onclick = () => replaceDraft(activeSelection);
  $('clear-draft').onclick = () => replaceDraft('');
  document.addEventListener('keydown', event => {
    if (event.isComposing || $('confirm').open || imageLightbox.classList.contains('open')) return;
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!event.repeat) isSettingsView ? settingsView.requestSubmit() : handleSave();
    }
  });
  window.addEventListener('pagehide', () => {
    if (persistDraftTimer && !saving) persistDraftNow().catch(console.error);
  });
}

function toggleField(field, button) {
  field.hidden = !field.hidden;
  button.setAttribute('aria-expanded', !field.hidden);
  if (!field.hidden) field.focus();
}

function toggleView() {
  isSettingsView = !isSettingsView;
  saveView.hidden = isSettingsView;
  settingsView.hidden = !isSettingsView;
  $('picker-btn').hidden = isSettingsView;
  optionsBtn.firstElementChild.hidden = isSettingsView;
  optionsBtn.lastElementChild.hidden = !isSettingsView;
  currentLanguage = isSettingsView ? $('language').value : activeSettings.language;
  applyTranslations();
  window.scrollTo(0, 0);
}

function configure(settings) {
  target = settings.github;
  const configured = Boolean(target.token && target.owner && target.repo);
  saveBtn.querySelector('span').dataset.text = configured ? 'saveButton' : 'configure';
  saveBtn.querySelector('span').textContent = tr(configured ? 'saveButton' : 'configure');
  const link = repositoryUrl(target);
  $('repo').hidden = !link;
  if (link) {
    $('repo').href = link;
    tip($('repo'), tr('openRepo') + ' · ' + target.owner + '/' + target.repo);
  } else $('repo').removeAttribute('href');
  populateCategories(settings.categories.length ? settings.categories : DEFAULT_CATEGORIES);
  updateFields();
}

function tip(node, label) {
  node.title = label;
  node.setAttribute('aria-label', label);
}

function applyTranslations() {
  document.documentElement.lang = currentLanguage;
  $('title').textContent = isSettingsView ? tr('optionsTitle') : 'InfoFlow';
  tip(optionsBtn, tr(isSettingsView ? 'back' : 'settings'));
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = tr(node.dataset.text);
  for (const node of document.querySelectorAll('[data-tip]')) tip(node, tr(node.dataset.tip));
  contentEl.placeholder = tr('contentHint');
  notesEl.placeholder = tr('notesLabel');
  $('filter').placeholder = tr('findCategory');
  tip(imageLightboxClose, tr('imageLightboxClose'));
  tip(imageLightboxPrev, tr('previous'));
  tip(imageLightboxNext, tr('next'));
  applyStatus(statusEl, statusState.key, statusState.tone, statusState.vars);
  if (target && !isSettingsView) {
    updateFields();
    if (imageGroupState) renderImageGroup();
    refreshSyncStatus();
  }
}

function ask(key, action) {
  const modal = $('confirm');
  if (modal.open) return Promise.resolve(false);
  modal.querySelector('p').textContent = tr(key);
  modal.querySelector('.primary').textContent = tr(action);
  modal.returnValue = '';
  modal.showModal();
  return new Promise(resolve => {
    modal.onclose = () => resolve(modal.returnValue === 'yes');
  });
}

function notify(key, duration = 2500, action) {
  const toast = document.createElement('div');
  toast.className = 'notice';
  toast.textContent = tr(key);
  if (action) {
    const button = document.createElement('button');
    button.textContent = tr('quickUndo');
    button.onclick = () => { toast.remove(); action().catch(() => notify('quickExpired')); };
    toast.append(button);
  }
  $('notices').append(toast);
  setTimeout(() => toast.remove(), duration);
}

function updateFields() {
  const url = sourceUrlEl.value.trim();
  $('clear-draft').hidden = !contentEl.value && !notesEl.value && !imageGroupState;
  $('edit-source').querySelector('span').textContent = url.replace(/^https?:[/][/]/i, '') || tr('sourceUrlLabel');
  tip($('edit-source'), url || tr('sourceUrlLabel'));
  $('count').textContent = tFmt('count', {n: Array.from(contentEl.value).length});
  $('image-options').hidden = !imageGroupState;
  skipCompressionEl.parentElement.hidden = !imageGroupState?.images.some(img => img.localImage);
  $('duplicate').hidden = !isRecentDuplicate(lastSyncSummary?.items || [],
    {content: contentEl.value, url}, target);
  $('use-selection').hidden = !activeSelection;
}

function populateCategories(categories) {
  const previous = categoryEl.value;
  categoryEl.replaceChildren(...[...new Set(categories)].map(name => new Option(name, name)));
  if (categories.includes(previous)) categoryEl.value = previous;
  renderCategories();
}

function renderCategories() {
  const list = Array.from(categoryEl.options, option => option.value);
  const long = list.some(name => name.length > 14);
  const colors = ['#7863e4','#10a582','#e39933','#4685be','#ad628e'];
  categoryEl.hidden = !long;
  $('chips').hidden = long;
  $('more').hidden = list.length <= 3;
  if ($('more').hidden) {
    $('category-search').hidden = true;
    $('more').setAttribute('aria-expanded', 'false');
  }
  const make = name => {
    const btn = document.createElement('button');
    const label = document.createElement('span');
    label.textContent = name;
    btn.append(label);
    btn.title = name;
    btn.style.setProperty('--dot', colors[list.indexOf(name) % colors.length]);
    btn.setAttribute('aria-pressed', name === categoryEl.value);
    btn.onclick = () => {
      categoryEl.value = name;
      $('category-search').hidden = true;
      $('more').setAttribute('aria-expanded', 'false');
      $('filter').value = '';
      categoryEl.dispatchEvent(new Event('change'));
    };
    return btn;
  };
  const quick = list.slice(0, 3);
  if (!quick.includes(categoryEl.value) && categoryEl.value) quick[2] = categoryEl.value;
  $('chips').replaceChildren(...quick.map(make));
  const query = $('filter').value.trim().toLowerCase();
  const matches = list.filter(name => name.toLowerCase().includes(query));
  $('matches').replaceChildren(...matches.map(make));
  if (!matches.length) $('matches').textContent = tr('noCategory');
}

function tFmt(key, vars) {
  let text = t(currentLanguage, key);
  Object.entries(vars).forEach(([k, v]) => {
    text = text.replace(`{${k}}`, String(v));
  });
  return text;
}

function clearImageState() {
  if (currentImageUrl && currentImageUrl.startsWith('blob:')) {
    URL.revokeObjectURL(currentImageUrl);
  }
  currentImageFile = null;
  currentImageUrl = null;
  imageGroupState = null;
  imagePreviewContainer.style.display = 'none';
  imageGroupPanel.style.display = 'none';
  imageGroupGrid.innerHTML = '';
  if (imageRemoveBtn) imageRemoveBtn.style.display = 'none';
  imageInput.value = '';
}

async function loadSavedFormState() {
  const [pending, existingDraft] = await Promise.all([
    getPendingCapture(),
    getSaveDraft(),
  ]);

  // A selection may seed a new draft. Never silently mix it with an older source.
  let draft = existingDraft;
  activeSelection = pending ? '' : await readSelectionFromActiveTab(currentTab);
  if (pending) {
    const conflict = hasDraft(draft) && (pending.url !== draft.url ||
      (pending.content && pending.content !== draft.content));
    if (conflict) applyDraftToForm(draft);
    if (!conflict || await ask('confirmReplace', 'replace')) {
      draft = mergePendingIntoDraft(pending, conflict ? null : draft);
      if (draft.__mergedImagesForSync) {
        await syncPickedImagesToIdb(draft.__mergedImagesForSync);
        delete draft.__mergedImagesForSync;
      }
      await setSaveDraft(draft);
    }
    await clearPendingCapture();
  }
  if (hasDraft(draft)) {
    applyDraftToForm(draft);
    if (activeSelection === contentEl.value.trim() && draft.url === currentTab?.url) activeSelection = '';
    await applyDraftImages(draft);
    if (draft.imageItems?.length && !draft.imageItems.some(item => item.base64)) {
      storedImageIds = draft.imageItems.map(item => item.id);
    }
  } else {
    if (draft?.category && [...categoryEl.options].some(o => o.value === draft.category))
      categoryEl.value = draft.category;
    sourceUrlEl.value = currentTab?.url || '';
    contentEl.value = activeSelection;
    if (activeSelection) {
      activeSelection = '';
      await persistDraftNow();
    }
  }
  renderCategories();
}

async function readSelectionFromActiveTab(tab) {
  if (!tab?.id || !tab.url) return '';

  if (
    tab.url.startsWith('chrome://') ||
    tab.url.startsWith('edge://') ||
    tab.url.startsWith('about:') ||
    tab.url.startsWith('moz-extension://') ||
    tab.url.startsWith('chrome-extension://')
  ) {
    return '';
  }

  try {
    const response = await sendToContentScript(tab.id, {
      type: 'GET_SELECTION',
    });
    return (response?.text ?? '').trim();
  } catch {
    return '';
  }
}

async function handlePasteContentClick() {
  try {
    if (!navigator.clipboard?.readText) {
      setStatus('clipboardTextPasteFailed', 'error');
      return;
    }
    const clip = (await navigator.clipboard.readText())?.trim() || '';
    if (!clip) {
      setStatus('clipboardNoText', 'error');
      return;
    }
    contentEl.setRangeText(clip, contentEl.selectionStart, contentEl.selectionEnd, 'end');
    contentEl.focus();
    contentEl.dispatchEvent(new Event('input', { bubbles: true }));
    await persistDraftNow();
    setStatus('clipboardTextPasteSuccess', 'success');
  } catch (error) {
    console.error('Clipboard text paste failed:', error);
    setStatus('clipboardTextPasteFailed', 'error');
  }
}

function applyDraftToForm(draft) {
  contentEl.value = draft.content ?? '';
  notesEl.value = draft.notes ?? '';
  sourceUrlEl.value = draft.url ?? '';
  notesEl.hidden = !notesEl.value;
  $('notes-btn').setAttribute('aria-expanded', !notesEl.hidden);
  if (draft.category && [...categoryEl.options].some(o => o.value === draft.category)) {
    categoryEl.value = draft.category;
  }

  clearImageState();
  // Image restore is async (IndexedDB); caller awaits applyDraftImages(draft).
}

async function applyDraftImages(draft) {
  const slots = normalizeDraftImageList(draft);
  if (!slots.length) return;

  const images = await hydrateDraftImageSlots(slots);
  if (!images.length) return;

  const selectedIndices = images.flatMap((item, i) =>
    !draft.imageGroupSelected?.length || draft.imageGroupSelected.includes(item.index) ? [i] : []);
  const primary = draft.clickedImageIndex ?? draft.imageGroup?.clickedIndex ?? 0;
  const clickedIndex = images.findIndex(item => item.index === primary);

  if (images.length === 1) {
    const only = images[0];
    imageGroupState = {
      images: [{ ...only, index: 0 }],
      clickedIndex: 0,
      selected: new Set([0]),
    };
    currentImageFile = only.base64
      ? { base64: only.base64, type: only.type || 'image/png', id: only.id }
      : only.url;
    currentImageUrl = only.base64
      ? `data:${only.type || 'image/png'};base64,${only.base64}`
      : only.url;
    showSingleImagePreview(currentImageUrl);
    return;
  }

  imageGroupState = {
    images: images.map((item, index) => ({ ...item, index })),
    clickedIndex: selectedIndices.includes(clickedIndex) ? clickedIndex : selectedIndices[0] ?? 0,
    selected: new Set(selectedIndices.length ? selectedIndices : images.map((_, index) => index)),
  };
  renderImageGroup();
  syncCurrentImageFromGroup();
}

function collectDraftFromForm() {
  const draft = {
    content: contentEl.value,
    notes: notesEl.value,
    url: sourceUrlEl.value.trim(),
    category: categoryEl.value,
    imageUrl: null,
    imageData: null,
    imageId: null,
    imageItems: null,
    imageGroup: null,
    imageGroupSelected: null,
    clickedImageIndex: 0,
  };

  const images = getCurrentPickedImages();
  if (!images.length) {
    return draft;
  }

  const clickedIndex = imageGroupState
    ? imageGroupState.clickedIndex
    : 0;
  const selected = imageGroupState
    ? [...imageGroupState.selected].sort((a, b) => a - b)
    : images.map((_, index) => index);

  applyMergedImagesToDraft(draft, images, clickedIndex);
  draft.imageGroupSelected = selected;
  return draft;
}

function getCurrentPickedImages() {
  if (imageGroupState?.images?.length) {
    return imageGroupState.images.map((item, index) => ({ ...item, index }));
  }
  const single = snapshotCurrentAsGroupItem();
  return single ? [single] : [];
}

function schedulePersistDraft() {
  updateFields();
  if (persistDraftTimer) {
    clearTimeout(persistDraftTimer);
  }
  persistDraftTimer = setTimeout(async () => {
    persistDraftTimer = null;
    try {
      await persistDraftNow();
    } catch (error) {
      console.error('Failed to persist draft:', error);
      notify('draftError');
    }
  }, 300);
}

async function persistDraftNow() {
  if (persistDraftTimer) {
    clearTimeout(persistDraftTimer);
    persistDraftTimer = null;
  }
  const draft = collectDraftFromForm();
  const images = getCurrentPickedImages();
  draftWrites = draftWrites.catch(() => {}).then(async () => {
    // Image bytes never change for an existing id. Edits to text and selection only need metadata.
    if (storedImageIds?.length !== images.length || images.some((img, i) => img.id !== storedImageIds[i])) {
      storedImageIds = await syncPickedImagesToIdb(images);
    }
    await setSaveDraft(draft);
  });
  return draftWrites;
}

function showSingleImagePreview(src) {
  updateFields();
  imageGroupPanel.style.display = 'none';
  // Keep imageGroupState when present — clearing it caused paste #3 to drop paste #1.
  let previewErrorHandled = false;
  imagePreview.onerror = () => {
    if (!previewErrorHandled) {
      previewErrorHandled = true;
      console.log('Image preview failed (CORS), but save will work via background fetch');
    }
  };
  imagePreview.onload = () => {};
  imagePreview.src = src;
  imagePreviewContainer.style.display = 'block';
  if (imageRemoveBtn) imageRemoveBtn.style.display = 'flex';
}

let draggedIndex = null;

function imageButton(name, label, action) {
  const button = document.createElement('button');
  button.append(icon(name));
  tip(button, tr(label));
  button.onclick = action;
  return button;
}

function renderImageGroup() {
  if (!imageGroupState) return;
  updateFields();
  imagePreviewContainer.style.display = 'none';
  imageGroupPanel.style.display = 'block';
  imageRemoveBtn.style.display = 'flex';
  imageGroupGrid.replaceChildren();
  const group = imageGroupState;
  group.images.forEach((item, index) => {
    const cell = document.createElement('div');
    cell.className = 'image-cell';
    const toggle = document.createElement('button');
    toggle.className = 'image-group-item';
    toggle.classList.toggle('selected', group.selected.has(index));
    toggle.setAttribute('aria-pressed', group.selected.has(index));
    tip(toggle, tFmt('imageToggle', { n: index + 1 }));
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = item.base64 ? 'data:' + (item.type || 'image/png') + ';base64,' + item.base64 : item.url;
    toggle.append(img);
    toggle.onclick = () => toggleImageGroupSelection(index);
    const zoom = () => openLightbox(getPreviewSourcesFromGroup(), index);
    toggle.oncontextmenu = event => { event.preventDefault(); zoom(); };
    toggle.draggable = true;
    toggle.ondragstart = event => {
      draggedIndex = index;
      event.dataTransfer.setData('application/x-infoflow-index', String(index));
      event.dataTransfer.effectAllowed = 'move';
    };
    toggle.ondragend = () => { draggedIndex = null; };
    cell.ondragover = event => {
      if (draggedIndex == null) return;
      event.preventDefault();
      cell.classList.add('drop');
    };
    cell.ondragleave = () => cell.classList.remove('drop');
    cell.ondrop = event => {
      event.preventDefault();
      if (draggedIndex == null) return;
      imageGroupState = editImages(group, draggedIndex, index);
      draggedIndex = null;
      refreshImages();
    };
    const actions = document.createElement('div');
    actions.className = 'row';
    const primary = index === group.clickedIndex;
    const star = imageButton('star', primary ? 'primarySelected' : 'primary', () => {
      group.selected.add(index);
      group.clickedIndex = index;
      refreshImages();
    });
    star.setAttribute('aria-pressed', primary);
    actions.append(star, imageButton('zoom', 'imagePreviewLabel', zoom),
      imageButton('close', 'removeOne', async () => {
        if (!await ask('confirmRemove','removeOne')) return;
        imageGroupState = editImages(group, index);
        refreshImages();
      }));
    cell.append(toggle, actions);
    imageGroupGrid.append(cell);
  });
  updateImageGroupHint();
}

function refreshImages() {
  const group = imageGroupState;
  if (!group.selected.has(group.clickedIndex)) group.clickedIndex = Math.min(...group.selected);
  syncCurrentImageFromGroup();
  if (group.images.length === 1) showSingleImagePreview(currentImageUrl);
  else renderImageGroup();
  schedulePersistDraft();
}

function getPreviewSourcesFromGroup() {
  if (!imageGroupState) return [];
  return imageGroupState.images.map((item) => {
    if (item.base64) {
      return `data:${item.type || 'image/png'};base64,${item.base64}`;
    }
    return item.url;
  }).filter(Boolean);
}

function updateImageGroupHint() {
  if (!imageGroupState) return;
  imageGroupHint.textContent = tFmt('imageGroupHint', {
    total: imageGroupState.images.length,
    selected: imageGroupState.selected.size,
  });
}

function toggleImageGroupSelection(index) {
  if (!imageGroupState) return;
  if (imageGroupState.selected.has(index)) {
    if (imageGroupState.selected.size <= 1) {
      return;
    }
    imageGroupState.selected.delete(index);
  } else {
    imageGroupState.selected.add(index);
  }
  refreshImages();
}

function handleImageGroupSelectAll() {
  if (!imageGroupState) return;
  imageGroupState.selected = new Set(
    imageGroupState.images.map((_, index) => index),
  );
  refreshImages();
}

function handleImageGroupSelectCurrentOnly() {
  if (!imageGroupState) return;
  imageGroupState.selected = new Set([imageGroupState.clickedIndex]);
  refreshImages();
}

function syncCurrentImageFromGroup() {
  if (!imageGroupState || imageGroupState.selected.size === 0) {
    currentImageFile = null;
    currentImageUrl = null;
    return;
  }
  const primaryIndex = imageGroupState.selected.has(imageGroupState.clickedIndex)
    ? imageGroupState.clickedIndex
    : [...imageGroupState.selected].sort((a, b) => a - b)[0];
  const item = imageGroupState.images[primaryIndex];
  if (item.base64) {
    currentImageFile = {
      id: item.id,
      base64: item.base64,
      type: item.type || 'image/png',
      arrayBuffer: item.arrayBuffer,
    };
    currentImageUrl = `data:${item.type || 'image/png'};base64,${item.base64}`;
  } else {
    currentImageFile = item.url;
    currentImageUrl = item.url;
  }
}

function getImagesPayloadForSave() {
  if (!imageGroupState) {
    if (!currentImageFile) return { images: [], primaryIndex: 0 };
    if (typeof currentImageFile === 'string') {
      return { images: [{ url: currentImageFile }], primaryIndex: 0 };
    }
    if (currentImageFile.base64) {
      return {
        images: [buildImagePayloadFromItem(currentImageFile)],
        primaryIndex: 0,
      };
    }
    if (currentImageFile.arrayBuffer) {
      const arr = Array.isArray(currentImageFile.arrayBuffer)
        ? currentImageFile.arrayBuffer
        : Array.from(new Uint8Array(currentImageFile.arrayBuffer));
      return {
        images: [buildImagePayloadFromItem({ arrayBuffer: arr, type: currentImageFile.type })],
        primaryIndex: 0,
      };
    }
    return { images: [], primaryIndex: 0 };
  }

  const selectedIndices = [...imageGroupState.selected].sort((a, b) => a - b);
  const images = selectedIndices.map((index) =>
    buildImagePayloadFromItem(imageGroupState.images[index]),
  );
  const primaryIndex = selectedIndices.indexOf(imageGroupState.clickedIndex);
  return {
    images,
    primaryIndex: primaryIndex >= 0 ? primaryIndex : 0,
  };
}

function handleImageSelect(event) {
  const files = [...(event.target.files || [])].filter((file) =>
    file.type.startsWith('image/'),
  );
  imageInput.value = '';
  if (!files.length) {
    setStatus('invalidImage', 'error');
    return;
  }

  // Append to remembered images (select / paste / right-click share one list).
  appendImagesFromBlobs(files, { announce: false }).catch((error) => {
    console.error('Failed to process selected images:', error);
    setStatus('invalidImage', 'error');
  });
}

async function handleImageRemove() {
  if (!await ask('confirmClear', 'removeImageButton')) return;
  clearImageState();
  updateFields();
  await persistDraftNow().catch(() => notify('draftError'));
}

/** Keep originals in the draft so this session's switch can be changed anytime. */
async function processBlobToImageItem(blob) {
  const base64 = uint8ToBase64(new Uint8Array(await blob.arrayBuffer()));
  const type = blob.type || 'image/png';
  return { url: `data:${type};base64,${base64}`, base64, type, localImage: true };
}

function uint8ToBase64(uint8Array) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < uint8Array.length; i += chunk) {
    binary += String.fromCharCode(...uint8Array.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function snapshotCurrentAsGroupItem() {
  if (imageGroupState?.images?.length) return null;
  if (!currentImageFile) return null;
  if (typeof currentImageFile === 'string') {
    return { id: createDraftImageId(), url: currentImageFile, index: 0 };
  }
  if (currentImageFile.base64) {
    return {
      id: currentImageFile.id || createDraftImageId(),
      url: currentImageUrl || `data:${currentImageFile.type || 'image/png'};base64,${currentImageFile.base64}`,
      base64: currentImageFile.base64,
      type: currentImageFile.type || 'image/png',
      arrayBuffer: currentImageFile.arrayBuffer,
      index: 0,
    };
  }
  if (currentImageFile.arrayBuffer) {
    const arr = Array.isArray(currentImageFile.arrayBuffer)
      ? currentImageFile.arrayBuffer
      : Array.from(new Uint8Array(currentImageFile.arrayBuffer));
    const base64 = uint8ToBase64(new Uint8Array(arr));
    return {
      id: currentImageFile.id || createDraftImageId(),
      url: currentImageUrl || `data:image/png;base64,${base64}`,
      base64,
      type: currentImageFile.type || 'image/png',
      arrayBuffer: arr,
      index: 0,
    };
  }
  return null;
}

function applyLocalImageItems(items, { append = true } = {}) {
  if (!items.length) return;

  const stamped = items.map((item) => ({
    ...item,
    id: item.id || createDraftImageId(),
  }));

  let nextImages = [];
  let clickedIndex = 0;

  if (append) {
    const existing = imageGroupState?.images?.length
      ? imageGroupState.images.map((item, index) => ({ ...item, index }))
      : (() => {
          const single = snapshotCurrentAsGroupItem();
          return single ? [single] : [];
        })();
    clickedIndex = imageGroupState?.clickedIndex ?? 0;
    nextImages = [
      ...existing,
      ...stamped.map((item, offset) => ({ ...item, index: existing.length + offset })),
    ];
  } else {
    nextImages = stamped.map((item, index) => ({ ...item, index }));
    clickedIndex = 0;
  }

  if (currentImageUrl && currentImageUrl.startsWith('blob:')) {
    URL.revokeObjectURL(currentImageUrl);
  }

  // Always keep imageGroupState so later pastes append to the full remembered list.
  imageGroupState = {
    images: nextImages.map((item, index) => ({
      ...item,
      index,
      id: item.id || createDraftImageId(),
      url: item.url
        || (item.base64 ? `data:${item.type || 'image/png'};base64,${item.base64}` : ''),
    })),
    clickedIndex,
    selected: new Set(nextImages.flatMap((_, index) =>
      !append || !imageGroupState || index >= imageGroupState.images.length || imageGroupState.selected.has(index)
        ? [index] : [])),
  };

  if (nextImages.length === 1) {
    const only = imageGroupState.images[0];
    currentImageFile = {
      id: only.id,
      base64: only.base64,
      type: only.type || 'image/png',
      arrayBuffer: only.arrayBuffer,
    };
    currentImageUrl = only.url
      || (only.base64 ? `data:${only.type || 'image/png'};base64,${only.base64}` : '');
    showSingleImagePreview(currentImageUrl);
    return;
  }

  renderImageGroup();
  syncCurrentImageFromGroup();
}

async function appendImagesFromBlobs(blobs, { announce = true } = {}) {
  const run = async () => {
    const items = [];
    for (const blob of blobs) {
      items.push(await processBlobToImageItem(blob));
    }
    applyLocalImageItems(items, { append: true });
    await persistDraftNow();
    if (announce) {
      const total = getCurrentPickedImages().length;
      setStatus('clipboardPasteSuccess', 'success', { n: items.length, total });
    }
  };

  const next = imageAppendChain.then(run, run);
  imageAppendChain = next.catch((error) => {
    console.error('Image append failed:', error);
  });
  try {
    await next;
  } catch (error) {
    setStatus('draftPersistFailed', 'error');
    throw error;
  }
}

function extractImageBlobsFromClipboardEvent(event) {
  const blobs = [];
  const files = event.clipboardData?.files;
  if (files?.length) {
    for (const file of files) {
      if (file.type.startsWith('image/')) blobs.push(file);
    }
  }
  if (!blobs.length && event.clipboardData?.items) {
    for (const item of event.clipboardData.items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) blobs.push(file);
      }
    }
  }
  return blobs;
}

async function readClipboardImageBlobs() {
  if (!navigator.clipboard?.read) {
    return [];
  }
  const clipboardItems = await navigator.clipboard.read();
  const blobs = [];
  for (const item of clipboardItems) {
    const imageType = item.types.find((type) => type.startsWith('image/'));
    if (!imageType) continue;
    blobs.push(await item.getType(imageType));
  }
  return blobs;
}

async function handlePasteImageClick() {
  try {
    const blobs = await readClipboardImageBlobs();
    if (!blobs.length) {
      setStatus('clipboardNoImage', 'error');
      return;
    }
    await appendImagesFromBlobs(blobs);
  } catch (error) {
    console.error('Clipboard image paste failed:', error);
    setStatus('clipboardPasteFailed', 'error');
  }
}

async function handleDocumentPaste(event) {
  if (saving || isSettingsView || $('confirm').open || imageLightbox.classList.contains('open')) return;
  const blobs = extractImageBlobsFromClipboardEvent(event);
  if (!blobs.length) return;
  event.preventDefault();
  try {
    await appendImagesFromBlobs(blobs);
  } catch (error) {
    console.error('Paste event image handling failed:', error);
    setStatus('invalidImage', 'error');
  }
}

function openLightbox(sources, startIndex = 0) {
  const list = (sources || []).filter(Boolean);
  if (!list.length || !imageLightbox || !imageLightboxImg) return;
  lightboxSources = list;
  lightboxIndex = Math.min(Math.max(startIndex, 0), list.length - 1);
  imageLightbox.classList.add('open');
  imageLightbox.setAttribute('aria-hidden', 'false');
  renderLightbox();
}

function closeLightbox() {
  if (!imageLightbox) return;
  imageLightbox.classList.remove('open');
  imageLightbox.setAttribute('aria-hidden', 'true');
  lightboxSources = [];
  lightboxIndex = 0;
  if (imageLightboxImg) imageLightboxImg.src = '';
}

function stepLightbox(delta) {
  if (lightboxSources.length <= 1) return;
  lightboxIndex = (lightboxIndex + delta + lightboxSources.length) % lightboxSources.length;
  renderLightbox();
}

function renderLightbox() {
  if (!imageLightboxImg) return;
  imageLightboxImg.src = lightboxSources[lightboxIndex] || '';
  const multi = lightboxSources.length > 1;
  if (imageLightboxPrev) imageLightboxPrev.style.display = multi ? 'block' : 'none';
  if (imageLightboxNext) imageLightboxNext.style.display = multi ? 'block' : 'none';
  if (imageLightboxCounter) {
    imageLightboxCounter.style.display = multi ? 'block' : 'none';
    imageLightboxCounter.textContent = multi
      ? `${lightboxIndex + 1} / ${lightboxSources.length}`
      : '';
  }
}

function handleLightboxKeydown(event) {
  if (!imageLightbox?.classList.contains('open')) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeLightbox();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stepLightbox(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stepLightbox(1);
  }
}

function revokeSyncQueueObjectUrls() {
  for (const url of syncQueueObjectUrls) {
    URL.revokeObjectURL(url);
  }
  syncQueueObjectUrls = [];
  syncQueuePreviewMap.clear();
}

async function imagePayloadToPreviewSrc(image) {
  if (image?.storageId) {
    try {
      const blob = await getSyncImage(image.storageId);
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  }
  if (!image) return null;
  if (image.url && (image.url.startsWith('http') || image.url.startsWith('data:'))) {
    return image.url;
  }
  if (image.arrayBuffer) {
    const bytes = Array.isArray(image.arrayBuffer)
      ? new Uint8Array(image.arrayBuffer)
      : new Uint8Array(image.arrayBuffer);
    return `data:${image.type || 'image/png'};base64,${uint8ToBase64(bytes)}`;
  }
  if (image.base64) {
    return `data:${image.type || 'image/png'};base64,${image.base64}`;
  }
  return null;
}

async function getQueueItemImageSources(payload) {
  const images = Array.isArray(payload?.images) && payload.images.length
    ? payload.images
    : payload?.image
      ? [payload.image]
      : [];
  return (await Promise.all(images.map(imagePayloadToPreviewSrc))).filter(Boolean);
}

function loadSourceUrl() {
  sourceUrlEl.value = currentTab?.url || '';
  sourceUrlEl.hidden = true;
  $('edit-source').setAttribute('aria-expanded', 'false');
}

function resetForm() {
  contentEl.value = notesEl.value = '';
  notesEl.hidden = true;
  $('notes-btn').setAttribute('aria-expanded', 'false');
  loadSourceUrl();
  clearImageState();
  $('capture-body').scrollTop = 0;
  updateFields();
}

async function replaceDraft(selection) {
  await imageAppendChain;
  if (hasDraft(collectDraftFromForm()) && !await ask(
    selection ? 'confirmReplace' : 'confirmDraft', selection ? 'replace' : 'clearDraft'
  )) return;
  resetForm();
  contentEl.value = selection;
  activeSelection = '';
  updateFields();
  await persistDraftNow().catch(() => notify('draftError'));
  contentEl.focus();
}

async function handleSave() {
  if (saving || saveView.inert) return;
  if (!target.token || !target.repo || !target.owner) {
    toggleView();
    $('github-token').focus();
    return;
  }
  saving = true;
  saveBtn.disabled = true;
  $('fields').inert = true;
  try {
    await imageAppendChain;
    const draft = collectDraftFromForm();
    const { images, primaryIndex } = getImagesPayloadForSave();
    if (!draft.content.trim() && !images.length) {
      setStatus('emptyContent', 'error');
      return;
    }
    setStatus('statusSaving', 'progress');
    clearTimeout(persistDraftTimer);
    persistDraftTimer = null;
    await draftWrites.catch(() => {});
    const snapshot = imageGroupState;
    const skipCompression = skipCompressionEl.checked;
    const storedImages = await persistImagesForSave(images, undefined, { skipCompression });
    const { content, category, url, notes } = draft;
    const job = await browser.runtime.sendMessage({
      type: 'SAVE_SELECTION',
      payload: { content, category, url, notes, images: storedImages, primaryIndex },
    });
    if (!job?.queued) throw new Error('Queue not acknowledged');
    setStatus('statusQueued', 'success');
    await clearSaveDraft().catch(() => notify('draftError'));
    storedImageIds = [];
    activeSelection = '';
    resetForm();
    notify('statusQueued', Math.max(0, job.until - Date.now()),
      () => undoSave(job.id, draft, snapshot, skipCompression));
    refreshSyncStatus();
  } catch (error) {
    console.error('Save error:', error);
    setStatus(error?.message?.includes('GitHub') ? 'missingGithub' : 'saveFailed', 'error');
    schedulePersistDraft();
  } finally {
    saving = false;
    saveBtn.disabled = false;
    $('fields').inert = false;
  }
}

async function undoSave(id, draft, group, skipCompression) {
  if (saving) return notify('quickExpired');
  await imageAppendChain;
  const busy = hasDraft(collectDraftFromForm());
  if (busy && !await ask('undoBusy', 'quickUndo')) return;
  $('fields').inert = true;
  saving = true;
  try {
    const removed = await browser.runtime.sendMessage({type: 'UNDO_POPUP', id});
    if (!removed) return notify('quickExpired');
    if (!busy) {
      applyDraftToForm(draft);
      renderCategories();
      skipCompressionEl.checked = skipCompression;
      if (group) {
        imageGroupState = group;
        refreshImages();
      }
      updateFields();
      await persistDraftNow().catch(() => notify('draftError'));
    }
    notify('quickUndone');
    refreshSyncStatus();
  } finally {
    saving = false;
    $('fields').inert = false;
  }
}

function setStatus(key, tone = 'info', vars = null) {
  statusState = { key, tone, vars };
  applyStatus(statusEl, key, tone, vars);
}

let statusRequest = 0;
async function refreshSyncStatus() {
  const request = ++statusRequest;
  try {
    const summary = await browser.runtime.sendMessage({ type: 'GET_SYNC_STATUS' });
    if (!summary || request !== statusRequest) return;
    lastSyncSummary = summary;
    updateFields();
    retrySyncBtn.hidden = !summary.failed;
    if (summary.failed && summary.pending) {
      setStatus('statusSyncMixed', 'error', { pending: summary.pending, failed: summary.failed });
    } else if (summary.failed) {
      setStatus('statusSyncFailed', 'error', { n: summary.failed });
    } else if (summary.pending) {
      setStatus('statusSyncPending', 'progress', { n: summary.pending });
    } else if (summary.done) {
      setStatus('statusSuccess', 'success');
    } else {
      setStatus('statusIdle', 'muted');
    }
    await renderSyncQueue(summary);
  } catch (error) {
    console.error('Error refreshing sync queue', error);
  }
}

function updateSyncQueueToggleLabel() {
  syncQueueToggle.setAttribute('aria-expanded', syncQueueExpanded);
  const count = lastSyncSummary?.total ?? 0;
  syncQueueToggle.textContent = syncQueueExpanded
    ? t(currentLanguage, 'syncQueueToggleHide')
    : tFmt('syncQueueToggleShow', { n: count });
}

let syncQueueRenderGeneration = 0;

async function renderSyncQueue(summary) {
  const generation = ++syncQueueRenderGeneration;
  if (!syncQueuePanel || !syncQueueList || !syncQueueToggle) return;

  revokeSyncQueueObjectUrls();

  syncQueueList.replaceChildren();
  syncQueueToggle.hidden = !summary?.total;
  if (!summary?.total) syncQueueExpanded = false;
  syncQueuePanel.hidden = !syncQueueExpanded;
  updateSyncQueueToggleLabel();
  if (!syncQueueExpanded) return;

  const statusLabel = {
    pending: t(currentLanguage, 'syncQueueStatusPending'),
    uploading: t(currentLanguage, 'syncQueueStatusUploading'),
    failed: t(currentLanguage, 'syncQueueStatusFailed'),
    done: t(currentLanguage, 'syncQueueStatusDone'),
  };

  for (const item of summary.items) {
    const row = document.createElement('div');
    row.className = 'sync-queue-item';
    row.setAttribute('role', 'listitem');
    row.dataset.id = item.id;
    const isDone = item.status === 'done';
    const isFailed = item.status === 'failed';

    const imageSources = isDone ? [] : await getQueueItemImageSources(item.payload);
    const objectUrls = imageSources.filter((src) => src.startsWith('blob:'));
    if (generation !== syncQueueRenderGeneration) {
      objectUrls.forEach((src) => URL.revokeObjectURL(src));
      return;
    }
    syncQueueObjectUrls.push(...objectUrls);
    syncQueuePreviewMap.set(item.id, imageSources);
    const thumbs = document.createElement('div');
    thumbs.className = 'sync-queue-thumbs';
    if (imageSources.length) {
      const visible = imageSources.slice(0, 2);
      visible.forEach((src, index) => {
        const thumb = document.createElement('img');
        thumb.className = 'sync-queue-thumb';
        thumb.src = src;
        thumb.alt = '';
        thumb.dataset.action = 'preview';
        thumb.dataset.id = item.id;
        thumb.dataset.index = String(index);
        thumbs.appendChild(thumb);
      });
      if (imageSources.length > 2) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'sync-queue-thumb-more';
        more.dataset.action = 'preview';
        more.dataset.id = item.id;
        more.dataset.index = '0';
        more.textContent = `+${imageSources.length - 2}`;
        more.title = tFmt('syncQueueImagesCount', { n: imageSources.length });
        thumbs.appendChild(more);
      }
    }

    const meta = document.createElement('div');
    meta.className = 'sync-queue-item-meta';

    const badge = document.createElement('span');
    badge.className = 'sync-queue-badge';
    badge.dataset.status = item.status;
    badge.textContent = statusLabel[item.status] || item.status;

    const preview = document.createElement('span');
    preview.className = 'sync-queue-preview';
    const imageCount = item.imageCount
      || (Array.isArray(item.payload?.images) ? item.payload.images.length : 0)
      || imageSources.length;
    const repo = item.repo || '';
    const body = item.payload?.content?.trim();
    const category = item.payload?.category || repo;
    preview.textContent = [category, body || (imageCount ? tFmt('syncQueueImagesCount', {n:imageCount}) : '')]
      .filter(Boolean).join(' · ');
    preview.title = preview.textContent;

    meta.append(badge, preview);

    if (!isDone && item.attempts > 0) {
      const attempts = document.createElement('span');
      attempts.style.color = '#94a3b8';
      attempts.style.fontSize = '10px';
      attempts.textContent = tFmt('syncQueueAttempts', { n: item.attempts });
      meta.appendChild(attempts);
    }

    const actions = document.createElement('div');
    actions.className = 'sync-queue-actions';

    if (body) {
      actions.append(imageButton('copy', 'copy', async () => {
        try {
          await navigator.clipboard.writeText(body);
          notify('copied');
        } catch { notify('copyFailed'); }
      }));
    }
    if (/^https?:[/][/]/i.test(item.payload?.url)) {
      const source = document.createElement('a');
      source.href = item.payload.url;
      source.target = '_blank';
      source.rel = 'noreferrer';
      tip(source, tr('source'));
      source.append(icon('link'));
      actions.append(source);
    }
    if (isFailed) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'sync-queue-retry';
      retryBtn.dataset.action = 'retry';
      retryBtn.dataset.id = item.id;
      retryBtn.textContent = t(currentLanguage, 'syncQueueRetry');
      actions.appendChild(retryBtn);
    }

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'sync-queue-cancel';
    cancelBtn.dataset.action = 'cancel';
    cancelBtn.dataset.id = item.id;
    cancelBtn.textContent = t(
      currentLanguage,
      isDone ? 'syncQueueDismiss' : 'syncQueueCancel',
    );
    if (item.status !== 'uploading') actions.appendChild(cancelBtn);

    if (imageSources.length) {
      row.append(thumbs, meta, actions);
    } else {
      row.style.gridTemplateColumns = '1fr auto';
      row.append(meta, actions);
    }

    const progressText = item.message
      || (isFailed ? item.lastError : '')
      || '';
    if (progressText && !isDone) {
      const msg = document.createElement('div');
      msg.className = 'sync-queue-message';
      msg.dataset.tone = isFailed ? 'error' : isDone ? 'success' : 'info';
      msg.textContent = progressText;
      msg.title = item.lastError || progressText;
      row.appendChild(msg);
    }

    if (isDone && item.resultUrl?.startsWith('https://github.com/')) {
      const link = document.createElement('a');
      link.className = 'sync-queue-repo-link';
      link.href = item.resultUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = t(currentLanguage, 'syncQueueViewRepo');
      row.appendChild(link);
    }

    syncQueueList.appendChild(row);
  }
}

async function handleSyncQueueToggle() {
  syncQueueExpanded = !syncQueueExpanded;
  await renderSyncQueue(lastSyncSummary);
  if (syncQueueExpanded) syncQueuePanel.scrollIntoView({block:'nearest'});
}

async function handleSyncQueueListClick(event) {
  const previewEl = event.target.closest('[data-action="preview"]');
  if (previewEl?.dataset.id) {
    const sources = syncQueuePreviewMap.get(previewEl.dataset.id) || [];
    if (sources.length) {
      const startIndex = Number(previewEl.dataset.index || 0);
      openLightbox(sources, Number.isFinite(startIndex) ? startIndex : 0);
    }
    return;
  }

  const button = event.target.closest('button[data-action]');
  if (!button?.dataset.id) return;
  const { id, action } = button.dataset;
  const done = lastSyncSummary.items.find(item => item.id === id)?.status === 'done';
  if (action === 'cancel' && !await ask(done ? 'confirmDismiss' : 'confirmCancel',
    done ? 'syncQueueDismiss' : 'syncQueueCancel')) return;
  button.disabled = true;
  try {
    const result = await browser.runtime.sendMessage({
      type: action === 'retry' ? 'RETRY_SYNC_ITEM' : 'CANCEL_SYNC_ITEM', id,
    });
    if (action === 'cancel' && result?.items.some(row => row.id === id)) notify('syncBusy');
    await refreshSyncStatus();
  } catch (error) {
    console.error(error);
    notify('statusError');
  } finally { button.disabled = false; }
}

async function handleRetrySync() {
  if (retrySyncBtn) retrySyncBtn.disabled = true;
  try {
    setStatus('statusSaving', 'progress');
    await browser.runtime.sendMessage({ type: 'RETRY_SYNC' });
    await refreshSyncStatus();
    if (statusState.key === 'statusSaving') {
      setStatus('statusQueued', 'success');
    }
  } catch (error) {
    console.error('Retry sync failed:', error);
    setStatus('statusError', 'error');
  } finally {
    if (retrySyncBtn) retrySyncBtn.disabled = false;
  }
}

function applyStatus(element, key, tone, vars = null) {
  if (!element) return;
  if (!key) {
    element.textContent = '';
    element.classList.remove('visible');
    element.removeAttribute('data-tone');
    return;
  }
  let text = t(currentLanguage, key);
  if (vars) {
    Object.entries(vars).forEach(([k, v]) => {
      text = text.replace(`{${k}}`, String(v));
    });
  }
  element.textContent = text;
  element.dataset.tone = tone;
  element.classList.add('visible');
}
