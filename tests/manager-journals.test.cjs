'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const path = require('node:path');
const os = require('node:os');
const {Service} = require('../core/service.cjs');
const {STAGES} = require('../core/rules.cjs');
const {digest} = require('../core/store.cjs');
const {workbook} = require('../operator/test-fixture.cjs');
const {identifyWorkbook} = require('../core/workbook.cjs');

const manager={role:'manager',personId:'zeng'};
const designer={role:'designer',personId:'hong'};
async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'managed-history-'));
 const dir=path.join(root,'db'),journalRoot=path.join(root,'local-archive');
 const service=new Service(dir,{journalRoot});
 const {store,journals,nas,assets}=service;
 t.after(async()=>{
  await service.stop();
  assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('managed-history-'));
  await fs.rm(root,{recursive:true,force:true});
 });
 const taskRoot=path.join(root,'tasks'),assetRoot=path.join(root,'assets');
 await fs.mkdir(taskRoot);await fs.mkdir(assetRoot);
 await nas.connect({taskRoot,assetRoot});
 const id=crypto.randomUUID(),bytes=identifyWorkbook(workbook(),id);
 const task={id,version:1,state:4,sealed:false,owner:'hong',items:[],filename:'synthetic.xlsx',workbookHash:digest(bytes),workbookTaskId:id};
 store.put('task',id,task);
 const source=path.join(taskRoot,STAGES[4],task.filename);
 await fs.writeFile(source,bytes);
 const sync=(event={kind:'review',body:{}},patch={})=>nas.sync(task,{...task,version:2},patch,{...event,actor:'hong'});
 return {service,store,journals,assets,nas,dir,journalRoot,source,bytes,task,sync,root};
}

test('managed Excel copies go to the chosen disk; ordinary aging and explicit cleanup leave legacy and unrelated files intact',async t=>{
 const {journals,store,service,dir,root,journalRoot,bytes,sync,source}=await fixture(t);
 const legacy=path.join(dir,'journals','old');
 await fs.mkdir(legacy,{recursive:true});await fs.writeFile(path.join(legacy,'before.xlsx'),bytes);
 assert.deepEqual(journals.options(),{root:journalRoot,days:7,limitGB:3});
 await sync();
 const row=store.all('managedJournalV2')[0],folder=path.join(journals.folder(journalRoot),row.id);
 assert.deepEqual(await fs.readFile(path.join(folder,'before.xlsx')),bytes);
 assert.equal((await journals.prune()).removed,0);
 assert.equal((await journals.prune({now:row.at+8*86400000})).removed,1);
 await assert.rejects(fs.stat(folder),{code:'ENOENT'});
 assert.deepEqual(await fs.readFile(source),bytes);
 assert.deepEqual(await fs.readFile(path.join(legacy,'before.xlsx')),bytes);
 const settings={root:path.join(root,'alternate'),days:10,limitGB:2};
 await service.call(manager,'journal-configure',settings);
 assert.deepEqual(journals.options(),settings);
 await sync();
 await assert.rejects(service.call(manager,'journal-clean',{}),/确认/);
 const cleaned=await service.call(manager,'journal-clean',{confirmed:true});
 assert.equal(cleaned.removed,1);
 assert.equal(store.all('job').length,2);
 assert.equal(journals.summary().count,0);
});
test('only a local manager can configure or remove backup files; invalid policies do not replace the old settings',async t=>{
 const {service,journals}=await fixture(t),old=journals.options();
 for(const actor of [designer,{...manager,tokenHash:'remote'}]){
  for(const cmd of ['journal-clean','journal-configure','archive-resume'])
   await assert.rejects(service.call(actor,cmd,{...old,confirmed:true}),e=>e.status===403);
  assert.equal(service.snapshot(actor).journalPolicy,undefined);
 }
 for(const update of [{days:0},{limitGB:-1},{days:2.5},{root:'relative'}])
  await assert.rejects(service.call(manager,'journal-configure',{...old,...update}));
 assert.deepEqual(journals.options(),old);
});
test('interrupted, blocked, foreign and externally modified journals survive manual and automatic cleanup',async t=>{
 const {journals,store,sync,journalRoot,task}=await fixture(t);
 await sync();
 const row=store.all('managedJournalV2')[0],folder=path.join(journals.folder(journalRoot),row.id);
 const job=store.all('job')[0];
 for(const change of [{status:'prepared'},{status:'rolled-back',error:'EBUSY'},{cleanupPending:true},{cleanupError:'permission'},{recoveryBlocked:true}]){
  store.put('job',job.id,{...job,...change});
  assert.equal((await journals.prune({manual:true})).removed,0);
 }
 store.put('job',job.id,job);
 store.put('task',task.id,{...task,blocked:'pending'});
 assert.equal((await journals.prune({manual:true})).removed,0);
 store.put('task',task.id,task);
 await fs.writeFile(path.join(folder,'unrelated.txt'),'keep');
 assert.equal((await journals.prune({manual:true})).removed,0);
 await fs.unlink(path.join(folder,'unrelated.txt'));
 await fs.writeFile(path.join(folder,'after.xlsx'),Buffer.alloc(row.sizes[1]));
 assert.equal((await journals.prune({now:row.at+9*86400000})).removed,0);
 assert.equal((await fs.stat(path.join(folder,'before.xlsx'))).size,row.sizes[0]);
});
test('quota evicts the oldest safe pair first and never spends the recovery reserve',async t=>{
 const {journals,sync,store}=await fixture(t);
 await sync();await sync({kind:'assign',body:{}});
 const rows=store.all('managedJournalV2').sort((a,b)=>a.at-b.at);
 const options=journals.options();
 t.mock.method(journals,'options',()=>({...options,limitGB:rows[1].bytes/(1024**3)}));
 assert.equal((await journals.prune()).removed,1);
 assert.deepEqual(store.all('managedJournalV2').map(r=>r.id),[rows[1].id]);
});
test('an unavailable backup disk stops publication before the source is moved',async t=>{
 const {sync,source,bytes,store,journalRoot}=await fixture(t);
 await fs.writeFile(journalRoot,'not a directory');
 await assert.rejects(sync(),/备份/);
 assert.deepEqual(await fs.readFile(source),bytes);
 assert.equal(store.all('job').length,0);
});
test('EPERM on the same upload persists the three-attempt pause, reuses a pair, and resumes exactly once',async t=>{
 const {store,assets,task,source,sync,journals,service}=await fixture(t);
 const id=crypto.randomUUID(),event={kind:'asset-archived',body:{assetId:id}};
 store.put('upload',id,{id,actor:'hong',taskId:task.id,status:'publishing',files:[],received:{}});
 const rename=fs.rename;
 const fault=t.mock.method(fs,'rename',async(from,to)=>{
  if(from===source)throw Object.assign(Error('EPERM rename'),{code:'EPERM',syscall:'rename'});
  return rename(from,to);
 });
 let attempts=0;
 t.mock.method(assets,'commitLocked',async()=>{
  attempts++;
  const result=await sync(event,{L4:'simulated delivery'});
  store.put('upload',id,{...store.get('upload',id),status:'done',error:null});
  return result;
 });
 for(let i=1;i<=3;i++){
  assert.equal(await assets.retryPending(task.id),0);
  assert.equal(store.get('upload',id).retryFailures,i);
  assert.equal(journals.summary().count,1);
 }
 assert.equal(assets.paused().length,1);
 assert.equal((await journals.prune({manual:true})).removed,0);
 fault.mock.restore();
 for(let n=0;n<10;n++)await assets.retryPending();
 assert.equal(attempts,3);
 assert.equal(store.all('job').filter(j=>j.status==='rolled-back').length,3);
 const result=await service.call(manager,'archive-resume',{uploadId:id});
 assert.equal(result.restored,1);assert.equal(attempts,4);
 assert.equal(assets.paused().length,0);
 assert.equal(new Set(store.all('job').map(j=>j.journalId)).size,1);
 assert.equal(store.events(task.id).length,1);
 assert.equal((await journals.prune({manual:true})).removed,1);
});
