import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editImages, hasDraft, isRecentDuplicate, repositoryUrl } from '../src/utils/capture.js';

test('protect text, notes and current or legacy images, but allow a new selection into an empty form', () => {
  assert.equal(hasDraft(null), false);
  assert.equal(hasDraft({ content: ' ', url: 'https://example.org', category: 'A' }), false);
  for (const data of [
    { content: 'text' }, { notes: 'note' }, { imageItems: [{ id: 'a' }] },
    { imageId: 'a' }, { imageGroup: { images: [{}] } }, { imageData: { base64: 'abc' } },
  ]) assert.equal(hasDraft(data), true);
});

test('duplicate hint uses recent text and source in the same repository and branch', () => {
  const github = { owner: 'demo', repo: 'notes', branch: 'main' };
  const payload = { content: 'article', url: 'https://example.org' };
  const items = [{ repo: 'demo/notes', branch: 'main', payload }];
  assert.equal(isRecentDuplicate(items, { ...payload, content: ' article ' }, github), true);
  assert.equal(isRecentDuplicate(items, { ...payload, url: 'https://other.org' }, github), false);
  assert.equal(isRecentDuplicate(items, payload, { ...github, branch: 'dev' }), false);
  assert.equal(isRecentDuplicate(items, payload, { ...github, repo: 'different' }), false);
  assert.equal(isRecentDuplicate(items, { ...payload, content: '' }, github), false);
});

test('repository shortcut requires a concrete GitHub repository', () => {
  assert.equal(repositoryUrl({ owner: 'demo', repo: 'my.repo' }), 'https://github.com/demo/my.repo');
  for (const repo of ['', '..', 'notes/extra', 'x?token', 'a#ref', ' test']) {
    assert.equal(repositoryUrl({owner: 'demo', repo}), '');
  }
  assert.equal(repositoryUrl({}), '');
});

test('reordering and removing images keeps selections by identity and always selects a primary', () => {
  const start = {
    images: ['a','b','c'].map(id => ({id})), clickedIndex: 2, selected: new Set([1,2]),
  };
  const moved = editImages(start, 2, 0);
  assert.deepEqual(moved.images.map(i => i.id), ['c','a','b']);
  assert.deepEqual([...moved.selected], [0,2]);
  assert.equal(moved.clickedIndex, 0);
  const removed = editImages(moved, 0);
  assert.deepEqual([...removed.selected], [1]);
  assert.equal(removed.clickedIndex, 1);
  const last = editImages(removed, 1);
  assert.equal(last.clickedIndex, 0);
  assert.deepEqual([...last.selected], [0]);
  assert.equal(editImages(last, 0), null);
  assert.deepEqual(start.images.map(i => i.id), ['a','b','c']);
});

test('both languages include all static popup labels and tooltips', () => {
  const html = readFileSync(new URL('../src/popup/index.html', import.meta.url), 'utf8');
  for (const lang of ['zh', 'en']) {
    const messages = JSON.parse(readFileSync(new URL('../src/i18n/' + lang + '.json', import.meta.url)));
    for (const [, key] of html.matchAll(/data-(?:tip|text)="([^"]+)"/g)) {
      assert.ok(messages[key], lang + ': ' + key);
    }
  }
});
