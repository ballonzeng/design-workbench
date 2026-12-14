'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const {digest} = require('./store.cjs');

const GiB = 1024 ** 3;
const DAY = 86400000;
const FILES = ['before.xlsx', 'after.xlsx'];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const kind = 'managedJournalV2';

// Never infer ownership from a directory name. Only files written by this
// workspace, explicitly registered in SQLite, may be considered for retention.
async function directory(base, create=false) {
  if (!path.isAbsolute(base) || path.resolve(base)!==base ||
      (process.platform==='win32' && !/^[a-z]:\\/i.test(base))) throw Error('请选择本机磁盘上的备份目录');
  const root=path.parse(base).root;
  let current=root;
  for (const part of base.slice(root.length).split(path.sep).filter(Boolean)) {
    current=path.join(current,part);
    if (create) {
      try { await fs.mkdir(current,{mode:0o700}); }
      catch (e) { if(e.code!=='EEXIST') throw e; }
    }
    const st=await fs.lstat(current);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error('备份路径不能包含目录链接');
  }
  return base;
}

function retryKey(oldTask,next,patch,event) {
  // Compare the source and complete write intent, not ZIP timestamps.
  // Include the operation's identity and the rating cells affected by rollback.
  const asset=event.body?.assetId;
  if(['asset-archived','sealed'].includes(event.kind)&&!asset)return null;
  const resetRows=event.kind==='rollback'&&oldTask.state!==next.state?next.items.map(i=>i.row):null;
  return digest(JSON.stringify([oldTask.id,oldTask.workbookHash,oldTask.state,oldTask.filename,
    next.id,next.state,next.filename,next.workbookTaskId,event.kind,asset,resetRows,patch]));
}

class WorkbookJournals {
  constructor(store,defaultRoot) {
    this.store=store;
    this.workspace=digest(path.resolve(store.dir)).slice(0,20);
    this.defaultRoot=path.resolve(defaultRoot);
    this.lastError=null;
    this.lastRun=null;
    this.due=false;
  }
  options() {
    return {root:this.defaultRoot,days:7,limitGB:3,...this.store.get('setting','journalPolicyV2')};
  }
  folder(base) { return path.join(base,'workbooks-v2',this.workspace); }
  async configure({root,days,limitGB}) {
    if(!Number.isInteger(days)||days<1||days>365||!Number.isInteger(limitGB)||limitGB<1||limitGB>100)
      throw Error('保留时间请填写 1 至 365 天，容量请填写 1 至 100 GB');
    if(typeof root!=='string'||!path.isAbsolute(root))throw Error('请先选择本地目录');
    const next={root:path.resolve(root),days,limitGB};
    const dir=await directory(this.folder(next.root),true);
    const probe=path.join(dir,'.probe-'+crypto.randomUUID());
    await fs.writeFile(probe,'ok',{flag:'wx'});
    await fs.unlink(probe);
    this.store.put('setting','journalPolicyV2',next);
    this.due=true;
    this.lastError=null;
    return this.summary();
  }
  summary() {
    const {count,bytes}=this.store.db.prepare("SELECT count(*) AS count,coalesce(sum(json_extract(body,'$.bytes')),0) AS bytes FROM records WHERE kind=?").get(kind);
    return {...this.options(),bytes,count,lastRun:this.lastRun,error:this.lastError};
  }
  async checkedFiles(row) {
    if(!uuid.test(row.id)||row.workspace!==this.workspace)throw Error('备份标识异常');
    const dir=await directory(path.join(this.folder(row.root),row.id));
    const names=await fs.readdir(dir);
    if(names.length!==2||FILES.some(f=>!names.includes(f)))throw Error('备份目录内容已变化');
    const out=[];
    for(const [i,name] of FILES.entries()){
      const file=path.join(dir,name),st=await fs.lstat(file);
      if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size!==row.sizes[i])throw Error('备份文件属性已变化');
      const data=await fs.readFile(file);
      if(digest(data)!==row.hashes[i])throw Error('备份校验失败');
      out.push({file,data});
    }
    return {dir,out};
  }
  async prepare(id,original,encode,key) {
    const {root}=this.options();
    try {
      if(key){
        const oldHash=digest(original);
        const cached=this.store.all(kind).find(r=>r.root===root&&r.key===key&&r.hashes[0]===oldHash&&r.workspace===this.workspace);
        if(cached){
          const {dir,out}=await this.checkedFiles(cached);
          return {dir,bytes:out[1].data,row:{...cached,at:Date.now()}};
        }
      }
      const bytes=encode();
      const parent=await directory(this.folder(root),true);
      const dir=path.join(parent,id);
      await fs.mkdir(dir,{mode:0o700});
      const row={id,workspace:this.workspace,root,key,at:Date.now(),bytes:original.length+bytes.length,
        sizes:[original.length,bytes.length],hashes:[digest(original),digest(bytes)]};
      // On a partial write keep a protected record for inspection.
      this.store.put(kind,id,{...row,key:null,incomplete:true});
      await fs.writeFile(path.join(dir,FILES[0]),original,{flag:'wx'});
      await fs.writeFile(path.join(dir,FILES[1]),bytes,{flag:'wx'});
      return {dir,bytes,row};
    }catch(error){
      this.lastError='无法写入或核对本机备份，请检查磁盘和备份目录。'+error.message;
      throw Error(this.lastError,{cause:error});
    }
  }
  register(row,job) {
    this.store.atomic(()=>{
      this.store.put(kind,row.id,row);
      this.store.put('job',job.id,{...job,journalId:row.id});
    });
    this.lastError=null;
    this.due=true;
  }
  eligible(row){
    if(row.incomplete||row.workspace!==this.workspace||!uuid.test(row.id))return false;
    const jobs = this.store.db.prepare(`SELECT body FROM records WHERE kind='job'
      AND json_extract(body,'$.journalId') IS NOT NULL AND json_extract(body,'$.journalId')=?`).all(row.id).map(r=>JSON.parse(r.body));
    if(!jobs.length||jobs.some(j=>!['done','rolled-back'].includes(j.status)||j.cleanupPending||j.cleanupError||j.recoveryBlocked||
       j.originalHash!==row.hashes[0]||j.nextHash!==row.hashes[1]))return false;
    if(jobs.some(j=>j.status==='done'&&j.error))return false;
    // A failed attempt stays protected until the same publication has succeeded.
    if(jobs.some(j=>j.error)&&!jobs.some(j=>j.status==='done'))return false;
    for(const j of jobs){
      if(this.store.preparedJobs().some(p=>p.next?.id===j.next.id))return false;
      const t=this.store.get('task',j.next.id);
      if(!t||t.blocked||t.workbookSyncIssue||t.assetSyncIssue)return false;
      const uploadId=j.event?.body?.assetId;
      if(uploadId&&this.store.get('upload',uploadId)?.status!=='done')return false;
    }
    return true;
  }
  // Called only under the single writer queue. Age and size are soft limits:
  // recovery and changed files always win. A pass is bounded to avoid stalls.
  async prune({manual=false,now=Date.now(),batch=12}={}) {
    const options=this.options(),rows=this.store.all(kind).sort((a,b)=>a.at-b.at);
    let bytes=rows.reduce((s,r)=>s+r.bytes,0),removed=0,freed=0,protectedCount=0;
    const limit=options.limitGB*GiB;
    this.due=false;
    let error=null,tries=0;
    for(const row of rows){
      if(!manual&&row.at>now-options.days*DAY&&bytes<=limit)break;
      if(!this.eligible(row)){protectedCount++;continue}
      if(removed>=batch){this.due=true;break}
      if(++tries>batch+5){error='多组备份异常，已暂停本次清理。请核对备份目录。';break}
      try{
        const {dir,out}=await this.checkedFiles(row);
        if(!this.eligible(row)){protectedCount++;continue}
        for(const {file} of out)await fs.unlink(file);
        await fs.rmdir(dir);
        this.store.remove(kind,row.id);
        bytes-=row.bytes;freed+=row.bytes;removed++;
      }catch(e){protectedCount++;error='部分备份未清理，已保留记录。'+e.message}
    }
    this.lastRun={at:now,removed,freed,protectedCount,error};
    return this.lastRun;
  }
}
module.exports={WorkbookJournals,retryKey};
