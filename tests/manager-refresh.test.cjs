'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {Service}=require('../core/service.cjs');
const {RequirementsSync}=require('../core/requirements-sync.cjs');
const {STAGES}=require('../core/rules.cjs');
const {workbook}=require('../operator/test-fixture.cjs');
const {identifyWorkbook,workflowFields}=require('../core/workbook.cjs');
const {digest}=require('../core/store.cjs');

async function fixture(t){
 const base=await fs.mkdtemp(path.join(os.tmpdir(),'refresh-scope-'));
 const taskRoot=path.join(base,'tasks'),assetRoot=path.join(base,'assets');
 await fs.mkdir(taskRoot);await fs.mkdir(assetRoot);
 const service=new Service(path.join(base,'db'));
 const {nas,store}=service;
 t.after(async()=>{
  await service.stop();
  assert.equal(path.dirname(base),path.resolve(os.tmpdir()));
  assert.ok(path.basename(base).startsWith('refresh-scope-'));
  await fs.rm(base,{recursive:true,force:true});
 });
 await nas.connect({taskRoot,assetRoot});
 const sync=service.requirementsSync=new RequirementsSync(service);
 store.put('setting','requirementsInitialScan',{root:taskRoot});
 async function create(label,state,sealed){
  const id=randomUUID(),data=identifyWorkbook(workbook(),id);
  const task={id,filename:label+'-test.xlsx',workbookTaskId:id,workbookHash:digest(data),
    workflowFields:workflowFields(data),version:1,items:[],sealed,state};
  store.put('task',id,task);
  const target=nas.taskPath(task);await fs.writeFile(target,data);
  return target;
 }
 const active=await create('active',1,false),pending=await create('pending',4,false),sealed=await create('sealed',4,true);
 return {service,store,sync,taskRoot,active,pending,sealed};
}
test('ordinary refresh lists active stages once, avoids sealed folders and rereads only changed files',async t=>{
 const {service,sync,active,pending,sealed,taskRoot}=await fixture(t);
 const dirs=[],reads=[],originalList=fs.readdir,originalRead=fs.readFile;
 t.mock.method(fs,'readdir',async(f,...args)=>{dirs.push(f);return originalList(f,...args)});
 t.mock.method(fs,'readFile',async(f,...args)=>{if(f.endsWith('.xlsx'))reads.push(f);return originalRead(f,...args)});
 const assets=t.mock.method(service.assets,'reconcileMissingAssets',async()=>({changed:0}));
 const first=await sync.check();assert.ok(first.checked,first.error);
 assert.deepEqual(reads.sort(),[active,pending].sort());
 assert.deepEqual(dirs,STAGES.slice(0,4).map(s=>path.join(taskRoot,s)));
 reads.length=dirs.length=0;
 const [a,b]=await Promise.all([sync.check(true),sync.check(true)]);
 assert.equal(a,b);assert.equal(a.changed,0);
 assert.deepEqual(reads,[]);assert.equal(dirs.length,4);assert.equal(assets.mock.callCount(),0);
 const later=new Date(Date.now()+4000);await fs.utimes(active,later,later);
 await sync.check(true);assert.deepEqual(reads,[active]);
 reads.length=0;
 const completed=await sync.check(true,{includeCompleted:true});
 assert.ok(completed.checked,completed.error);assert.ok(reads.includes(sealed));assert.ok(reads.includes(pending));
 assert.equal(assets.mock.callCount(),1);
});
test('five-stage duplicate check on a targeted action reads no unrelated workbook and starts no global discovery',async t=>{
 const {sync,service,store,active}=await fixture(t);
 const task=store.all('task').find(t=>t.state===1);
 const reads=[],read=fs.readFile;
 t.mock.method(fs,'readFile',async(f,...args)=>{if(f.endsWith('.xlsx'))reads.push(f);return read(f,...args)});
 const discovery=t.mock.method(service,'scanExisting',async()=>{throw Error('unexpected discovery')});
 assert.equal((await sync.checkTask(task.id)).checked,true);
 assert.deepEqual(reads,[active]);assert.equal(discovery.mock.callCount(),0);
});
test('idle maintenance does not enumerate completed history, and rechecks outstanding NAS cleanup once',async t=>{
 const {service,store,taskRoot}=await fixture(t);
 store.atomic(()=>{
  for(let n=0;n<5000;n++){
   const id=randomUUID();
   store.put('job',id,{id,kind:'workbook',status:n%2?'done':'rolled-back',backup:path.join(taskRoot,id+'.bak')});
  }
 });
 const all=store.all.bind(store);
 t.mock.method(store,'all',kind=>{
  assert.notEqual(kind,'job','must not load history');
  assert.notEqual(kind,'upload','must not load uploads');
  return all(kind);
 });
 const stat=fs.lstat,hits=[];
 t.mock.method(fs,'lstat',async(f,...args)=>{if(f.endsWith('.bak'))hits.push(f);return stat(f,...args)});
 await service.retryArchives();assert.deepEqual(hits,[]);
 const id=randomUUID(),backup=path.join(taskRoot,id+'.bak');
 store.put('job',id,{id,kind:'workbook',status:'done',backup,cleanupPending:true});
 await service.retryArchives();await service.retryArchives();
 assert.deepEqual(hits,[backup]);assert.equal(store.get('job',id).cleanupPending,false);
});
