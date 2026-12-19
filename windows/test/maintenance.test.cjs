const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { storageInfo, clearCache, newer, selectRelease, downloadUpdate } = require('../maintenance.cjs');
const { whileIdle, alignLocal } = require('../lyrics-engine.cjs');
test('storage cleanup is restricted to selected cache; preserves library and runtime', async t => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'puro-cache-test-'));
 t.after(() => fs.rm(root, { recursive: true, force: true }));
 for (const folder of ['stems','lyrics-model','lyrics-python-v1','IndexedDB']) { await fs.mkdir(path.join(root,folder)); await fs.writeFile(path.join(root,folder,'keep'), 'abc'); }
 const sizes = await storageInfo(root); assert.equal(sizes.stems,3); assert.equal(sizes.models,3);
 await clearCache(root,'stems'); assert.equal((await storageInfo(root)).stems,0);
 assert.equal(await fs.readFile(path.join(root,'IndexedDB','keep'),'utf8'),'abc');
 await assert.rejects(clearCache(root,'../IndexedDB')); await assert.rejects(clearCache(root,'runtime'));
 await whileIdle(async () => {
  await assert.rejects(alignLocal({}, {}), /синхронизируется/);
  await assert.rejects(whileIdle(async () => {}), /Дождитесь/);
 });
 await whileIdle(async () => {});
});
test('update selection compares numeric Windows versions and excludes drafts/prereleases', () => {
 assert(newer('1.16.0','1.9.0')); assert(!newer('1.16.0','1.16.0')); assert(!newer('../x','1.16.0'));
 const r = version => ({ tag_name: 'windows-'+version, assets: [{name:'PuroCielo-Setup.exe'}] });
 assert.equal(selectRelease([r('1.9.0'),r('1.16.0'),{...r('9.0.0'),prerelease:true},{...r('8.0.0'),draft:true}], '1.15.0').version,'1.16.0');
 assert.equal(selectRelease([r('1.16.0')], '1.16.0'),null);
});
test('installer download verifies SHA256 and size, and rejects foreign URLs before fetching', async t => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(),'puro-update-test-'));
 t.after(() => fs.rm(root,{recursive:true,force:true}));
 const bytes=Buffer.from('test installer bytes'), originalFetch=global.fetch;
 t.after(() => { global.fetch=originalFetch; });
 global.fetch=async () => new Response(bytes);
 const release={version:'1.16.0',asset:{browser_download_url:'https://github.com/PuroCielo/PuroCielo/releases/download/windows-1.16.0/PuroCielo-Setup.exe',size:bytes.length,digest:'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex')}};
 const file=await downloadUpdate(release,root); assert.deepEqual(await fs.readFile(file),bytes);
 await assert.rejects(downloadUpdate({...release,asset:{...release.asset,digest:'sha256:'+'0'.repeat(64)}},root),/Проверка/);
 assert(!((await fs.readdir(path.join(root,'updates'))).some(f=>f.endsWith('.partial'))));
 await assert.rejects(downloadUpdate({...release,asset:{...release.asset,browser_download_url:'https://other.test/setup.exe'}},root),/подлинность/);
});
test('verified update is reused, launched in update mode, and rejected after tampering', async t => {
  const { installUpdate, cleanInstalledUpdates } = require('../maintenance.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'puro-staged-'));
  const original = global.fetch;
  t.after(async () => { global.fetch = original; await fs.rm(root,{recursive:true,force:true}); });
  const bytes = Buffer.from('mock setup');
  const release = {version:'1.24.0',asset:{
    browser_download_url:'https://github.com/PuroCielo/PuroCielo/releases/download/windows-1.24.0/PuroCielo-Setup.exe',
    size:bytes.length,digest:'sha256:'+crypto.createHash('sha256').update(bytes).digest('hex')
  }};
  global.fetch = async () => new Response(bytes);
  const target = await downloadUpdate(release,root);
  global.fetch = async () => { throw Error('duplicate download'); };
  await cleanInstalledUpdates(root,'1.23.1');
  assert.equal(await downloadUpdate(release,root),target);
  let starts=0;
  const launch = (file,args,opts) => {
    starts++;
    assert.equal(file,target);
    assert.deepEqual(args,['/S','--updated','--force-run']);
    assert.equal(opts.detached,true);
    const child = new (require('node:events').EventEmitter)();
    child.unref=()=>{};
    process.nextTick(()=>child.emit('spawn'));
    return child;
  };
  await installUpdate(release,root,launch);
  await fs.writeFile(target,Buffer.alloc(bytes.length));
  await assert.rejects(installUpdate(release,root,launch),/проверку/);
  assert.equal(starts,1);
  await cleanInstalledUpdates(root,'1.24.0');
  await assert.rejects(fs.stat(target),{code:'ENOENT'});
});
