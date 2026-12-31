// Own memory budget, measured before base64/JSON expansion. Stream larger captures
// through the existing Contents API instead of materializing an unbounded request.
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_FILES = 100;

const mutation = `mutation SaveCapture($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;

async function graphql(token, query, variables) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if ([404, 413, 415].includes(response.status)) return null;
  if (!response.ok) throw new Error('GitHub GraphQL ' + response.status);
  const { data, errors } = await response.json();
  if (errors?.length) {
    const message = errors.map((error) => error.message).join(' ');
    if (/too large|exceeds.*limit.*bytes|doesn't exist on type|resource not accessible by/i.test(message)) {
      return null;
    }
    const error = new Error(message);
    error.conflict = errors.some((e) => e.type === 'STALE_DATA') ||
      /expected.*(?:head|oid|point to)|head.*changed|was not the expected/i.test(message);
    throw error;
  }
  if (!data) throw new Error('GitHub returned no data');
  return data;
}

export function encodeBytes(bytes) {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function batch(files, { owner, repo, branch, token }, retry, blobSha) {
  const ref = 'refs/heads/' + branch;
  const variables = { owner, repo, ref };
  // A previous mutation may have succeeded despite a lost response.
  let definitions = '';
  let lookups = '';
  if (retry) {
    files.forEach(({ filePath }, index) => {
      definitions += ', $path' + index + ': String!';
      lookups += ' f' + index + ': object(expression: $path' + index + ') { oid }';
      variables['path' + index] = ref + ':' + filePath;
    });
  }
  const query = `query CaptureHead($owner:String!, $repo:String!, $ref:String!${definitions}) {
    repository(owner:$owner, name:$repo) {
      ref(qualifiedName:$ref) { target { oid } }
      ${lookups}
    }
  }`;
  const additions = files.map(({ filePath, bytes }) => ({ path: filePath, contents: encodeBytes(bytes) }));
  for (let attempt = 0; ; attempt++) {
    const head = await graphql(token, query, variables);
    const repository = head?.repository;
    const expectedHeadOid = repository?.ref?.target?.oid;
    if (!expectedHeadOid) return false; // including empty repositories
    if (retry && files.every((_, i) => repository['f' + i]?.oid)) {
      const hashes = await Promise.all(files.map((file) => blobSha(file.bytes)));
      if (hashes.every((hash, i) => hash === repository['f' + i].oid)) return true;
    }
    const input = {
      branch: { repositoryNameWithOwner: owner + '/' + repo, refName: branch },
      expectedHeadOid,
      message: { headline: 'InfoFlow: ' + files.at(-1).filePath },
      fileChanges: { additions },
    };
    try {
      const result = await graphql(token, mutation, { input });
      if (!result) return false;
      if (!result.createCommitOnBranch?.commit?.oid) throw new Error('GitHub did not confirm the commit');
      return true;
    } catch (error) {
      if (!error.conflict || attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  }
}

export async function commitFiles(source, { settings, count, retry, blobSha, put, progress }) {
  const files = [];
  let bytesTotal = 0;
  let serial = count < 2 || count > MAX_FILES;
  for await (const file of source) {
    if (!serial) {
      const bytes = file.isBinary ? new Uint8Array(file.content) : new TextEncoder().encode(file.content);
      if (!bytes.length) throw new Error('Empty file: ' + file.filePath);
      bytesTotal += bytes.length;
      if (bytesTotal <= MAX_BYTES) {
        files.push({ ...file, bytes });
        continue;
      }
      serial = true;
      for (const buffered of files) await put(buffered);
      files.length = 0;
    }
    await put(file);
  }
  if (serial) return;
  await progress();
  if (!await batch(files, settings.github, retry, blobSha)) {
    for (const file of files) await put(file);
  }
}
