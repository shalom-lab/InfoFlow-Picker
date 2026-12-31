import browser from 'webextension-polyfill';
import { syncTransaction } from './syncImages.js';

export const SYNC_QUEUE_KEY = 'syncQueue';
export const SYNC_ALARM_NAME = 'infoflow-sync-queue';
export const MAX_SYNC_ATTEMPTS = 12;
/** Keep recent successful uploads so the popup can show “view on GitHub” links. */
export const KEEP_DONE = 10;

/**
 * @typedef {'pending' | 'uploading' | 'failed' | 'done'} SyncStatus
 * @typedef {{
 *   id: string,
 *   payload: object,
 *   status: SyncStatus,
 *   attempts: number,
 *   lastError: string | null,
 *   message?: string,
 *   nextAttempt?: number,
 *   resultUrl?: string | null,
 *   repo?: string | null,
 *   imageCount?: number,
 *   createdAt: number,
 *   updatedAt: number,
 * }} SyncQueueItem
 */

let migration;

async function migrateQueue() {
  const legacy = (await browser.storage.local.get(SYNC_QUEUE_KEY))[SYNC_QUEUE_KEY];
  if (!Array.isArray(legacy)) return;
  await syncTransaction(['jobs', 'meta'], 'readwrite', (tx) => {
    const meta = tx.objectStore('meta');
    const check = meta.get('migratedV1');
    check.onsuccess = () => {
      // A crash after commit but before local.remove must not resurrect old jobs.
      if (check.result) return;
      for (const item of legacy) tx.objectStore('jobs').add(item);
      meta.put(true, 'migratedV1');
    };
  });
  await browser.storage.local.remove(SYNC_QUEUE_KEY);
}

async function jobsTransaction(mode, run, extra = []) {
  migration ??= migrateQueue().catch((error) => { migration = null; throw error; });
  await migration;
  const result = await syncTransaction(['jobs', ...extra], mode, (tx, done) =>
    run(tx.objectStore('jobs'), done, tx));
  if (mode === 'readwrite' && result) {
    browser.runtime.sendMessage({ type: 'QUEUE_CHANGED' }).catch(() => {});
  }
  return result;
}

export async function getSyncQueue() {
  return jobsTransaction('readonly', (jobs, done) => {
    const request = jobs.getAll();
    request.onsuccess = () => done(request.result.sort((a, b) => a.createdAt - b.createdAt));
  });
}

export async function getLastCategory() {
  return jobsTransaction('readonly', (_, done, tx) => {
    const request = tx.objectStore('meta').get('lastCategory');
    request.onsuccess = () => done(request.result);
  }, ['meta']);
}

export function createSyncItem(payload) {
  const now = Date.now();
  return {
    id: `sync-${now}-${Math.random().toString(36).slice(2, 10)}`,
    payload,
    status: 'pending',
    attempts: 0,
    lastError: null,
    message: '已保存本地，等待上传',
    nextAttempt: 0,
    resultUrl: null,
    repo: null,
    imageCount: 0,
    createdAt: now,
    updatedAt: now,
  };
}

/** Persist job before any network upload — data survives popup close / SW sleep. */
export async function enqueueSync(payload, fields = {}) {
  const item = { ...createSyncItem(payload), ...fields };
  return jobsTransaction('readwrite', (jobs, done, tx) => {
    jobs.add(item);
    tx.objectStore('meta').put(payload.category, 'lastCategory');
    done(item);
  }, ['meta']);
}

function editItem(id, edit, extra) {
  return jobsTransaction('readwrite', (jobs, done, tx) => {
    const request = jobs.get(id);
    request.onsuccess = () => {
      const item = request.result;
      if (!item) return;
      done(edit(item, jobs, tx));
    };
  }, extra);
}

export function updateSyncItem(id, patch, accept = () => true) {
  return editItem(id, (item, jobs) => {
    if (!accept(item)) return;
    const next = { ...item, ...patch, updatedAt: Date.now() };
    jobs.put(next);
    return next;
  });
}

function releaseImages(item, tx) {
  for (const image of item.payload?.images || []) {
    if (image.storageId) tx.objectStore('images').delete(image.storageId);
  }
}

export function completeSyncItem(id, { resultUrl, repo, imageCount = 0, message } = {}) {
  return editItem(id, (item, jobs, tx) => {
    releaseImages(item, tx);
    const next = {
      ...item, status: 'done', lastError: null, nextAttempt: 0,
      message, resultUrl, repo, imageCount, updatedAt: Date.now(),
      payload: { ...item.payload, image: null, images: [] },
    };
    jobs.put(next);
    const finished = jobs.index('status').getAll('done');
    finished.onsuccess = () => {
      const recent = finished.result.sort((a, b) => b.updatedAt - a.updatedAt);
      for (const old of recent.slice(KEEP_DONE)) jobs.delete(old.id);
    };
    return next;
  }, ['images']);
}

export function removeSyncItem(id, accept = () => true) {
  return editItem(id, (item, jobs, tx) => {
    if (item.status === 'uploading' || !accept(item)) return;
    releaseImages(item, tx);
    jobs.delete(id);
    return true;
  }, ['images']);
}

/** Items ready to run now (respects backoff after failures). */
export function pickRunnableItems(queue, now = Date.now()) {
  return queue.filter(
    (item) =>
      (item.status === 'pending' || item.status === 'failed') &&
      (item.attempts || 0) < MAX_SYNC_ATTEMPTS &&
      (item.nextAttempt || 0) <= now,
  );
}

export async function getSyncSummary() {
  const queue = await getSyncQueue();
  // Active work first, then failed, then newest done — easier to scan.
  const rank = { uploading: 0, pending: 1, failed: 2, done: 3 };
  const items = [...queue].sort((a, b) => {
    const ra = rank[a.status] ?? 9;
    const rb = rank[b.status] ?? 9;
    if (ra !== rb) return ra - rb;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  const pending = queue.filter((item) => item.status === 'pending' || item.status === 'uploading');
  const failed = queue.filter((item) => item.status === 'failed');
  const done = queue.filter((item) => item.status === 'done');
  return {
    total: queue.length,
    pending: pending.length,
    failed: failed.length,
    done: done.length,
    items,
  };
}

export async function updateSyncBadge(queue) {
  const list = queue ?? (await getSyncQueue());
  const failed = list.filter((item) => item.status === 'failed').length;
  const pending = list.filter(
    (item) => item.status === 'pending' || item.status === 'uploading',
  ).length;
  const action = browser.action ?? browser.browserAction;
  if (!action?.setBadgeText) return;

  try {
    if (failed > 0) {
      await action.setBadgeText({ text: String(Math.min(failed, 99)) });
      await action.setBadgeBackgroundColor?.({ color: '#dc2626' });
    } else if (pending > 0) {
      await action.setBadgeText({ text: String(Math.min(pending, 99)) });
      await action.setBadgeBackgroundColor?.({ color: '#4f46e5' });
    } else {
      await action.setBadgeText({ text: '' });
    }
  } catch {
    // Badge APIs differ slightly across browsers; never block sync.
  }
}

/** Schedule SW wake-up so uploads continue after popup closes. */
export async function scheduleSyncAlarm(delayInMinutes = 0.5) {
  if (!browser.alarms?.create) return;
  try {
    const alarm = await browser.alarms.get(SYNC_ALARM_NAME);
    if (alarm && alarm.scheduledTime <= Date.now() + delayInMinutes * 60_000) return;
    await browser.alarms.create(SYNC_ALARM_NAME, {
      delayInMinutes: Math.max(delayInMinutes, 0.1),
    });
  } catch {
    // alarms optional on some builds
  }
}

export function nextRetryDelayMinutes(attempts) {
  if (attempts <= 1) return 0.5;
  if (attempts <= 3) return 1;
  if (attempts <= 6) return 5;
  return 15;
}

export function nextRetryDelayMs(attempts) {
  return Math.round(nextRetryDelayMinutes(attempts) * 60_000);
}
