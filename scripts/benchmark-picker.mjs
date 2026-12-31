// Isolated Chromium profiles. No credentials, user profile, or GitHub connections.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = mkdtempSync(join(tmpdir(), 'picker-check-'));
const baseline = join(root, 'old');
const server = createServer((_, res) => res.end('<p>InfoFlow sample selection.</p>'));
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = 'http://127.0.0.1:' + server.address().port;
const read = (path) => readFileSync(path, 'utf8');
const med = (arr) => [...arr].sort((a,b) => a-b)[Math.floor(arr.length / 2)];
const delay = Number(process.env.PICKER_RTT || 50);
const rounds = Number(process.env.PICKER_ROUNDS || 5);

function fakeNetwork() {
  self.latency = 0;
  self.calls = [];
  self.written = {};
  self.fetch = async (url, options) => {
    if (!url.startsWith('https://api.github.com/')) throw Error('Unexpected fetch ' + url);
    const { method, body } = options;
    self.calls.push(method);
    if (self.latency) await new Promise((ok) => setTimeout(ok, self.latency));
    if (self.offline) throw new TypeError('Failed to fetch');
    if (method === 'GET') return new Response('', { status: 404 });
    if (method === 'PUT') {
      self.written[decodeURIComponent(url.split('/contents/')[1])] = JSON.parse(body).content;
      return Response.json({});
    }
    const { variables } = JSON.parse(body);
    if (!variables.input) return Response.json({ data: { repository: { ref: { target: { oid: 'test-head' } } } } });
    const { fileChanges, expectedHeadOid } = variables.input;
    if (expectedHeadOid !== 'test-head') throw Error('Wrong branch head');
    for (const file of fileChanges.additions) self.written[file.path] = file.contents;
    return Response.json({ data: { createCommitOnBranch: { commit: { oid: 'test-commit' } } } });
  };
}

async function pack(old) {
  const src = old ? baseline : process.cwd();
  const outdir = join(root, old ? 'v2' : 'v3');
  const manifest = JSON.parse(read(join(src, 'extension/manifest.chrome.json')));
  // Tests drive the command handler directly. Grant access only to the test server.
  manifest.version = old ? '0.2.11' : '0.3.0';
  manifest.host_permissions = ['http://127.0.0.1/*'];
  const background = read(join(src, 'src/background/index.js'))
    // Allow the upgrade test to install legacy data before the very first read.
    .replace('async function processSyncQueue() {', 'async function processSyncQueue() { if (self.deferSync) return;');
  const popup = read(join(src, 'src/popup/index.js'));
  const hooks = `
    import * as queue from '../utils/syncQueue.js';
    import * as images from '../utils/syncImages.js';
    import {saveSettings} from '../utils/storage.js';
    Object.assign(self, {queue, images, getSettings, saveSettings, buildUploadPlan, uploadSelectionToGitHub,
      processSyncQueue, enqueueSaveSelection, ${old ? '' : 'quickSave, handleCommand,'}
    });`;
  await build({
    entryPoints: { background: join(src,'src/background/index.js'), content: join(src,'src/content/index.js'),
      'popup/index': join(src, 'src/popup/index.js'), 'options/index': join(src, 'src/options/index.js') },
    bundle: true, outdir, nodePaths: [resolve('node_modules')],
    plugins: [{ name: 'isolated-test', setup(b) {
      b.onLoad({ filter: /background[\\/]index\.js$/ }, () => ({
        contents: '(' + fakeNetwork.toString() + ')();\n' + background + hooks, loader: 'js',
      }));
      b.onLoad({ filter: /quickCapture[.]js$/ }, ({path}) => ({
        // Expose the shadow tree only in this isolated build for Playwright clicks.
        contents: read(path).replace("mode: 'closed'", "mode: 'open'"), loader: 'js',
      }));
      b.onLoad({ filter: /popup[\\/]index\.js$/ }, () => ({
        contents: popup.replace('\ninit();', '\ninit().then(handleSave);')
          .replace("setStatus('statusQueued', 'success');",
            "globalThis.elapsed = performance.now(); setStatus('statusQueued', 'success');")
          .replace('await clearSaveDraft();', 'await clearSaveDraft(); await browser.storage.local.set({sample:globalThis.elapsed});'),
        loader: 'js',
      }));
    } }],
  });
  cpSync(join(src,'extension/assets'), join(outdir,'assets'), { recursive:true });
  for (const folder of ['popup','options']) cpSync(join(src,'src',folder,'index.html'),join(outdir,folder,'index.html'));
  writeFileSync(join(outdir,'manifest.json'),JSON.stringify(manifest));
  return outdir;
}

async function launch(outdir, profile = outdir + '-profile') {
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH || chromium.executablePath(),
    headless: true, args: ['--disable-extensions-except=' + outdir, '--load-extension=' + outdir,
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker', {timeout:10000});
    const page = ctx.pages()[0];
    await page.goto(url);
    await page.bringToFront();
    await page.evaluate(() => window.getSelection().selectAllChildren(document.querySelector('p')));
    await worker.evaluate(async () => {
      await self.saveSettings({github:{owner:'demo', repo:'test', branch:'main', token:'dummy'}});
      self.tab = (await chrome.tabs.query({active:true, currentWindow:true}))[0];
    });
    return { ctx, worker, page };
  } catch (error) {
    await ctx.close();
    throw error;
  }
}

async function compare(old) {
  const outdir = await pack(old);
  const { ctx, worker } = await launch(outdir);
  try {
    const evaluate = (fn, args) => worker.evaluate(fn, args);
    const samples = [];
    for (let i=0; i<22; i++) {
      const elapsed = await evaluate(async (old) => {
        const start = performance.now();
        if (!old) {
          await self.handleCommand('quick-save', self.tab);
          const elapsed = performance.now()-start;
          const row = (await queue.getSyncQueue()).find((row) => row.status === 'pending');
          if (row?.payload.content !== 'InfoFlow sample selection.') throw Error('Selection not saved');
          await queue.removeSyncItem(row.id);
          return elapsed;
        }
        await chrome.storage.local.remove('sample');
        const popup = await chrome.tabs.create({ active:false, url:chrome.runtime.getURL('popup/index.html') });
        try {
          while (performance.now()-start < 5000) {
            const {sample} = await chrome.storage.local.get('sample');
            if (sample && (await queue.getSyncQueue()).every(row => row.status === 'done')) return sample;
            await new Promise((ok) => setTimeout(ok,10));
          }
          throw Error('Popup timeout');
        } finally {
          await chrome.tabs.remove(popup.id);
          for (const job of await queue.getSyncQueue()) await queue.removeSyncItem(job.id);
        }
      }, old);
      if (i) samples.push(elapsed);
    }
    console.log(old ? 'old popup' : 'quick handler', 'median ms', med(samples), samples.map(Math.round));
    const times = [];
    for (const n of [0,4,10,20]) {
      const measurements = await evaluate(async ({n,delay,rounds}) => {
        const settings = await getSettings();
        const images = Array.from({length:n}, () => ({base64:btoa('x'.repeat(65536)),type:'image/png'}));
        const payload = {content:'Hello!',category:'Insight', images};
        payload.uploadPlan = buildUploadPlan(payload, settings);
        self.latency = delay;
        const ms = [];
        for (let i=0;i<rounds;i++) {
          self.calls=[]; self.written={};
          const start=performance.now();
          await uploadSelectionToGitHub(payload, settings);
          ms.push(performance.now()-start);
        }
        self.latency=0;
        return {ms, calls:calls.length, files:Object.keys(written).length};
      }, {n,delay,rounds});
      assert.equal(measurements.files,n+2);
      assert.equal(measurements.calls,old ? (n+2)*2 : 2);
      times.push({n, calls:measurements.calls, median:Math.round(med(measurements.ms))});
    }
    console.table(times);
    const formats = await evaluate(async () => {
      const sets = [];
      for (const outputFormats of ['json+md','md','json']) {
        for (const [content,n] of [['Text 👋',0],['Text',1],['中文',6],['',2]]) {
          const settings = { ...await getSettings(), outputFormats };
          const images = Array.from({length:n}, (_,i)=>({base64:btoa('file'+i),type:i?'image/png':'image/jpeg'}));
          const payload={ category:'示例/A',content,images,url:'https://example.org',notes:n?'备注':'',primaryIndex:n-1 };
          const plan = buildUploadPlan(payload,settings);
          const fixed = JSON.stringify(plan).replace(/\d{4}-\d\d-\d\dT[\d-]+Z-[a-z0-9]+/g,'stable');
          payload.uploadPlan = {...JSON.parse(fixed),savedAt:'2026-09-30T04:05:07.123Z'};
          self.written={};
          await uploadSelectionToGitHub(payload,settings);
          sets.push(self.written);
        }
      }
      return sets;
    });
    const concurrent = await evaluate(async () => {
      for (const job of await queue.getSyncQueue()) await queue.removeSyncItem(job.id);
      const rows = await Promise.all(Array.from({length:100},(_,i) =>
        queue.enqueueSync({content:'entry-'+i,category:'Insight'})));
      const jobs = await queue.getSyncQueue();
      await Promise.all([queue.completeSyncItem(jobs[0].id,{}),queue.enqueueSync({content:'extra',category:'Insight'})]);
      const mixed = await queue.getSyncQueue();
      return {returned:rows.length, kept:new Set(jobs.map(x=>x.payload.content)).size,
        finished:mixed.some(row=>row.status==='done'), extra:mixed.some(row=>row.payload.content==='extra')};
    });
    console.log('concurrency',concurrent);
    if (!old) assert.deepEqual(concurrent,{returned:100,kept:100,finished:true,extra:true});
    return {formats,times,capture:med(samples)};
  } finally { await ctx.close(); }
}

async function recovery() {
  // Upgrade an actual v1 image database + storage.local queue in the same profile.
  const extension = join(root, 'upgrade');
  const profile = join(root, 'migration-profile');
  const old = await launch(join(root,'v2'),join(root,'seed-profile'));
  let legacyRow;
  try {
    legacyRow = await old.worker.evaluate(async () => {
      const storageId = await images.putSyncImage(new Blob(['legacy bytes'],{type:'image/png'}));
      const job = queue.createSyncItem({category:'Prompt',content:'legacy',images:[{storageId,type:'image/png'}]});
      job.nextAttempt = Date.now()+3600000;
      await chrome.storage.local.set({syncQueue:[job]});
      const blob = await images.getSyncImage(storageId);
      return {job:(await chrome.storage.local.get('syncQueue')).syncQueue[0], bytes:await blob.text()};
    });
  } finally { await old.ctx.close(); }
  const ref = {id:legacyRow.job.id,storageId:legacyRow.job.payload.images[0].storageId};
  cpSync(join(root,'v3'),extension,{recursive:true});
  const bg = join(extension,'background.js');
  writeFileSync(bg, 'self.deferSync=true;\n'+read(bg));
  const session = await launch(extension,profile);
  try {
    const { worker, page } = session;
    await worker.evaluate(async ({job, bytes}) => {
      await chrome.storage.local.set({syncQueue:[job]});
      await new Promise((resolve,reject)=>{
        const req=indexedDB.open('infoflow-picker-sync-images',1);
        req.onerror=()=>reject(req.error);
        req.onupgradeneeded=()=>req.result.createObjectStore('images').put({
          bytes:new TextEncoder().encode(bytes).buffer,type:'image/png',
        },job.payload.images[0].storageId);
        req.onsuccess=()=>{req.result.close();resolve();};
      });
      self.deferSync=false;
    },legacyRow);
    const migrated = await worker.evaluate(async (ref) => {
      const [job] = await queue.getSyncQueue();
      const text = await (await images.getSyncImage(ref.storageId)).text();
      const legacy = await chrome.storage.local.get('syncQueue');
      return {id:job?.id,text,legacy};
    },ref);
    assert.deepEqual(migrated,{id:ref.id,text:'legacy bytes',legacy:{}});
    const commands = await worker.evaluate(() => chrome.commands.getAll());
    assert.equal(commands.find(c=>c.name==='quick-save')?.shortcut, 'Alt+S');
    await worker.evaluate(async () => {
      await quickSave(self.tab, 'menu selection', 'Prompt');
    });
    await page.getByRole('button',{name:'撤销'}).click({timeout:3000});
    await page.getByText('已撤销').waitFor({timeout:3000});
    assert.equal(await worker.evaluate(async()=> (await queue.getSyncQueue()).length),1);
    await worker.evaluate(() => chrome.tabs.sendMessage(self.tab.id,{type:'TOGGLE_PICKER',label:'Clip'}));
    await page.evaluate(() => window.getSelection().selectAllChildren(document.querySelector('p')));
    await page.getByRole('button',{name:'Clip'}).click({timeout:3000});
    await page.getByText('已存至本地 · Prompt').waitFor({timeout:3000});
    await page.getByRole('button',{name:'撤销'}).click({timeout:3000});
    await page.getByText('已撤销').last().waitFor({timeout:3000});
    const failed = await worker.evaluate(async (ref) => {
      self.offline=true;
      await queue.updateSyncItem(ref.id,{nextAttempt:0});
      await processSyncQueue();
      const [job]=await queue.getSyncQueue();
      if(job.status!=='failed') throw Error('Expected offline failure');
      // Simulate losing the worker part-way through a retry.
      await queue.updateSyncItem(ref.id,{status:'uploading',nextAttempt:0});
      return job.payload.uploadPlan;
    },ref);
    assert.ok(failed.jsonPath);
  } finally { await session.ctx.close(); }
  const restarted = await launch(extension,profile);
  try {
    const result = await restarted.worker.evaluate(async (ref) => {
      self.deferSync=false;
      await processSyncQueue();
      for (let i=0;i<100;i++) {
        const jobs=await queue.getSyncQueue();
        if (jobs.length===1 && jobs[0].status==='done') {
          const cleaned=await images.getSyncImage(ref.storageId).then(()=>false,()=>true);
          return {id:jobs[0].id,cleaned,files:Object.keys(written).length};
        }
        await new Promise(ok=>setTimeout(ok,30));
      }
      throw Error('Recovery timeout');
    },ref);
    assert.deepEqual(result,{id:ref.id,cleaned:true,files:3});
    console.log('Upgrade, Alt+S registration, picker, undo, offline failure, restart and image cleanup passed.');
  } finally { await restarted.ctx.close(); }
}

try {
  mkdirSync(baseline);
  execFileSync('git',['archive','--format=tar','-o',join(root,'base.tar'),'51f42bf','extension','src']);
  execFileSync('tar',['-xf',join(root,'base.tar'),'-C',baseline]);
  if (process.env.RECOVERY_ONLY) {
    await pack(true); await pack(false); await recovery();
  } else {
    const before=await compare(true);
    const after=await compare(false);
    assert.deepEqual(after.formats,before.formats);
    await recovery();
    console.log('12 format cases byte-identical. Capture ratio',before.capture/after.capture);
    console.log('Simulated RTT',delay,'ms, rounds',rounds,'ratios',after.times.map((r,i)=>before.times[i].median/r.median));
  }
} finally {
  server.close();
  try { rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:300}); } catch (e) { console.warn(e.message); }
}
