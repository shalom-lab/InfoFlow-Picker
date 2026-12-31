import test from 'node:test';
import assert from 'node:assert/strict';
import { commitFiles } from '../src/background/githubBatch.js';

const files = [
  { filePath: '图/1.png', content: new Uint8Array([255, 0, 1]).buffer, isBinary: true },
  { filePath: '正文.md', content: '测试\n' },
];
const head = (oid, fields = {}) => ({ data: { repository: { ref: { target: { oid } }, ...fields } } });
const committed = { data: { createCommitOnBranch: { commit: { oid: 'saved' } } } };
function fixture(t, responses) {
  const requests = [], puts = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.github.com/graphql');
    requests.push(JSON.parse(options.body));
    const result = responses.shift();
    if (result instanceof Error) throw result;
    return result instanceof Response ? result : Response.json(result);
  });
  const run = (source = files, retry = false) => commitFiles(source, {
    count: source.length, settings: { github: { owner: 'demo', repo: 'test', branch: 'fix/abc', token: 'dummy' } },
    put: async (file) => { puts.push(file.filePath); },
    blobSha: async (bytes) => 'sha' + bytes.length,
    progress: async () => {}, retry,
  });
  return { requests, puts, run };
}

test('refreshes changed branch tip, retries the whole commit without changing bytes', async (t) => {
  const { requests, puts, run } = fixture(t, [head('a'), { errors: [{ type: 'STALE_DATA', message: 'changed' }] }, head('b'), committed]);
  await run();
  assert.equal(requests.length,4);
  assert.equal(puts.length,0);
  assert.equal(requests[0].variables.ref,'refs/heads/fix/abc');
  const { input } = requests[3].variables;
  assert.equal(input.expectedHeadOid,'b');
  assert.equal(input.branch.repositoryNameWithOwner,'demo/test');
  assert.deepEqual(requests[1].variables.input.fileChanges,input.fileChanges);
  assert.deepEqual(input.fileChanges.additions, files.map((file) => ({
    path:file.filePath,contents:Buffer.from(file.content).toString('base64'),
  })));
});

test('lost reply cannot trigger a second write when all remote blobs match', async (t) => {
  const { requests, puts, run } = fixture(t, [head('a'), new TypeError('offline'),
    head('b',{ f0:{oid:'sha3'}, f1:{oid:'sha7'} })]);
  await assert.rejects(run(),/offline/);
  await run(files,true);
  assert.equal(requests.length,3);
  assert.equal(requests[2].variables.path0,'refs/heads/fix/abc:图/1.png');
  assert.equal(puts.length,0);
});

test('a partial remote match still commits the full record', async (t) => {
  const { requests, run } = fixture(t,[head('b',{f0:{oid:'sha3'},f1:null}),committed]);
  await run(files,true);
  assert.equal(requests[1].variables.input.fileChanges.additions.length,2);
});

test('errors and missing commit confirmations do not count as success', async (t) => {
  const { puts, run } = fixture(t,[head('a'),{ errors:[{message:'protected branch'}] },head('a'),{data:{createCommitOnBranch:null}}]);
  await assert.rejects(run(),/protected branch/);
  await assert.rejects(run(),/did not confirm/);
  assert.equal(puts.length,0);
});

test('oversized input, single file, and HTTP 413 use sequential fallback', async (t) => {
  const { requests, puts, run } = fixture(t,[head('a'),new Response('',{status:413})]);
  await run([files[0],{...files[0],content:new ArrayBuffer(12*1024*1024),filePath:'big.png'},files[1]]);
  await run([files[1]]);
  assert.equal(requests.length,0);
  await run();
  assert.deepEqual(puts,['图/1.png','big.png','正文.md','正文.md','图/1.png','正文.md']);
});
