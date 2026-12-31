export function isRecentDuplicate(items, { content, url }, github) {
  const text = content?.trim();
  if (!text || !url?.trim()) return false;
  return items.some(item => item.repo === github.owner + '/' + github.repo
    && (!item.branch || item.branch === github.branch)
    && item.payload?.content?.trim() === text && item.payload.url?.trim() === url.trim());
}

export function hasDraft(draft) {
  return Boolean(draft && (draft.content?.trim() || draft.notes?.trim() ||
    draft.imageItems?.length || draft.imageGroup?.images?.length ||
    draft.imageUrl || draft.imageId || draft.imageData));
}

export function repositoryUrl({ owner = '', repo = '' }) {
  return /^[\w-]+$/.test(owner) && /^[\w.-]+$/.test(repo) && !/^\.{1,2}$/.test(repo)
    ? 'https://github.com/' + owner + '/' + repo : '';
}

// Track selection and primary by identity while editing the order, then rebuild indices.
export function editImages(group, from, to) {
  const items = [...group.images];
  const selected = new Set([...group.selected].map(i => items[i]));
  const primary = items[group.clickedIndex];
  const [moved] = items.splice(from, 1);
  if (to != null) items.splice(to, 0, moved);
  if (!items.length) return null;
  const indices = new Set(items.flatMap((item, i) => selected.has(item) ? [i] : []));
  if (!indices.size) indices.add(0);
  const oldIndex = items.indexOf(primary);
  return {
    images: items.map((item, index) => ({ ...item, index })),
    selected: indices,
    clickedIndex: indices.has(oldIndex) ? oldIndex : indices.values().next().value,
  };
}
