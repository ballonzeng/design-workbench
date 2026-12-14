'use strict';
(()=>{
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon=name=>'<i data-lucide="'+name+'" aria-hidden="true"></i>',fmt=n=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:2}).format(n||0);
const states=['待分配','待设计','设计中','待确认','已完结'],stateIcons=['inbox','circle-dot','pen-tool','message-circle','circle-check'];
const TASK_ROOT='\\\\Kyuan_NAS\\任务对接库',ASSET_ROOT='\\\\Kyuan_NAS\\共享产品主图及详情\\00.设计资产库';
let data={role:'manager',tasks:[],people:[],rates:[],categories:[],connection:{online:false},nasStatus:{connected:false}},view='team',filter='all',person=null,query='',assets=[],assetScope='all',productGroups=[],lastInput='keyboard',dialogContext=null,toastTimer,sheetMotion,first=true,clockOffset=0;
const connected=()=>data.connection?.online&&data.nasStatus?.connected,manager=()=>data.role==='manager',now=()=>Date.now()+clockOffset;
let composingSearch=false,assetPeriod='all',assetPerson='',assetDate='';
const flowReminders=new Map();
let uploadJob=null;
let managerConnectionStatus='';
const pageLoads={assets:{busy:false,error:''},products:{busy:false,error:''}};
let reviewFilters=null,reviewResult=null,reviewBusy=false,reviewRefreshing=false,reviewError='',reviewQuery='',reviewRequest=0,reviewResultKey='',reviewPage=1,reviewTimer;
const reviewPageSize=40;
function drawUpload(){
 let box=$('#background-upload');if(!box){box=document.createElement('aside');box.id='background-upload';box.setAttribute('aria-live','polite');document.body.append(box)}
 if(!uploadJob){box.hidden=true;return}box.hidden=false;const j=uploadJob;
 box.innerHTML='<div class="progress-label"><strong>'+esc(j.status==='running'?'正在后台上传':j.status==='error'?'上传未完成':j.status==='waiting'?'等待自动归档':'上传完成')+'</strong>'+(j.status==='running'?'<span class="spinner"></span>':button('关闭','upload-dismiss'))+'</div><p>'+esc(j.title)+'</p><div class="progress-label"><span>'+esc(j.phase)+'</span><b>'+j.percent+'%</b></div><div class="progress-track"><div style="width:'+j.percent+'%"></div></div><small>'+(j.status==='running'?'可以切换页面，请保持软件运行。':['error','waiting'].includes(j.status)?esc(j.error):'所选产物已归档；全部上传后，请完成封存。')+'</small>'+(j.status!=='running'?button(j.status==='error'?'重新选择并上传':'返回任务','upload-task'):'');
}
async function loadPage(next,force=false){
 const state=pageLoads[next];if(!state||state.busy)return;state.busy=true;state.error='';render();
 try{const result=await api(next==='assets'?'assets':'product-groups',{force});if(next==='assets')assets=result;else productGroups=result}
 catch(e){state.error=e.message}finally{state.busy=false;if(view===next)render()}
}
const dayKey=value=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
const byteText=n=>n>=1024**3?fmt(n/1024**3)+' GB':n>=1024**2?fmt(n/1024**2)+' MB':fmt(n/1024)+' KB';
function assetRange(){
 const anchor=assetDate||dayKey(now()),start=new Date(anchor+'T00:00:00+08:00');let from=+start,to=from+86400000;
 if(assetPeriod==='week'){const weekday=new Date(from+8*3600000).getUTCDay();from-=((weekday+6)%7)*86400000;to=from+7*86400000}
 if(assetPeriod==='month'){from=Date.parse(anchor.slice(0,7)+'-01T00:00:00+08:00');const d=new Date(from+8*3600000);to=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1)-8*3600000}
 return {from,to};
}
const peopleName=id=>data.people?.find(p=>p.id===id)?.name||(data.person?.id===id?data.person.name:'未分配');
const taskName=t=>t.title||t.product;
const points=t=>Math.round(t.items.reduce((n,i)=>n+i.points,0)*100)/100;
const month=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'}).format(new Date(now()));
const dateTime=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';
const timeText=ms=>{const minutes=Math.floor(Math.max(0,ms)/60000);return minutes<60?minutes+' 分钟':Math.floor(minutes/60)+' 小时 '+minutes%60+' 分钟'};
const designDurationText=t=>{const d=t.designTiming;return d&&Number.isFinite(d.displayMs)?d.label+' '+timeText(d.displayMs):'有效设计耗时未记录'};
const taskIssue=t=>t?.workbookSyncIssue||t?.assetSyncIssue;
const managerCanFinishArchive=t=>manager()&&t?.state===4&&!t.sealed&&(t.deliveries||[]).length>0&&data.people.some(p=>p.id===t.owner&&p.removed);
const issueText=t=>{const issue=taskIssue(t);return issue?issue.stage+' · '+issue.message:''};
function icons(){window.lucide?.createIcons({attrs:{'aria-hidden':'true'}})}
function syncBadge(){if(!data.connection?.online){$('#nas-badge').innerHTML='<span class="status-dot"></span>离线 · 显示上次同步数据';return}const ok=data.nasStatus?.connected&&!data.workbookSync?.error;$('#nas-badge').innerHTML='<span class="status-dot '+(ok?'online':'')+'"></span>'+(data.nasStatus?.connected?(data.workbookSync?.error?'NAS 同步异常':data.workbookSync?.lastCheckedAt?'同步于 '+dateTime(data.workbookSync.lastCheckedAt):'NAS 已连接 · 待检查'):'NAS 待连接')}
async function api(command,payload={}){const result=await window.workbench.call(command,payload);if(!result.ok)throw Error(result.error);return result.value}
function toast(message,error=false){clearTimeout(toastTimer);const box=$('#toast');box.textContent=message;box.classList.toggle('error',error);box.hidden=false;toastTimer=setTimeout(()=>box.hidden=true,error?7000:3500)}
function errorBox(message){const target=$('#sheet-error');if(target){target.textContent=message;target.hidden=false;$('#sheet-footer').hidden=false}else toast(message,true)}
function button(label,command,extra='',primary=false,disabled=false){return '<button class="button'+(primary?' primary':'')+'" data-command="'+command+'" '+extra+(disabled?' disabled':'')+'>'+label+'</button>'}
function empty(title,copy,action=''){return '<div class="empty">'+icon('layers-2')+'<h2>'+title+'</h2><p>'+copy+'</p>'+action+'</div>'}
function heading(title,description,actions='',eyebrow='DESIGN WORKSPACE'){return '<div class="page-heading"><div><p class="eyebrow">'+eyebrow+'</p><h1>'+title+'</h1><p class="description">'+description+'</p></div><div class="heading-actions">'+actions+'</div></div>'}
function reviewMonth(offset=0){const d=new Date(month()+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+offset);return d.toISOString().slice(0,10)}
function initReview(){if(!reviewFilters)reviewFilters={frequency:'month',anchor:reviewMonth(-1),basis:'completed',personId:'',state:'all'};if(data.people.some(p=>p.id===reviewFilters.personId&&p.removed))reviewFilters.personId=''}
const reviewDate=t=>Number.isFinite(t)?new Date(t).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'未记录';
function scheduleReview({resetPage=true}={}){clearTimeout(reviewTimer);reviewRequest++;reviewBusy=true;reviewRefreshing=!resetPage&&!!reviewResult&&reviewResultKey===JSON.stringify({...reviewFilters,query:reviewQuery});reviewError='';if(resetPage)reviewPage=1;reviewTimer=setTimeout(()=>{if(view==='review')loadReview({resetPage})},220)}
async function loadReview({resetPage=true}={}){
 initReview();clearTimeout(reviewTimer);const request=++reviewRequest,requestFilters={...reviewFilters,query:reviewQuery};reviewBusy=true;reviewRefreshing=!resetPage&&!!reviewResult&&reviewResultKey===JSON.stringify({...reviewFilters,query:reviewQuery});reviewError='';if(resetPage)reviewPage=1;if(view==='review')render();
 try{const result=await api('task-review',requestFilters);if(request===reviewRequest){reviewResult=result;reviewResultKey=JSON.stringify(requestFilters)}}
 catch(e){if(request===reviewRequest)reviewError=e.message}
 finally{if(request===reviewRequest){reviewBusy=false;if(view==='review')render()}}
}
function reviewSelect(id,label,options,value){return '<label class="field"><span>'+label+'</span><select id="'+id+'">'+options.map(([v,l])=>'<option value="'+esc(v)+'"'+(String(value)===String(v)?' selected':'')+'>'+esc(l)+'</option>').join('')+'</select></label>'}
function reviewCalendar(field,label,value,mode='day'){return '<label class="field"><span>'+label+'</span><button type="button" class="calendar-trigger" data-calendar="review-'+field+'" data-mode="'+mode+'" value="'+esc(value)+'" aria-label="'+label+'">'+esc(mode==='month'?value.slice(0,7).replace('-',' 年 ')+' 月':value)+icon('calendar-days')+'</button></label>'}
function reviewPersonName(t){return data.people.find(p=>p.id===t.owner)?.name||reviewResult?.people.find(p=>p.id===t.owner)?.name||t.owner||'未分配'}
function taskReviewPage(){
 initReview();const f=reviewFilters,r=reviewResult,ready=r&&(!reviewBusy||reviewRefreshing)&&!reviewError,summary=ready?r.summary:{},custom=f.frequency==='custom';
 const personnel=[['','全部人员'],['_unassigned','未分配'],...data.people.filter(p=>!p.removed).map(p=>[p.id,p.name]),...(r?.people||[]).filter(p=>!p.removed&&p.id!=='_unassigned'&&!data.people.some(v=>v.id===p.id)).map(p=>[p.id,p.name])];
 let html='<section class="task-review">'+heading('任务回顾','选择时间，查看历史任务、人员贡献与封存进展。',button(icon('file-chart-column-increasing')+'数据导出','review-export')+button(icon('refresh-cw')+'刷新查询','review-refresh','',false,reviewBusy),'TASK REVIEW');
 html+='<div class="review-filters"><div class="review-period-row"><div class="segmented" aria-label="查询周期">'+[['month','按月'],['week','按周'],['day','按天'],['custom','自选日期']].map(([v,l])=>'<button type="button" class="segment '+(f.frequency===v?'active':'')+'" data-command="review-period" data-period="'+v+'" aria-pressed="'+(f.frequency===v)+'">'+l+'</button>').join('')+'</div><div class="review-shortcuts">'+button('上个月','review-preset','data-preset="previous"')+button('本月','review-preset','data-preset="current"')+'</div></div>';
 html+='<div class="review-filter-grid"><div class="review-date-fields">'+(custom?reviewCalendar('start','开始日期',f.start)+reviewCalendar('end','结束日期',f.end):'<div class="review-anchor">'+reviewCalendar('anchor',f.frequency==='month'?'查询月份':f.frequency==='week'?'选择所在周':'查询日期',f.anchor,f.frequency)+'<div class="review-stepper"><button class="icon-button" data-command="review-shift" data-step="-1" aria-label="上一个周期">'+icon('chevron-left')+'</button><button class="icon-button" data-command="review-shift" data-step="1" aria-label="下一个周期">'+icon('chevron-right')+'</button></div></div>')+'</div>';
 html+=reviewSelect('review-basis','按什么时间查询',[['completed','确认完成时间'],['requested','提出需求时间'],['assigned','分配时间'],['sealed','完成封存时间']],f.basis)+reviewSelect('review-person','设计师',personnel,f.personId)+reviewSelect('review-state','当前任务状态',[['all','全部状态'],...states.map((s,i)=>[i,s]),['unsealed','已完结 · 待封存'],['sealed','已完结 · 已封存']],f.state)+'</div>';
 html+='<label class="search review-search">'+icon('search')+'<input type="search" id="review-search" value="'+esc(reviewQuery)+'" placeholder="搜索任务、产品、69码、品牌或运营" aria-label="搜索历史任务" maxlength="200"></label><p class="review-scope">'+icon('info')+'按所选时间筛选，显示当前状态与当前事项点数；需要月末状态快照，可使用数据导出。</p></div>';
 html+='<div id="review-results-status" class="review-results-status" role="status" aria-live="polite">'+(reviewBusy?'<span class="spinner"></span>正在查询任务记录…':reviewError?'查询未完成':ready?esc(r.range.startDate)+' 至 '+esc(r.range.endDate)+' · 北京时间 · '+esc(r.basisLabel)+' · '+summary.taskCount+' 项任务':'正在准备查询…')+'</div>';
 if(reviewBusy&&!reviewRefreshing||!r&&!reviewError)return html+'<div class="review-skeleton" aria-hidden="true"><span></span><span></span><span></span></div></section>';
 if(reviewError)return html+'<div class="form-error" role="alert">'+esc(reviewError)+'</div>'+empty('暂时无法读取任务','检查负责人主机连接后，可以保留当前筛选重试。',button('重新查询','review-refresh','',true))+'</section>';
 html+='<div class="review-metrics">'+[['匹配任务',summary.taskCount,'项','所选日期范围内的任务'],['事项贡献力',fmt(summary.totalPoints),'点','匹配任务的当前事项点数'],['已封存',summary.sealedCount,'项','匹配任务中当前已封存'],['待封存',summary.pendingArchiveCount,'项','匹配任务中已完结待封存']].map(([l,n,u,d])=>'<article class="review-metric"><span>'+l+'</span><div><strong>'+n+'</strong><small>'+u+'</small></div><p>'+d+'</p></article>').join('')+'</div>';
 const quality=r.quality||{};
 if(quality.missingTimestampCount||quality.estimatedTimestampCount||quality.missingPointsCount)html+='<details class="review-quality"><summary>'+icon('info')+'数据记录说明'+(quality.estimatedTimestampCount?' · '+quality.estimatedTimestampCount+' 项为推定时间':'')+(quality.missingTimestampCount?' · '+quality.missingTimestampCount+' 项缺少所选时间':'')+'</summary><p>'+(quality.missingPointsCount?'有 '+quality.missingPointsCount+' 项任务的部分事项缺少可计算的点数，汇总仅含已知点数，请核对原需求表。':'')+(quality.estimatedTimestampCount?'带“推定”标记的任务使用历史导入时保留的推定时间，请结合需求表核对。':'')+(quality.missingTimestampCount?'另有 '+quality.missingTimestampCount+' 项符合人员、状态和关键词条件，但缺少“'+esc(r.basisLabel)+'”，无法判定属于哪个日期范围，未计入本次结果。':'')+'</p></details>';
 if(r.excludedTasks?.length)html+='<details class="review-exclusions"'+($('.review-exclusions')?.open?' open':'')+'><summary>'+icon('circle-minus')+'已排除任务 <b>'+r.excludedTasks.length+'</b><span>点击查看或恢复</span></summary><p>以下任务已从 '+esc(r.range.startDate)+' 至 '+esc(r.range.endDate)+' 的回顾中排除，不计入本期任务数与点数。此处列出本期全部排除记录。</p><div>'+r.excludedTasks.map(t=>'<article class="review-excluded-row"><div><strong>'+esc(taskName(t))+'</strong><p>'+esc(reviewPersonName(t))+' · '+fmt(t.totalPoints)+' 点</p><p>'+esc(t.exclusion?.reason||'未填写原因')+'</p><small>排除于 '+esc(reviewDate(t.exclusion?.at))+'</small></div>'+button('恢复到本期','review-restore','data-task="'+esc(t.id)+'"')+'</article>').join('')+'</div></details>';
 const people=r.people.filter(p=>!p.removed&&p.taskCount>0);
 if(people.length||f.personId)html+='<div class="section-heading review-section-heading"><h2>人员汇总</h2>'+(f.personId?button(icon('arrow-left')+'返回全部人员','review-person-all'):'<span>点击人员继续筛选</span>')+'</div>';
 if(people.length)html+='<div class="review-people">'+people.map((p,i)=>'<button class="review-person-card" data-command="review-person-filter" data-person="'+esc(p.id)+'" aria-pressed="'+(f.personId===p.id)+'" aria-label="'+(f.personId===p.id?'再次点击返回全部人员':'查看'+esc(p.name)+'的历史任务')+'"><span class="avatar a'+i%8+'">'+esc(p.name.slice(-2))+'</span><span class="review-person-name"><strong>'+esc(p.name)+'</strong><small>'+p.taskCount+' 项任务</small></span><span class="review-person-points">'+fmt(p.totalPoints)+'<small>点</small></span>'+icon(f.personId===p.id?'circle-check':'chevron-right')+'</button>').join('')+'</div>';
 const pageCount=Math.max(1,Math.ceil(r.tasks.length/reviewPageSize));reviewPage=Math.max(1,Math.min(reviewPage,pageCount));
 html+='<div class="section-heading review-section-heading"><h2>任务明细 <span> / '+r.tasks.length+' 项</span></h2><span>点击任务查看完整记录</span></div>';
 if(!r.tasks.length)return html+empty('这个范围没有匹配任务','可以切换时间依据、月份、人员或任务状态。',button('重置为上月全部人员','review-reset'))+'</section>';
 html+='<div class="tasks-grid review-tasks">'+r.tasks.slice((reviewPage-1)*reviewPageSize,reviewPage*reviewPageSize).map(t=>taskCard(t,'review')).join('')+'</div>';
 html+='<div class="review-pagination"><span>共 '+r.tasks.length+' 项 · 每页 '+reviewPageSize+' 项</span><div>'+button('上一页','review-page','data-step="-1"',false,reviewPage===1)+'<span>'+reviewPage+' / '+pageCount+'</span>'+button('下一页','review-page','data-step="1"',false,reviewPage===pageCount)+'</div></div></section>';
 return html;
}
function personSummary(p){
 const tasks=data.tasks.filter(t=>t.owner===p.id&&t.state>0),active=tasks.filter(t=>t.state<4),done=tasks.filter(t=>t.state===4&&t.completedMonth===month()),waiting=tasks.filter(t=>!t.recordOnly&&t.state===4&&!t.sealed);
 const running=active.some(t=>t.state===2&&t.runningSince),queued=active.some(t=>t.state===1),paused=active.some(t=>t.state===2&&!t.runningSince),score=active.reduce((n,t)=>n+points(t),0),doneScore=done.reduce((n,t)=>n+points(t),0);
 return {tasks,active,done,waiting,running,queued,paused,score,doneScore,free:!running&&!queued&&!paused,label:running?'正在设计':queued?'有待做任务':paused?'设计已暂停':active.some(t=>t.state===3)?'等待确认 · 可接任务':'可接新任务'};
}
function personCard(p,index){
 const s=personSummary(p),capacity=data.monthlyCapacity??0,remaining=capacity-s.doneScore-s.score,ratio=Math.min(100,(capacity?s.doneScore/capacity*100:0)),activeRatio=Math.min(100-ratio,(capacity?s.score/capacity*100:0));
 return '<article class="person-card" data-load="'+(s.running?'busy':s.queued||s.paused?'queued':'available')+'"><div class="person-state"><span class="status-dot"></span>'+s.label+'</div><div class="person-head"><span class="avatar a'+index%8+'">'+esc(p.name.slice(-2))+'</span><div class="person-name"><h3>'+esc(p.name)+'<small>'+esc(p.title)+'</small></h3><p><span class="status-dot '+(p.online?'online':'')+'"></span>'+(p.online?'设计端在线':p.paired?'设计端离线':'尚未连接设备')+'</p></div></div><div class="person-score-row"><div><div class="point-display">'+fmt(s.score)+'<small>点</small></div><div class="metric-caption">在手贡献力</div></div><span class="metric-divider"></span><div><div class="task-count">'+s.active.length+'<small>项</small></div><div class="metric-caption">在手任务</div></div></div><div class="status-counts">'+[1,2,3].map(state=>'<span><i class="s'+state+'"></i>'+states[state]+'<b>'+s.active.filter(t=>t.state===state).length+'</b></span>').join('')+'</div><div class="capacity"><div class="capacity-labels"><span>本月完成 <b>'+fmt(s.doneScore)+' 点</b></span><span>月度基准 '+fmt(capacity)+' 点</span></div><div class="capacity-track" aria-label="本月已完成 '+fmt(s.doneScore)+' 点，在手 '+fmt(s.score)+' 点"><span class="capacity-done" style="width:'+ratio+'%"></span><span class="capacity-active" style="width:'+activeRatio+'%"></span></div><div class="capacity-note"><span>'+(remaining>=0?'参考余量 '+fmt(remaining)+' 点':'超出月度基准 '+fmt(-remaining)+' 点')+'</span><span>待封存 '+s.waiting.length+' 项</span></div></div><div class="person-footer"><button class="button quiet small" data-command="pair-person" data-person="'+p.id+'">'+icon('monitor')+'连接设备</button><button class="button quiet small arrow-link" data-command="person-tasks" data-person="'+p.id+'">查看任务'+icon('arrow-up-right')+'</button></div></article>';
}
function calendarSummary(){const c=data.monthlyCalendar;return '<div class="calendar-summary"><div><strong>本月目标 '+fmt(data.monthlyCapacity??0)+' 点 / 人</strong><p>'+(c?c.workdays+' 个工作日 · '+fmt(c.hours)+' 小时 · 截至现在 '+fmt(c.elapsedPoints)+' 点'+(c.verified?'':' · 节假日未核实，仅为暂估'):'请升级负责人主机以读取工作日规则')+'</p></div>'+button('工作日与目标设置','work-policy-open')+'</div>'}
function teamMetric(kind){
 const active=data.tasks.filter(t=>t.state>0&&t.state<4),free=data.people.filter(p=>!p.removed&&personSummary(p).free),titles=['在手任务','在手贡献力','可接新任务'];
 const rows=kind===2?free.map(p=>'<button class="drill-row" data-command="person-tasks" data-person="'+p.id+'"><span><strong>'+esc(p.name)+'</strong><small>'+esc(personSummary(p).label)+'</small></span>'+icon('arrow-up-right')+'</button>'):active.sort((a,b)=>kind===1?points(b)-points(a):a.state-b.state).map(t=>'<button class="drill-row" data-command="task-detail" data-task="'+esc(t.id)+'"><span><strong>'+esc(taskName(t))+'</strong><small>'+esc(t.brand)+' · '+esc(peopleName(t.owner))+' · '+states[t.state]+'</small></span><b>'+fmt(points(t))+' 点</b></button>');
 openSheet(titles[kind]+'明细','<p class="description">'+(kind===2?'只包含当前没有待做、设计中或暂停任务的成员；仍需结合实际安排。':'包含待设计、设计中和待确认的任务，共 '+active.length+' 项，'+fmt(active.reduce((n,t)=>n+points(t),0))+' 点。')+'</p>'+ (rows.join('')||'<p class="notice">暂无匹配记录</p>'),{},'TEAM DETAILS');
}
function policyInput(){const sessions=$('#work-sessions').value.split(/[,，\n]+/).map(v=>v.trim()).filter(Boolean).map(v=>v.split('-').map(x=>x.trim()));return {dailyPoints:Number($('#work-points').value),sessions,exceptions:{...dialogContext.policyExceptions}}}
function drawPolicyCalendar(c){
 dialogContext.calendar=c;const exceptions=dialogContext.policyExceptions,firstDay=new Date(c.days[0].date+'T12:00:00Z').getUTCDay(),offset=(firstDay+6)%7;
 $('#work-calendar').innerHTML='<div class="work-calendar-grid">'+['一','二','三','四','五','六','日'].map(d=>'<span class="work-weekday">'+d+'</span>').join('')+'<span></span>'.repeat(offset)+c.days.map(d=>'<button type="button" class="work-day '+(d.working?'working':'resting')+(Object.hasOwn(exceptions,d.date)?' overridden':'')+'" data-command="work-day" data-date="'+d.date+'" aria-pressed="'+(dialogContext.selectedDate===d.date)+'" aria-label="'+d.date+' '+d.reason+' '+(d.working?'上班':'休息')+'，点击切换"><strong>'+Number(d.date.slice(-2))+'</strong><small>'+(d.reason==='调休上班'?'调休上班':d.reason==='法定放假安排'?'放假':d.working?'上班':'休息')+'</small>'+(Object.hasOwn(exceptions,d.date)?'<i>已调整</i>':'')+'</button>').join('')+'</div>';
 $('#work-calendar-total').textContent=c.workdays+' 个工作日 · '+fmt(c.hours)+' 有效小时 · '+fmt(c.points)+' 目标点数'+(c.verified?'':'（未核实年份，暂估）');
 $('#work-calendar-selected').textContent=dialogContext.selectedDate?dialogContext.selectedDate+' · '+c.days.find(d=>d.date===dialogContext.selectedDate)?.reason:'点击日期切换上班／休息；标注“已调整”的日期为你的手动设置。';
 $('#work-day-restore').disabled=!dialogContext.selectedDate||!Object.hasOwn(exceptions,dialogContext.selectedDate);
}
async function previewPolicy(){const context=dialogContext;if(!context?.policyExceptions)return;const token=context.previewToken=(context.previewToken||0)+1;const save=$('#sheet [data-command="work-policy-save"]');save.disabled=true;try{const result=await api('work-calendar-preview',{month:$('#work-month').value,policy:policyInput()});if(dialogContext===context&&context.previewToken===token){drawPolicyCalendar(result.calendar);save.disabled=false;$('#sheet-error').hidden=true}}catch(e){if(dialogContext===context&&context.previewToken===token)errorBox(e.message)}}
function workPolicySheet(){const p=data.workPolicy||{dailyPoints:6.4,sessions:[['09:00','12:00'],['13:00','18:00']],exceptions:{}};
 openSheet('工作日与目标日历','<p class="description">点击日期切换上班／休息；已含 2026 年法定放假及调休。</p><label class="field work-month-row"><span>选择月份</span><button type="button" class="calendar-trigger" data-calendar="work-policy" data-mode="month" id="work-month" value="'+month()+'" aria-label="选择工作日历月份">'+month().replace('-',' 年 ')+' 月'+icon('calendar-days')+'</button></label><div id="work-calendar-total" class="notice">正在计算…</div><div id="work-calendar"></div><p id="work-calendar-selected" class="description"></p><div class="calendar-actions"><button class="button small" id="work-day-restore" data-command="work-day-restore" disabled>恢复选中日期的法定安排</button>'+button('清除本月手动调整','work-month-restore')+'</div><details class="work-policy-details"><summary>目标点数与有效时段</summary><label class="field"><span>每日目标点数（默认 32 点/周 ÷ 5）</span><input id="work-points" type="number" min="0.01" max="1000" step="0.01" value="'+p.dailyPoints+'"></label><label class="field"><span>有效工作时段（逗号分隔，空档不计时）</span><input id="work-sessions" value="'+esc(p.sessions.map(a=>a.join('-')).join(', '))+'"></label><p class="description">新规则从所选月份生效，直到之后有新规则。重新导出的报告附规则快照；请假与任职目标尚未折算。</p></details><div class="sheet-actions">'+button('取消','close-sheet')+button('保存日历与目标','work-policy-save','',true)+'</div>',{policyRevision:data.workPolicyRevision||0,policyExceptions:{...p.exceptions},policyMonth:month(),policyDrafts:{}},'WORK CALENDAR');
 $('#sheet').dataset.wide='true';$('#sheet').dataset.workCalendar='true';previewPolicy();
}

function teamPage(){
 const active=data.tasks.filter(t=>t.state>0&&t.state<4),free=data.people.filter(p=>!p.removed&&personSummary(p).free).length;
 return heading('团队负荷','先看每个人手上的工作，再安排下一项任务。',button(icon('history')+'任务回顾','review-open')+button(icon('refresh-cw')+'同步需求','scan','',false,!connected()),'TEAM OVERVIEW')+
 '<div class="overview">'+[
 ['在手任务',active.length,'项','layers-2'],['在手贡献力',fmt(active.reduce((n,t)=>n+points(t),0)),'点','chart-no-axes-column-increasing'],['可接新任务',free,'人','users-round']
 ].map(([title,value,unit,i],index)=>'<button type="button" class="overview-item" data-command="team-metric" data-metric="'+index+'" aria-label="查看'+title+'明细"><div><div class="overview-label">'+title+'</div><div class="overview-number">'+value+'<small>'+unit+'</small></div></div><span class="overview-icon">'+icon(i)+'</span></button>').join('')+'</div>'+calendarSummary()+
 '<div class="section-heading"><h2>人员看板 <span> / '+data.people.filter(p=>!p.removed).length+' 人</span></h2><span>'+month().replace('-',' 年 ')+' 月 · '+fmt(data.monthlyCapacity??0)+' 点 / 人</span></div>'+
 (!data.nasStatus?.connected?'<div class="notice">连接现有 NAS 后，导入这五个文件夹中的需求。'+button('连接 NAS','settings-shortcut','',false,false)+'</div>':'')+
 '<div class="people-grid">'+data.people.filter(p=>!p.removed).map(personCard).join('')+'</div>';
}
function timing(t){
 if(t.recordOnly)return '完成于 '+esc(t.completedDate)+' · 完成时刻未记录';
 if(t.state===0)return '等待负责人分配';
 if(t.state===1)return '分配于 '+dateTime(t.assignedAt);
 if(t.state===2)return designDurationText(t)+(t.runningSince?' · 计时中':' · 已暂停')+(t.pauseReason?' · '+esc(t.pauseReason):'');
 if(t.state===3)return (Number.isFinite(t.confirmationWaitingMs)?'待确认有效历时 '+timeText(t.confirmationWaitingMs):'等待运营确认')+' · '+designDurationText(t);
 return '确认于 '+dateTime(t.completedAt);
}
function taskActions(t){
 if(t.recordOnly)return button('查看补录详情','task-detail','data-task="'+esc(t.id)+'"')+(t.historicalArchive?button(icon('folder-open')+'文件存放位置','task-asset-location','data-task="'+esc(t.id)+'"'):'<span class="readonly">历史补录 · 封存未记录</span>');
 const id='data-task="'+t.id+'"';
 let actions='';
 if(manager()){
  if(t.state===0)actions='<div class="action-group"><select aria-label="为'+esc(taskName(t))+'选择设计师" data-assignee="'+t.id+'">'+data.people.filter(p=>!p.removed).map(p=>'<option value="'+p.id+'"'+(p.name===t.requestedDesigner?' selected':'')+'>'+esc(p.name)+'</option>').join('')+'</select>'+button('分配任务','assign',id,true,!connected())+'</div>';
  else if(t.state===3)actions=button('确认完成','approve-open',id,true,!connected());
  else actions='<span class="readonly">'+(t.state===4?(t.sealed?'已封存':'等待设计封存'):t.state===2?'设计师正在处理':'等待设计师开始')+'</span>';
  if(managerCanFinishArchive(t))actions+=button(icon('archive')+'代为完成封存','manager-archive-open',id,true,!connected());
  if(t.state>0)actions+=button(icon('undo-2')+'回退','rollback-open',id,false,!connected());
  if(t.state>0&&t.state<4)actions+=button('改派','reassign-open',id,false,!connected());
 }else{
  if(t.state===1)actions=button(icon('play')+'开始设计','start',id,true,!connected());
  else if(t.state===2){actions=button('已提交，待确认','review',id,true,!connected())+button(t.runningSince?'暂停':'继续计时',t.runningSince?'pause-open':'resume',id,false,!data.connection?.online)}
  else if(t.state===3)actions='<span class="readonly">等待运营在聊天中确认</span>'+button('收到修改','rework',id,false,!connected());
  else if(t.state===4)actions=t.sealed?'<span class="readonly">'+icon('circle-check')+' 已封存</span>':button(icon('archive')+((t.deliveries||[]).length?'继续归档 / 完成封存':'上传产物'),'seal-open',id,true,!connected());
 }
 return actions;
}
function taskCard(t,context){
 const reviewing=context==='review',unread=!manager()&&t.assignmentId&&!t.readAt&&t.state<4,rateOf=i=>data.rates?.find(r=>r.id===i.type);
 const stamp=reviewing?'<span class="time"><span>'+esc(reviewResult.basisLabel)+'</span><time datetime="'+new Date(t.matchedAt).toISOString()+'">'+esc(t.recordOnly&&reviewResult.basis==='completed'?t.completedDate+'（未记录时刻）':reviewDate(t.matchedAt))+'</time></span>'+(t.timestampEstimated?'<span class="review-estimated">推定</span>':''):'<span class="time" data-clock="'+esc(t.id)+'">'+timing(t)+'</span>';
 const actions=reviewing?button('查看任务详情'+icon('arrow-up-right'),'task-detail','data-task="'+esc(t.id)+'"')+button(icon('circle-minus')+'本期排除','review-exclude-open','data-task="'+esc(t.id)+'"'):taskActions(t);
 return '<article class="task-card s'+t.state+'" data-card="'+esc(t.id)+'"'+(reviewing?' data-review-task="'+esc(t.id)+'"':'')+'><div class="task-top"><span class="task-status">'+icon(stateIcons[t.state])+states[t.state]+(t.recordOnly?(t.historicalArchive?' · 已封存 · 待69码定位':' · 历史补录'):t.state===4?' · '+(t.sealed?'已封存':'待封存'):'')+'</span><small>'+(t.recordOnly?'人工补录':reviewing?'任务回顾':t.state===0?'优先分配':unread?'新分配任务':t.blocked?'文件同步待恢复':t.importedTiming?'原有任务':'')+'</small></div><div class="task-content"><button class="task-title" data-command="task-detail" data-task="'+esc(t.id)+'">'+esc(taskName(t))+'</button><div class="task-subtitle">'+esc(t.brand||(t.recordOnly?'品牌未补录':''))+' · '+esc(reviewing?reviewPersonName(t):manager()?peopleName(t.owner):t.operator+' 提出需求')+'</div><div class="task-value-row"><div class="point-display">'+fmt(reviewing?t.totalPoints:points(t))+'<small>点</small></div><div class="task-types">'+t.items.slice(0,2).map(i=>'<div><b>'+esc(i.typeName)+'</b><br>'+fmt(rateOf(i)?.points)+' 点 / '+esc(rateOf(i)?.unit||'项')+' × '+i.qty+(i.extra?' · 额外 '+i.extra+' 张':'')+'</div>').join('')+(t.items.length>2?'<div>共 '+t.items.length+' 个事项</div>':'')+'</div></div><div class="task-timing">'+icon(!reviewing&&t.runningSince?'timer':'clock-3')+stamp+'</div>'+(!reviewing&&manager()&&t.owner&&t.state<4?'<div class="receipt">'+(t.readAt?'已查看 · '+dateTime(t.readAt):t.receivedAt?'已送达设计端':'等待设计端接收')+'</div>':'')+'</div><div class="task-footer">'+actions+'</div></article>';
}
function selectedTasks(){
 return data.tasks.filter(t=>(!person||t.owner===person)&&(!['seal'].includes(view)||t.state===4&&!t.sealed&&!t.recordOnly)&&(filter==='all'||(filter==='unsealed'?t.state===4&&!t.sealed&&!t.recordOnly:t.state===Number(filter)))&&(!query||((taskName(t))+' '+t.product+' '+t.code+' '+t.brand+' '+t.operator).toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>(a.state===0?0:1)-(b.state===0?0:1)||(b.updatedAt-a.updatedAt));
}
function tasksPage(){
 const unread=data.tasks.filter(t=>!t.readAt&&t.assignmentId&&t.state<4),label=person?peopleName(person)+'的任务':view==='seal'?'待封存':'我的任务';
 const title=manager()?(person?label:'任务列表'):label,description=manager()?(person?'已分配任务与等待事项，一眼看清进度。':'待分配任务优先排列，操作后需求表自动流转。'):view==='seal'?'运营已经确认完成，上传最终产物并封存。':'从这里开始设计，每一次进展都会同步给负责人。';
 const actions=(manager()&&filter==='4'?button(icon('refresh-cw')+'刷新已完结','refresh-completed','',false,!connected()):'')+(person?button(icon('arrow-left')+'返回人员','back-team'):'')+(manager()?button(icon('upload')+'上传需求','import-open','',true,!connected()):'');
 let html=heading(title,description,actions,manager()?'TASKS':'MY WORK');
 if(!manager()&&unread.length&&view!=='seal')html+='<div class="new-inbox"><div class="inbox-icon">'+icon('bell-ring')+'</div><div><h3>你有 '+unread.length+' 项新分配任务</h3><p>'+esc(unread.slice(0,2).map(taskName).join('、'))+'</p></div>'+button('查看新任务','open-new','data-task="'+unread[0].id+'"',true)+'</div>';
 if(view!=='seal')html+='<div class="list-tools"><div class="segmented" aria-label="任务状态">'+[['all','全部'],...states.map((s,i)=>[String(i),s]).filter(([i])=>manager()||i!=='0'),...(manager()?[['unsealed','待封存']]:[])].map(([value,label])=>'<button class="segment '+(filter===value?'active':'')+'" data-filter="'+value+'" aria-pressed="'+(filter===value)+'">'+label+(manager()?'<span class="filter-count">'+data.tasks.filter(t=>(!person||t.owner===person)&&(value==='all'||(value==='unsealed'?t.state===4&&!t.sealed&&!t.recordOnly:t.state===Number(value)))).length+'</span>':'')+'</button>').join('')+'</div><label class="search">'+icon('search')+'<input id="task-search" value="'+esc(query)+'" placeholder="搜索任务名、产品名、69码" aria-label="搜索任务"></label></div>';
 const tasks=selectedTasks();return html+(tasks.length?'<div class="tasks-grid">'+tasks.map(taskCard).join('')+'</div>':empty(view==='seal'?'所有已完结任务都已封存':'这里暂时没有任务',manager()?'上传需求，或从现有 NAS 文件夹导入。':'负责人分配后，新任务会在这里出现。'));
}
function pairingPage(){
 return '<div class="onboarding"><div class="intro-icon">'+icon('monitor-check')+'</div><p class="eyebrow">DESIGNER</p><h1>这是你的设计工作台</h1><p>向负责人索取你的设备连接码，粘贴后即可收到分配给你的任务。首次连接后，这台电脑会记住你的身份。</p><form id="pair-form"><label class="field"><span>设备连接码</span><textarea id="pair-code-input" spellcheck="false" placeholder="粘贴负责人生成的连接码" required aria-label="设备连接码"></textarea></label><div class="form-error" id="pair-error" hidden></div><button class="button primary" type="submit">连接我的工作台'+icon('arrow-right')+'</button></form><p>请在公司内网中打开负责人端，再完成连接。</p></div>';
}
function assetsPage(){
 const range=assetRange(),matches=assets.filter(a=>(assetScope==='all'||a.author===data.person?.id)&&(!assetPerson||a.author===assetPerson)&&(assetPeriod==='all'||a.at&&a.at>=range.from&&a.at<range.to)&&(!query||[a.code,a.product,a.brand,a.authorName,...(a.aliases||[])].join(' ').toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>(b.at||0)-(a.at||0));
 const authors=[...new Map(assets.filter(a=>a.author).map(a=>[a.author,a.authorName||peopleName(a.author)])).entries()],files=matches.flatMap(a=>a.files||[]),dated=matches.filter(a=>a.at),unknown=assets.filter(a=>!a.at).length;
 let lastDay='',rows='';const history=matches.filter(a=>!a.at),historyOpen=$('#asset-history')?.open;
 for(const a of matches){const day=a.at?dayKey(a.at):'上传时间未知';if(day!==lastDay){rows+=a.at?'<h2 class="asset-day">'+esc(day)+'</h2>':'<details class="asset-history" id="asset-history"'+(historyOpen?' open':'')+'><summary><span>历史目录 <b>'+history.length+'</b></span><span class="history-hint">无上传时间 · 点击展开或收起</span></summary><div class="asset-history-body">';lastDay=day}
  rows+='<article class="asset-row"><span class="asset-icon">'+icon('folder-check')+'</span><div class="asset-info"><h3>'+esc(a.product)+'</h3><p>'+esc(a.brand)+' · '+esc(a.code)+'</p><p class="asset-stamp">'+icon('clock-3')+(a.at?esc(dateTime(a.at))+' · '+esc(a.authorName||peopleName(a.author)):'NAS 历史目录 · 无上传记录')+'</p><p class="asset-location">'+esc(a.path)+'</p><div class="asset-requirement">'+(a.requirement?'<span>对应需求：'+esc(a.requirement.title)+' · '+esc(states[a.requirement.state])+'</span>'+(a.requirement.recordOnly?(a.requirement.canView?button('查看补录记录','task-detail','data-task="'+esc(a.taskId)+'"'):'<span>历史补录记录</span>'):a.requirement.canOpen?button('打开需求表','open-requirement','data-task="'+esc(a.taskId)+'"'):'<span>请向负责人查看需求表</span>'):'<span>未关联需求表</span>')+'</div>'+(a.files?.length?'<details class="asset-files"><summary>'+a.files.length+' 个文件 · '+byteText(a.files.reduce((n,f)=>n+(f.size||0),0))+' · 查看明细和位置</summary>'+a.files.map(f=>'<div class="asset-file"><strong>'+esc(f.name)+'</strong><span>'+(f.kind==='output'?'最终产物':'源文件')+' · '+byteText(f.size||0)+'</span><p>'+esc(f.path)+'</p></div>').join('')+'</details>':'')+'</div>'+button('打开位置'+icon('arrow-up-right'),'open-asset','data-asset="'+a.id+'"')+'</article>';
 }
 if(history.length)rows+='</div></details>';
 return heading('资产查询','按真实归档时间追踪上传批次、人员和文件位置。','','ASSET LIBRARY')+
 '<div class="asset-filters"><div class="list-tools"><div class="segmented">'+[['all','全部时间'],['day','按天'],['week','按周'],['month','按月']].map(([id,label])=>'<button class="segment '+(assetPeriod===id?'active':'')+'" data-period="'+id+'" aria-pressed="'+(assetPeriod===id)+'">'+label+'</button>').join('')+'</div><label class="field"><span>选择日期'+(assetPeriod==='week'?'（所在周）':assetPeriod==='month'?'（所在月）':'')+'</span><button type="button" class="calendar-trigger" data-calendar="asset" id="asset-date" value="'+esc(assetDate||dayKey(now()))+'"'+(assetPeriod==='all'?' disabled':'')+'>'+esc(assetDate||dayKey(now()))+icon('calendar-days')+'</button></label><label class="field"><span>上传人员</span><select id="asset-person"><option value="">全部人员</option>'+authors.map(([id,name])=>'<option value="'+esc(id)+'"'+(assetPerson===id?' selected':'')+'>'+esc(name)+'</option>').join('')+'</select></label></div><div class="list-tools"><div class="segmented">'+['all','mine'].map(scope=>'<button class="segment '+(assetScope===scope?'active':'')+'" data-command="asset-scope" data-scope="'+scope+'">'+(scope==='all'?'团队共享':'仅看我的')+'</button>').join('')+'</div><label class="search">'+icon('search')+'<input id="asset-search" value="'+esc(query)+'" placeholder="搜索产品、69码或人员" aria-label="搜索资产"></label></div><p class="description">'+(assetPeriod==='all'?'全部时间':dayKey(range.from)+' 至 '+dayKey(range.to-1))+(assetPeriod==='week'?' · 周一至周日，北京时间。':' · 北京时间。')+(unknown?' '+unknown+' 个历史目录无上传时间，不计入日期统计。':'')+'</p></div>'+
 '<div class="asset-totals"><span><b>'+dated.length+'</b> 个上传批次</span><span><b>'+files.length+'</b> 个文件</span><span><b>'+byteText(files.reduce((n,f)=>n+(f.size||0),0))+'</b> 文件总量</span></div>'+
 (matches.length?'<div class="asset-list">'+rows+'</div>':empty('这个范围没有资产记录','可以更换日期、人员，或清空搜索条件。'));
}
function productsPage(){
 const needle=query.trim().toLowerCase(),groups=productGroups.filter(group=>!needle||[group.brand,group.canonicalName,...(group.aliases||[]),...(group.variants||[]).flatMap(variant=>[variant.code,variant.name,variant.spec])].join(' ').toLowerCase().includes(needle));
 return heading('产品归组','优先显示已保存的目录索引。NAS 手动新增或改名后，点击“更新目录”；归组不会移动历史文件。','','PRODUCT FAMILIES')+
 '<div class="product-rule-banner">'+icon('scan-search')+'<div><strong>模糊只负责找候选，69码负责最终封存</strong><p>别名和产品系列不会移动历史文件，也不会让不同规格共用一个目录。</p></div></div>'+
 '<div class="list-tools"><label class="search">'+icon('search')+'<input id="product-search" value="'+esc(query)+'" placeholder="搜索品牌、产品名、别名或69码" aria-label="搜索产品归组"></label><span class="description">'+groups.length+' 个产品系列 · '+groups.reduce((sum,group)=>sum+(group.variants?.length||0),0)+' 个69码</span></div>'+
 (groups.length?'<div class="product-groups">'+groups.map(group=>'<article class="product-group-card"><div class="product-group-head"><div><p>'+esc(group.brand)+'</p><h2>'+esc(group.canonicalName)+'</h2></div>'+button('管理归组'+icon('chevron-right'),'product-group-open','data-group="'+group.id+'"')+'</div>'+(group.aliases?.length?'<div class="product-aliases">'+group.aliases.map(alias=>'<span>'+esc(alias)+'</span>').join('')+'</div>':'')+'<div class="variant-list">'+group.variants.map(variant=>'<div class="variant-row"><span class="variant-code">'+esc(variant.code)+'</span><div><strong>'+esc(variant.name)+'</strong><small>'+(variant.spec?'规格 '+esc(variant.spec):'规格未单独标注')+'</small></div><span class="variant-path">'+(variant.path?'已定位 NAS':'等待首次封存')+'</span></div>').join('')+'</div></article>').join('')+'</div>':empty('还没有产品归组','连接 NAS 后，已有“产品名-69码”目录会自动建立索引。'));
}
function reportsPage(){
 return heading('数据分析导出','按周或按月生成结构化 Excel，直接交给 AI 做人员、任务、产品和流程分析。','','ANALYTICS EXPORT')+
 '<div class="report-hero"><div class="report-hero-icon">'+icon('sparkles')+'</div><div><h2>可核对的数据，直接交给分析 Agent</h2><p>导出包包含 Excel、数据 JSON、报告摘要和分析提示词。先核对口径与数据质量，再分析目标进度、等待环节、需求结构及运营评分。</p><div class="dimension-chips"><span>人员</span><span>任务</span><span>事项</span><span>产品</span><span>状态</span><span>时间</span></div></div></div>'+
 '<div class="report-grid"><article class="report-card"><span class="report-icon week">'+icon('calendar-days')+'</span><p class="eyebrow">WEEKLY</p><h2>周度数据表</h2><p>按周一至周日统计工作量和流程变化；缺少历史版本的任务会单独注明。</p>'+button('选择周并导出'+icon('arrow-up-right'),'report-open','data-frequency="week"',true)+'</article><article class="report-card"><span class="report-icon month">'+icon('calendar-range')+'</span><p class="eyebrow">MONTHLY</p><h2>月度数据表</h2><p>按自然月统计，适合复盘产出结构、贡献力分布、高频产品和长期流程问题。</p>'+button('选择月份并导出'+icon('arrow-up-right'),'report-open','data-frequency="month"',true)+'</article></div>'+
 '<div class="report-note">'+icon('shield-check')+'<div><strong>截止状态与缺失数据均有说明</strong><p>按统计截止时的版本导出，后续修改不会倒灌历史。升级前无法还原的任务、推定确认时间和不完整计时会列入数据质量页。</p></div></div>';
}
function importIssueRow(issue){
 const stageIndex=states.findIndex((state,index)=>issue.stage===(index+1)+'.'+state);
 const location=stageIndex>=0?issue.stage:'位置未记录，请重新扫描';
 return '<li><div class="import-location"><span>所在文件夹</span><span class="import-stage s'+stageIndex+'">'+icon('folder')+esc(location)+'</span></div><strong>'+esc(issue.filename)+'</strong><span>'+esc(issue.error)+'</span></li>';
}
function managementConnection(){return '<section class="settings-card" style="margin-bottom:24px"><h2>'+ (data.remoteManager?'已连接负责人主机':'多电脑管理')+'</h2><p class="description">主机保持运行。第二台连接后可管理同一份任务，无需另连 NAS 任务库。</p>'+(!data.remoteManager?'<label class="field"><span>主机内网地址</span><select id="manager-host">'+(data.addresses||[]).map(a=>'<option>'+esc(a.address)+'</option>').join('')+'</select></label>'+button('生成管理连接码','manager-code')+button('停用所有远程管理连接','manager-revoke-open'):'')+'<label class="field"><span>在第二台电脑粘贴管理连接码</span><textarea id="manager-connection-code" placeholder="DW1.…"></textarea></label>'+button(data.remoteManager?'重新连接主机':'连接现有负责人主机','manager-connect','',true)+'<p id="manager-connect-status" class="description" role="status" aria-live="polite">'+esc(managerConnectionStatus)+'</p></section>'}
function journalPanel(){
 const policy=data.journalPolicy;
 if(!policy)return '';
 const {root,days,limitGB,count,bytes,lastRun,error}=policy;
 const messages=[error,lastRun?.error,bytes>limitGB*1024**3?'已超过目标容量。需恢复或校验异常的备份将继续保留。':''].filter(Boolean);
 return '<section class="settings-card" style="margin-top:20px"><h2>本机 Excel 备份</h2>'+
  '<div class="summary-line"><span>'+count+' 组修改记录</span><strong>'+(bytes/1024**3).toFixed(2)+' GB / '+limitGB+' GB</strong></div>'+
  '<label class="field"><span>备份位置</span><div class="field-line"><input class="path" id="journal-root" value="'+esc(root)+'" readonly>'+button('选择目录','pick-root','data-field="journal-root"')+'</div></label>'+
  '<div class="journal-fields"><label class="field"><span>保留天数</span><input type="number" id="journal-days" min="1" max="365" value="'+days+'"></label>'+
  '<label class="field"><span>容量上限（GB）</span><input type="number" id="journal-limit" min="1" max="100" value="'+limitGB+'"></label></div>'+
  '<p class="description">超期或超出容量时，优先清理较早的副本。保留异常和待恢复记录。更换位置仅影响新备份。</p>'+
  messages.map(m=>'<div class="form-error">'+esc(m)+'</div>').join('')+
  '<div class="settings-action">'+button('保存备份设置','journal-save','',true)+button('清理备份','journal-preview','',false,!count)+'</div></section>';
}
function retryPanel(){
 if(!data.pausedArchives?.length)return '';
 return '<section class="settings-card" style="margin-top:20px"><h2>归档已暂停</h2><p class="description">请先关闭被占用的 Excel，核对 NAS 重命名权限。原上传文件已保留，无需重复上传。</p>'+
 data.pausedArchives.map(u=>{
  const task=data.tasks.find(t=>t.id===u.taskId);
  return '<div class="notice"><strong>'+esc(task?.filename||'待核对任务')+'</strong><p>'+esc(u.error||'归档连续失败')+'</p>'+button('恢复这一批','archive-resume','data-upload="'+esc(u.id)+'"',false,!connected())+'</div>';
 }).join('')+'</section>';
}
function settingsPage(){
 if(manager()&&data.remoteManager)return heading('连接与维护','当前为管理连接端，NAS 服务由主机运行。','','WORKSPACE SETTINGS')+managementConnection();
 if(!manager())return heading('连接与提醒','保持工作台在后台运行，及时接收新任务。','','PREFERENCES')+'<div class="settings-grid"><section class="settings-card"><h2>我的设备</h2><p class="description">'+esc(data.person?.name||'尚未连接')+' · '+(data.connection?.online?'已连接负责人端':'正在重连')+'</p><div class="setting-row"><div><strong>开机启动</strong><small>登录 Windows 后自动打开设计端</small></div><input class="switch" type="checkbox" data-preference="autostart" aria-label="开机启动" '+(data.preferences?.autostart?'checked':'')+'></div><div class="setting-row"><div><strong>关闭通知声音</strong><small>保留桌面提醒和应用内未读标记</small></div><input class="switch" type="checkbox" data-preference="mute" aria-label="关闭通知声音" '+(data.preferences?.mute?'checked':'')+'></div><div class="notice">关闭窗口后，设计端会继续在系统托盘运行。完全退出后，未读任务会在下次打开时补收。</div>'+button('测试通知','test-notification')+button('重新绑定设备','re-pair')+'</section><section class="settings-card"><h2>同步状态</h2><div class="summary-line"><span>负责人端</span><span>'+(data.connection?.online?'已连接':'未连接')+'</span></div><div class="summary-line"><span>NAS</span><span>'+(data.nasStatus?.connected?'连接正常':'等待恢复')+'</span></div><p class="description" style="margin-top:18px">断线时保留最近的任务信息，重新连接后再进行状态操作。</p></section></div>';
 const config=data.config||{taskRoot:TASK_ROOT,assetRoot:ASSET_ROOT};
 return heading('连接与维护','沿用现有 NAS 目录，让两端始终看到同一份任务。','','WORKSPACE SETTINGS')+managementConnection()+
 '<div class="settings-grid"><div><section class="settings-card"><h2>连接现有 NAS</h2><p class="description">原需求表在这五个文件夹中移动，封存产物进入正式资产库。</p><div class="stages-inline">'+states.map((s,i)=>'<span>'+(i+1)+'.'+s+'</span>').join('')+'</div><form id="nas-form"><label class="field"><span>任务对接库</span><div class="field-line"><input class="path" id="task-root" value="'+esc(config.taskRoot)+'" required><button class="icon-button" type="button" data-command="pick-root" data-field="task-root" aria-label="选择任务对接库">'+icon('folder-open')+'</button></div></label><label class="field"><span>正式资产库</span><div class="field-line"><input class="path" id="asset-root" value="'+esc(config.assetRoot)+'" required><button class="icon-button" type="button" data-command="pick-root" data-field="asset-root" aria-label="选择正式资产库">'+icon('folder-open')+'</button></div></label><div class="form-error" id="nas-error" hidden></div><div class="notice">'+(data.pendingWorkbookSyncVersion===1?'负责人端每 5 秒检查进行中任务和待封存的原表变动。已封存任务保留缓存，需要时切到“已完结”并点击“刷新已完结”；修改已完结任务的事项类型或数量后，请在任务详情中点击“校准点数”。':'负责人端后台每 5 秒检查进行中任务。已完结任务请点击“刷新已完结”；修改其事项类型或数量后，请在任务详情中点击“校准点数”。')+'</div><div class="settings-action"><button type="submit" class="button primary">'+icon('plug-zap')+(data.nasStatus?.connected?'检查并连接':'连接 NAS')+'</button>'+button('立即扫描需求','scan','',false,!connected())+'</div></form></section>'+
 '<section class="settings-card" style="margin-top:20px"><h2>服务与数据</h2><div class="setting-row"><div><strong>开机启动负责人端</strong><small>登录 Windows 后恢复任务同步服务</small></div><input class="switch" type="checkbox" data-preference="autostart" aria-label="开机启动负责人端" '+(data.preferences?.autostart?'checked':'')+'></div><div class="notice">负责人端关闭窗口后仍会在托盘运行。完全退出或电脑关机时，设计端会等待重新连接。</div><div class="settings-action">'+button('备份任务记录','backup','',false,!connected())+button('重试文件同步','recover','',false,!data.connection?.online)+'</div>'+(data.jobs?.length?'<ul class="issue-list">'+data.jobs.map(j=>'<li><strong>文件同步待处理</strong>'+esc(j.error)+'</li>').join('')+'</ul>':'')+'</section>'+
 retryPanel()+journalPanel()+
 (data.importIssues?.length?'<section class="settings-card" style="margin-top:20px"><h2>'+data.importIssues.length+' 份需求未导入</h2><p class="description">按所在状态文件夹找到原表，查看失败原因，修正后再次导入。</p><ul class="issue-list import-issues">'+data.importIssues.map(importIssueRow).join('')+'</ul></section>':'')+'</div>'+
 '<section class="settings-card"><h2>设计端连接</h2><p class="description">每位设计师使用自己的连接码，绑定对应的设计端。</p><label class="field"><span>这台电脑的内网地址</span><select id="host-address">'+(data.addresses||[]).map(a=>'<option value="'+a.address+'">'+a.address+' · '+esc(a.adapter)+'</option>').join('')+'</select></label><div class="device-list">'+data.people.filter(p=>p.title==='设计师'&&!p.removed).map((p,i)=>'<div class="device"><span class="avatar small a'+i+'">'+esc(p.name.slice(-2))+'</span><div class="device-name">'+esc(p.name)+'<small>'+(p.online?'在线':p.paired?'已绑定 · 离线':'尚未绑定')+'</small></div>'+button('连接','pair-person','data-person="'+p.id+'"',false,!connected())+button('移出成员','member-remove','data-person="'+p.id+'"',false,!connected())+'</div>').join('')+'</div></section></div>';
}
function render({animate=false}={}){
 if(composingSearch)return;
 const roleLabel=manager()?'负责人端':'设计端',roleIcon=manager()?'../assets/icon-manager.png':'../assets/icon-designer.png';document.documentElement.dataset.role=data.role;$('#app-icon').src=roleIcon;$('#client-label').textContent=roleLabel;$('#window-role').textContent=roleLabel;$('#app-version').textContent='v'+(data.version||'—');document.title='设计协作·'+roleLabel+' v'+(data.version||'')+' · Design by Mason Zeng';$('#identity-name').textContent=data.person?.name||'等待连接';$('#identity-avatar').textContent=data.person?.name.slice(-2)||'设';
 const nav=manager()?[['team','人员看板','users-round'],['tasks','任务列表','layout-grid'],['review','任务回顾','history'],['reports','数据导出','file-chart-column-increasing'],['products','产品归组','boxes'],['assets','资产查询','folder-check'],['settings','连接与维护','settings-2']]:[['tasks','我的任务','layout-grid'],['seal','待封存','archive'],['assets','资产查询','folder-check'],['settings','连接与提醒','settings-2']];
 $('#navigation').innerHTML=nav.map(([id,label,i])=>'<button class="nav-item '+(view===id?'active':'')+'" data-view="'+id+'">'+icon(i)+'<span>'+label+'</span>'+(manager()&&id==='tasks'&&data.tasks.some(t=>t.state===0)?'<span class="badge" aria-label="待分配">'+data.tasks.filter(t=>t.state===0).length+'</span>':'')+(id==='seal'&&data.tasks.some(t=>t.state===4&&!t.sealed&&!t.recordOnly)?'<span class="badge">'+data.tasks.filter(t=>t.state===4&&!t.sealed&&!t.recordOnly).length+'</span>':'')+'</button>').join('');
 $('#breadcrumb').textContent=(manager()?'负责人工作台':'设计工作台')+' / '+(nav.find(n=>n[0]===view)?.[1]||'我的任务');
 $('#current-date').textContent=new Date(now()).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'long',day:'numeric',weekday:'long'});
 $('#connection-state').innerHTML='<span class="status-dot '+(data.connection?.online?'online':'')+'"></span>'+(data.connection?.online?'内网同步在线':'等待连接');
 syncBadge();
 const offline=$('#offline-banner');offline.hidden=(!!data.connection?.online&&!data.nasStatus?.error)||data.requiresPairing;offline.textContent=data.connection?.error||data.nasStatus?.error||'正在连接负责人端，任务操作将在连接恢复后开放。';
 const main=$('#main'),scroll=main.scrollTop,active=document.activeElement,focusId=active?.id,selection=active?.selectionStart;
 if(data.requiresPairing)main.innerHTML=pairingPage();
 else if(view==='team')main.innerHTML=teamPage();
 else if(view==='assets')main.innerHTML=assetsPage();
 else if(view==='reports')main.innerHTML=reportsPage();
 else if(view==='review'&&manager())main.innerHTML=taskReviewPage();
 else if(view==='products')main.innerHTML=productsPage();
 else if(view==='settings')main.innerHTML=settingsPage();
 else main.innerHTML=tasksPage();
 if(pageLoads[view]){const state=pageLoads[view],banner=document.createElement('div');banner.className='index-status';banner.setAttribute('role','status');banner.innerHTML=(state.busy?'<span class="spinner"></span>正在读取目录索引，首次读取可能较慢…':state.error?'读取失败：'+esc(state.error):'已加载保存的目录索引；NAS 新增或改名后，请点击“更新目录”。')+button(state.error?'重试':'更新目录','index-refresh','',false,state.busy);main.prepend(banner)}
 if(manager()&&!data.remoteManager&&view!=='settings'&&(data.pausedArchives?.length||data.journalPolicy?.error)){
  const alert=document.createElement('div');alert.className='index-status';alert.setAttribute('role','alert');
  alert.innerHTML='<span>'+esc(data.journalPolicy?.error||('有 '+data.pausedArchives.length+' 批归档连续失败 3 次，已暂停自动重试'))+'</span><button class="button" data-view="settings">连接与维护</button>';
  main.prepend(alert);
 }
 if(data.workbookSync?.error){const warning=document.createElement('div');warning.className='form-error';warning.textContent=data.workbookSync.error;main.prepend(warning)}
 for(const t of data.tasks.filter(taskIssue)){
  const card=$('[data-card="'+t.id+'"] .task-content');if(!card)continue;
  const warning=document.createElement('p');warning.className='form-error';warning.textContent=issueText(t);card.append(warning);
 }
 for(const [id,reminder] of flowReminders){
  const task=data.tasks.find(t=>t.id===id);if(!task||task.state!==reminder.state){flowReminders.delete(id);continue}
  const card=$('[data-card="'+id+'"] .task-content');if(card){const warning=document.createElement('p');warning.className='form-error';warning.setAttribute('role','status');warning.textContent=reminder.message;card.append(warning)}
 }
 refreshTaskDetail();
 const sheetIssue=$('#requirement-sync-issue');if(sheetIssue){const issueTask=data.tasks.find(t=>t.id===dialogContext?.taskId);sheetIssue.hidden=!taskIssue(issueTask);sheetIssue.textContent=issueText(issueTask)}
 main.classList.toggle('page-enter',!manager()&&animate&&lastInput==='pointer');icons();main.scrollTo({top:scroll,behavior:'instant'});
 if(manager()&&animate&&lastInput==='pointer'&&!matchMedia('(prefers-reduced-motion:reduce)').matches){
  const parts=[...main.querySelectorAll('.page-heading,.overview,.section-heading,.person-card,.task-card,.list-tools,.settings-card,.report-card,.product-group')].filter(el=>el.getBoundingClientRect().top<innerHeight).slice(0,9);
  for(const [index,el] of parts.entries())el.animate([{opacity:.5},{opacity:1}],{duration:200,delay:Math.min(index*12,72),easing:'cubic-bezier(0.23,1,0.32,1)',fill:'backwards'});
 }
 if(focusId&&['task-search','asset-search','product-search','review-search'].includes(focusId)){const input=document.getElementById(focusId);input?.focus({preventScroll:true});input?.setSelectionRange(selection,selection)}
}
async function navigate(next){view=next;filter='all';person=null;query='';render({animate:true});$('#main').scrollTo({top:0,behavior:'instant'});if(next==='review'&&manager())await loadReview();else if(pageLoads[next])await loadPage(next)}
function moveSheet(open){
 const dialog=$('#sheet');sheetMotion?.cancel();sheetMotion=null;
 if(!open){dialog.close();return}
 const wasOpen=dialog.open;if(!wasOpen)dialog.showModal();dialog.style.transform='none';dialog.style.opacity='1';
 // Keep the shell and its rounded clipping stable, including nested sheet changes.
 if(!wasOpen&&!matchMedia('(prefers-reduced-motion:reduce)').matches)sheetMotion=$('#sheet-body').animate([{opacity:.5},{opacity:1}],{duration:140});
}

function arrangeSheet(){
 const body=$('#sheet-body'),footer=$('#sheet-footer');
 if(body.querySelector(':scope > .sheet-actions'))footer.replaceChildren();
 const selfCheck=body.querySelector('#self-check')?.closest('label');if(selfCheck)footer.append(selfCheck);
 for(const node of body.querySelectorAll(':scope > .sheet-actions, :scope > #sheet-error'))footer.append(node);
 footer.hidden=!footer.querySelector('.sheet-actions')&&!!footer.querySelector('#sheet-error')?.hidden;
}
function openSheet(title,content,context={},eyebrow='设计协作'){
 const parent=dialogContext;
 if(parent&&context.taskId&&eyebrow!=='TASK DETAILS'&&context.taskId===parent.taskId&&(parent.kind==='detail'||parent.returnTaskId))context.returnTaskId=parent.taskId;
 $('#sheet').dataset.workCalendar='false';$('#sheet').dataset.selected='false';$('#sheet').dataset.preview='false';$('#sheet-footer').innerHTML='';$('#sheet-back').hidden=!context.returnTaskId;
 $('#sheet').dataset.wide=['ARCHIVE','CALIBRATE CONTRIBUTION'].includes(eyebrow)?'true':'false';
 if(eyebrow==='TASK DETAILS')context.kind='detail';
 const issueTask=data.tasks.find(t=>t.id===context.taskId),issue=taskIssue(issueTask);
 content='<div id="requirement-sync-issue" class="form-error" '+(issue?'':'hidden')+'>'+esc(issueText(issueTask))+'</div>'+content;
 dialogContext=context;$('#sheet-title').textContent=title;$('#sheet-eyebrow').textContent=eyebrow;$('#sheet-body').innerHTML=content+'<div id="sheet-error" class="form-error" role="alert" hidden></div>';arrangeSheet();$('#sheet-body').scrollTop=0;icons();moveSheet(true);
 setTimeout(()=>$('#sheet-body input, #sheet-body select, #sheet-body textarea, #sheet-body button')?.focus({preventScroll:true}),0);
}
function closeSheet(){moveSheet(false);dialogContext=null}
function taskDetailFields(t,detailDate=dateTime){
 return [['任务状态',states[t.state]],['产品名',t.product],['品牌',t.brand],['产品69码',t.code],['运营',t.operator],['设计师',manager()?peopleName(t.owner):data.person?.name],['提出需求',detailDate(t.requestedAt)],['分配时间',detailDate(t.assignedAt)],['首次开始',detailDate(t.startedAt)],['提交待确认',detailDate(t.reviewAt)],['确认完成',detailDate(t.completedAt)],['完成封存',detailDate(t.sealedAt)],['最近更新',detailDate(t.updatedAt)],[t.designTiming?.label||'有效设计耗时',Number.isFinite(t.designTiming?.displayMs)?timeText(t.designTiming.displayMs):'未记录']];
}
function refreshTaskDetail(){
 if(dialogContext?.kind!=='detail')return;
 const task=data.tasks.find(t=>t.id===dialogContext.taskId)||reviewResult?.tasks.find(t=>t.id===dialogContext.taskId);if(!task||task.recordOnly)return;
 const fields=taskDetailFields(task,dialogContext.reviewDates?reviewDate:dateTime);
 for(const [index,line] of [...document.querySelectorAll('#sheet-body .summary-line')].entries()){
  const field=fields[index],label=line.querySelector('dt'),value=line.querySelector('dd');
  if(field&&label&&value){label.textContent=field[0];value.textContent=String(field[1]??'')}
 }
 const timingNote=$('#task-detail-timing-note');if(timingNote)timingNote.textContent=task.designTiming?.reason||'有效工时需要负责人端同步计时区间。';
 // Update saved metadata in place without rebuilding the sheet or interrupting its history/scroll.
 $('#sheet-title').textContent=taskName(task);
}
async function taskDetail(id){
 let t=data.tasks.find(t=>t.id===id)||reviewResult?.tasks.find(t=>t.id===id);if(!t)return;const reviewDates=view==='review',detailDate=reviewDates?reviewDate:dateTime;
 if(t.recordOnly){
  const rows=[['记录类型','历史完成补录'],['产品名',t.product],['品牌',t.brand||'未补录'],['产品69码',t.code||'未补录'],['运营',t.operator||'未补录'],['设计师',peopleName(t.owner)],['完成日期',t.completedDate+'（未记录时刻）'],['补录时间',reviewDate(t.supplementedAt||t.createdAt)],['实际设计耗时','未记录'],['封存情况',t.historicalArchive?'已封存 · 待69码定位':'未记录'],...(t.historicalArchive?[['封存时间',reviewDate(t.historicalArchive.at)],['文件位置',t.historicalArchive.productPath]]:[])];
  openSheet(taskName(t),'<div class="notice">根据负责人确认的完成日期补录，计入该日期所属的任务回顾和完成点数。原需求表未补录，封存情况及文件位置以本页记录为准。</div><div class="task-detail-score"><span>包装设计贡献力</span><div class="point-display">'+fmt(points(t))+'<small>点</small></div></div><dl>'+rows.map(([k,v])=>'<div class="summary-line"><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>'+t.items.map(i=>'<div class="item-row"><strong>'+esc(i.typeName)+' · '+fmt(i.points)+' 点</strong><p>'+i.qty+' 套 × 4 点 / 套</p></div>').join('')+(t.historicalArchive?'<div class="sheet-actions">'+button(icon('folder-open')+'文件存放位置','task-asset-location','data-task="'+esc(t.id)+'"')+'</div>':''),{taskId:id},'HISTORICAL RECORD');return;
 }
 if(!manager()&&t.assignmentId&&!t.readAt){try{await api('read',{taskId:id,assignmentId:t.assignmentId})}catch{}}
 t=data.tasks.find(t=>t.id===id)||reviewResult?.tasks.find(t=>t.id===id);if(!t)return;
 openSheet(taskName(t),'<div class="task-detail-score"><span>标准贡献力</span><div class="point-display">'+fmt(points(t))+'<small>点</small></div></div><dl>'+taskDetailFields(t,detailDate).map(([k,v])=>'<div class="summary-line"><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl><p class="field-note" id="task-detail-timing-note">'+esc(t.designTiming?.reason||'有效工时需要负责人端同步计时区间。')+'</p><div style="margin-top:22px">'+t.items.map(i=>'<div class="item-row"><strong>'+esc(i.typeName)+' · '+fmt(i.points)+' 点</strong><p>'+i.qty+' '+esc(data.rates.find(r=>r.id===i.type)?.unit||'项')+(i.note?' · '+esc(i.note):'')+'</p></div>').join('')+'</div>'+ (t.importedTiming?'<div class="notice">这是从现有 NAS 导入的任务。导入前的准确耗时无法从表内小时字段还原；恢复计时后会继续准确记录。</div>':'')+'<div class="sheet-actions">'+button(icon('file-spreadsheet')+'查看需求表','open-requirement','data-task="'+id+'"',true,!connected())+(t.state===4&&(t.sealed||(t.deliveries||[]).length)?button(icon('folder-open')+'文件存放位置','task-asset-location','data-task="'+id+'"'):'')+(managerCanFinishArchive(t)?button('代为完成封存','manager-archive-open','data-task="'+id+'"',false,!connected()):'')+(manager()&&t.state===4&&t.sealed?button('恢复待封存','archive-reopen','data-task="'+id+'"'):'')+(manager()&&t.state===4?button('校准点数','calibration-open','data-task="'+id+'"',false,!connected()):'')+(manager()?button('检查重复记录','duplicate-inspect','data-task="'+id+'"'):'')+'</div><div id="history-region"></div>',{taskId:id,reviewDates},'TASK DETAILS');
 try{const history=await api('history',{taskId:id});if(dialogContext?.kind==='detail'&&dialogContext.taskId===id){const names={'contribution-calibrated':'负责人校准点数',rollback:'负责人回退环节',assign:'分配 / 改派任务',start:'开始设计',pause:'暂停设计',resume:'继续计时',review:'提交运营确认',rework:'收到修改，继续设计',approve:'记录运营聊天确认',sealed:'产物封存完成','archive-reopened':'负责人恢复待封存','asset-archived':'一类产物归档成功','asset-removed':'封存文件已删除，恢复待封存','contribution-standard-updated':'贡献力改为按单个成品计算','requirement-created':'上传需求','imported-existing':'导入原有需求','excel-synced':'NAS 原表同步'};$('#history-region').innerHTML='<ul class="history-list">'+history.slice(0,8).map(e=>'<li>'+esc(names[e.kind]||e.kind)+'<time>'+detailDate(e.at)+'</time></li>').join('')+'</ul>'}}catch{}
}
async function pairPerson(id){
 const p=data.people.find(p=>p.id===id);if(!p)return;
 if(!connected()){toast('请先连接现有 NAS',true);return}
 const host=$('#host-address')?.value||data.addresses?.[0]?.address;if(!host){toast('未找到公司内网地址，请检查网络',true);return}
 openSheet('连接 '+p.name+' 的设计端','<p class="description">此连接码只绑定 '+esc(p.name)+'，使用一次后失效。</p><div class="loading-shell" style="padding:50px 0">正在生成连接码…</div>',{personId:id},'CONNECT DEVICE');
 try{const result=await api('pair-code',{personId:id,host});dialogContext={personId:id,code:result.code};$('#sheet-body').innerHTML='<p class="description">在 '+esc(p.name)+' 的电脑上安装设计端，将此连接码粘贴到首次连接页面。</p><label class="field"><span>专属设备连接码</span><textarea class="connection-code" readonly aria-label="专属连接码">'+esc(result.code)+'</textarea></label><div class="notice">有效期至 '+dateTime(result.expires)+'。负责人端保持运行，两台电脑连接公司内网。</div><div class="sheet-actions">'+button('复制连接码','copy-code','',true)+'</div>'+(p.paired?'<div class="sheet-actions">'+button('解除该人员所有旧设备','revoke','data-person="'+id+'"')+'</div>':'')+'<div id="sheet-error" class="form-error" hidden></div>';arrangeSheet();icons()}catch(e){errorBox(e.message)}
}
function importSheet(){openSheet('上传需求','<p class="description">选择填写完成的公司需求表。</p><button class="upload-pick" data-command="draft-pick">'+icon('file-up')+'选择 Excel 需求表</button><div id="draft-summary"></div><div class="sheet-actions">'+button('上传需求','import-submit','disabled',true)+'</div>',{},'NEW REQUEST')}
function reportSheet(frequency){
 const weekly=frequency==='week',today=new Date(now()+8*3600000).toISOString().slice(0,10);
 openSheet(weekly?'导出周度数据表':'导出月度数据表','<p class="description">'+(weekly?'选择这一周内的任意一天，系统会自动按周一至周日统计。':'选择目标月份内的任意一天，系统会自动统计整个自然月。')+'</p><label class="field"><span>'+(weekly?'选择周':'选择月份')+'</span><button type="button" class="calendar-trigger" data-calendar="report" data-mode="'+(weekly?'week':'month')+'" id="report-anchor" value="'+today+'">'+today+icon('calendar-days')+'</button></label><div class="report-sheet-list"><span>'+icon('table-2')+'Excel 明细、摘要与工作日历</span><span>'+icon('bot')+'附带 JSON、分析提示词与校验脚本</span><span>'+icon('list-filter')+'表头冻结并支持筛选</span></div><div class="sheet-actions">'+button(icon('file-down')+'导出分析包 ZIP','report-export','',true)+'</div>',{frequency},'EXPORT DATA');
}
function productGroupSheet(id){
 const group=productGroups.find(item=>item.id===id);if(!group)return;
 const options=productGroups.filter(item=>item.brand===group.brand&&item.id!==group.id).map(item=>'<option value="'+item.id+'">'+esc(item.canonicalName)+'</option>').join('');
 openSheet(group.canonicalName,'<p class="description">'+esc(group.brand)+' · '+group.variants.length+' 个独立69码规格</p><label class="field"><span>标准产品名</span><input id="group-canonical" value="'+esc(group.canonicalName)+'" maxlength="110"></label><label class="field"><span>产品别名</span><textarea id="group-aliases" rows="3" placeholder="每行一个别名">'+esc((group.aliases||[]).join('\n'))+'</textarea><small>用于搜索和模糊候选，不会改变 NAS 文件夹名。</small></label><div class="sheet-actions">'+button('保存产品系列','product-group-save','data-group="'+group.id+'"',true)+'</div><div class="group-variants"><h3>69码与规格</h3>'+group.variants.map(variant=>'<div class="group-variant"><div><strong>'+esc(variant.code)+'</strong><p>'+esc(variant.name)+(variant.spec?' · '+esc(variant.spec):' · 规格未标注')+'</p></div><label><span>移动到</span><select id="move-'+variant.code+'"><option value="">选择产品系列</option>'+options+'<option value="new">拆分为新产品系列</option></select></label>'+button('移动','product-variant-move','data-group="'+group.id+'" data-code="'+variant.code+'"')+'</div>').join('')+'</div>',{groupId:id},'PRODUCT FAMILY');
}
async function pickDraft(){
 const draft=await api('draft-pick');if(!draft)return;
 dialogContext={draft};
 $('#draft-summary').innerHTML='<div class="file-summary" style="margin-top:20px"><b>'+esc(draft.filename)+'</b><br>'+draft.items.length+' 个事项 · '+fmt(draft.items.reduce((sum,i)=>sum+i.points,0))+' 点</div>';
 $('#sheet [data-command="import-submit"]').disabled=false;$('#sheet-error').hidden=true;
}
function managerArchiveSheet(id){
 const t=data.tasks.find(task=>task.id===id);if(!managerCanFinishArchive(t)){toast('仅可代为完成已移出成员的已上传、待封存任务',true);return}
 const uploaded=t.deliveries.map(d=>'<div class="item-row"><strong>'+esc(d.categoryName||data.categories.find(c=>c.id===d.category)?.name||d.category)+'</strong><p>'+esc(d.path||'')+'</p></div>').join('');
 openSheet('代为完成封存','<p class="description">'+esc(taskName(t))+' · '+esc(t.brand)+' · '+esc(t.code)+'</p><dl><div class="summary-line"><dt>原设计师</dt><dd>'+esc(peopleName(t.owner))+' · 已移出成员</dd></div></dl><h3>已上传类别</h3>'+uploaded+'<div class="notice">沿用以上已上传的产物，无需重复上传。任务、产物及贡献点数仍归属原设计师，本次由负责人确认并记录封存操作。</div><p class="description">请先核对已上传内容为本任务的完整交付，再确认完成封存。</p><div class="sheet-actions">'+button('取消','close-sheet')+button('查看文件存放位置','task-asset-location','data-task="'+esc(t.id)+'"')+button('确认代为完成封存','manager-archive-confirm','data-task="'+esc(t.id)+'"',true,!connected())+'</div>',{taskId:t.id,kind:'manager-archive',managerArchiveVersion:t.version},'COMPLETE ARCHIVE');
}
function sealSheet(id){
 if(uploadJob?.status==='running'){drawUpload();toast('已有产物正在后台上传，可在右下角查看进度');return}
 const t=data.tasks.find(t=>t.id===id);if(!t||t.sealed)return;const uploaded=(t.deliveries||[]).map(d=>'<span class="status-chip">'+icon('folder-check')+esc(d.categoryName||d.category)+'</span>').join('');
 openSheet('归档最终产物','<p class="description">'+esc(t.product)+' · '+esc(t.code)+' · 运营已确认完成</p>'+(uploaded?'<div class="notice"><span>已归档</span><div class="uploaded-types">'+uploaded+'</div></div>':'')+'<div id="product-resolution" class="product-resolution"><span class="spinner"></span>正在定位产品系列…</div><div class="notice" id="seal-spec">正在读取命名规则…</div><button id="asset-dropzone" class="upload-pick asset-dropzone" data-command="asset-pick" disabled>'+icon('folder-up')+'<strong>拖入总文件夹或单个类型文件夹</strong><span>可直接选择现有文件夹；命名不标准可在下一步纠正</span></button><p class="upload-hint">按类型文件夹分类，上传前核对原名与目标名。主图按实际宽度分组编号，详情页保留原名；工程依赖整夹保留，本地文件不修改。</p><div id="asset-summary" aria-live="polite"></div><label class="check-line"><input id="self-check" type="checkbox" disabled><span>产品系列与69码定位正确，已核对下方归档目标名称，源文件可编辑，最终产物与运营确认内容一致。</span></label><div id="upload-progress" hidden><div class="progress-label"><span id="progress-phase">准备上传</span><b id="progress-value">0%</b></div><div class="progress-track"><div id="progress-bar" style="width:0%"></div></div></div><div class="sheet-actions">'+button('确认命名并上传','asset-upload','disabled',true)+((t.deliveries||[]).length?button(icon('folder-open')+'文件存放位置','task-asset-location','data-task="'+id+'"'):'')+((t.deliveries||[]).length?button('全部产物已上传，完成封存','archive-finish','data-task="'+id+'"'):'')+'</div>',{taskId:id},'ARCHIVE');
 loadSpec();
}
function productDecisionReady(context){return !context?.productMatch?.decisionRequired||!!context.productDecision}
function productResolutionHtml(match){
 const iconName=match.status==='exact'?'badge-check':match.status==='fuzzy'?'list-checks':match.status==='same-series'?'git-branch-plus':'folder-plus',tone=match.status==='exact'?'exact':match.status==='fuzzy'?'fuzzy':match.status==='same-series'?'series':'new';
 let control='';
 if(match.decisionRequired){
  const placeholder=match.status==='fuzzy'?'<option value="">请选择正确产品系列</option>':'';
  control='<label class="field product-choice"><span>产品系列</span><select id="product-group-choice">'+placeholder+match.candidates.map(group=>'<option value="'+group.id+'" '+(group.id===match.recommendedGroupId?'selected':'')+'>'+esc(group.brand+' · '+group.canonicalName)+'（'+group.variantCount+' 个规格）'+(group.score?' · '+group.score+'% 相似':'')+'</option>').join('')+'<option value="new">这是独立的新产品</option></select></label>';
 }
 return '<div class="product-resolution-head '+tone+'"><span>'+icon(iconName)+'</span><div><strong>'+esc(match.message)+'</strong><p>将写入 <b>'+esc(match.destinationName)+'</b></p></div></div>'+control+(match.status==='same-series'?'<p class="product-resolution-note">已默认选择同名产品系列；新69码仍会建立独立规格目录。</p>':match.status==='fuzzy'?'<p class="product-resolution-note">名称相似不会自动合并，请确认后再选择文件。</p>':'');
}
async function loadSpec(){
 if(!dialogContext?.taskId)return;
 const context=dialogContext,request=Symbol();context.specRequest=request;context.selection=null;context.spec=null;
 $('#self-check').checked=false;$('#self-check').disabled=true;$('#asset-summary').innerHTML='';$('#sheet [data-command="asset-upload"]').disabled=true;$('#asset-dropzone').disabled=true;
 $('#seal-spec').textContent='正在读取命名规则…';$('#sheet-error').hidden=true;
 try{
  const spec=await api('archive-spec',{taskId:context.taskId});
  if(dialogContext!==context||context.specRequest!==request)return;
  if(spec.folderUploadVersion!==2||!spec.productMatch)throw Error('请同时更新负责人端和设计端');
  context.spec=spec;context.productMatch=spec.productMatch;context.productDecision=spec.productMatch?.status==='same-series'?{mode:'group',groupId:spec.productMatch.recommendedGroupId}:null;
  $('#product-resolution').innerHTML=productResolutionHtml(spec.productMatch);$('#seal-spec').innerHTML='<span>交付文件夹命名</span><strong class="delivery-name">'+esc(spec.basePrefix)+'产物类型</strong><span>可选：'+spec.categories.map(c=>esc(c.output)).join('、')+'。日期可用实际交付日期（MMDD），不必与运营确认日一致。</span>';
  $('#asset-dropzone').disabled=!productDecisionReady(context);icons();
 }catch(e){if(dialogContext===context&&context.specRequest===request){$('#product-resolution').textContent='产品定位未完成';$('#seal-spec').innerHTML='<span>暂时无法读取上传规则，请处理下方原因后重试。</span>'+button('重新定位','archive-retry');errorBox(e.message)}}
}
function deliveryNaming(){
 const folders=Object.create(null);
 for(const el of document.querySelectorAll('.naming-editor')){
  const entry={category:el.querySelector('[data-naming-category]').value,date:el.querySelector('[data-naming-date]').value.trim(),outputNames:Object.create(null)};
  for(const input of el.querySelectorAll('[data-output-path]'))if(input.value.trim())entry.outputNames[input.dataset.outputPath]=input.value.trim();
  folders[el.dataset.folderKey]=entry;
 }
 return {repair:true,folders};
}
function renderDelivery(selection,context){
 $('#sheet').dataset.selected='true';
 const issues=selection.namingIssues||[],valid=!issues.length&&selection.files.length>0;context.namingDirty=false;
 $('#self-check').disabled=!valid;
 const sources=selection.files.filter(f=>f.kind==='source'),outputs=selection.files.filter(f=>f.kind==='output');
 $('#asset-summary').innerHTML='<h3>命名预览与纠正</h3><p class="description">本地文件保持原样。调整类型、日期或名称后，点击“重新预览命名”。六面图和包装设计的源文件按规范归档，图片保留原名；重名会自动加后缀，请核对清单。</p>'+(selection.folders||[]).map(folder=>{
  const editable=selection.files.filter(f=>f.folderKey===folder.key&&f.kind==='output'&&['six','detail','packaging'].includes(folder.category));
  return '<section class="naming-editor" data-folder-key="'+esc(folder.key)+'"><h3>'+esc(folder.originalFolder)+'</h3><div class="naming-fields"><label class="field"><span>产物类型</span><select data-naming-category><option value="">请选择类型</option>'+(folder.skipped?'<option value="'+esc(folder.category)+'" selected>此类型已归档（可改选其他类型）</option>':'')+context.spec.categories.map(c=>'<option value="'+esc(c.id)+'"'+(c.id===folder.category?' selected':'')+'>'+esc(c.output)+'</option>').join('')+'</select></label><label class="field"><span>交付日期（月日，例如 0924）</span><input data-naming-date value="'+esc(folder.date)+'" maxlength="4" inputmode="numeric"></label></div><p class="description">归档文件夹：'+esc(folder.folder||'选择类型后生成')+'</p>'+[...new Set((folder.namingIssues||[]).map(i=>i.message))].map(message=>'<p class="form-error">'+esc(message)+'</p>').join('')+(editable.length?'<div class="naming-faces">'+editable.map(f=>{
   const value=f.suggestedName||f.relativePath.split('/').at(-1);
   return '<label><span>'+esc(f.relativePath)+'</span><input class="field-input" data-output-path="'+esc(f.relativePath)+'" value="'+esc(value)+'" aria-label="归档文件名"></label>';
  }).join('')+'</div>':'')+'</section>';
 }).join('')+button('重新预览命名','asset-replan')+'<p id="naming-dirty" class="notice" hidden>命名设置已修改，请重新预览后上传。</p><div class="delivery-summary"><strong>'+esc(selection.folder)+'</strong><p>'+outputs.length+' 个产物 · '+sources.length+' 个源文件 · '+(selection.categoryCount||0)+' 类</p>'+(selection.skipped?.length?'<p>已归档，跳过：'+selection.skipped.map(esc).join('、')+'</p>':'')+'<p>源文件和完整工程放入「01.源文件」，图片产物放入「02.导出图片」。工程内部引用文件保持原名。</p><details open><summary>原名 → 归档目标（'+selection.files.length+' 个文件）</summary><ol class="naming-preview">'+selection.files.map(f=>'<li><span>'+(f.kind==='source'?'源文件':'产物')+'</span><span>'+esc(f.previewFrom||f.relativePath)+'</span><span class="name-arrow">→</span><span class="name-to">'+esc(f.previewTo||f.relative)+'</span></li>').join('')+'</ol></details></div>';icons();
}
async function chooseDelivery(droppedFiles,replan=false){
 const context=dialogContext;if(!context?.spec||context.busy||context.uploading)return;
 const prior=context.selection,naming=replan?deliveryNaming():{repair:true};
 context.busy=true;context.selection=null;const zone=$('#asset-dropzone'),before=zone.innerHTML;
 zone.disabled=true;zone.classList.remove('drag-over');zone.innerHTML='<span class="spinner"></span><strong>正在生成命名预览…</strong>';
 $('#self-check').checked=false;$('#self-check').disabled=true;$('#sheet [data-command="asset-upload"]').disabled=true;$('#sheet-error').hidden=true;
 try{
  const payload={taskId:context.taskId,productDecision:context.productDecision,naming};
  let selection;
  if(replan)selection=await api('asset-replan',{...payload,selectionId:prior?.selectionId});
  else if(droppedFiles){const result=await window.workbench.dropAssets(droppedFiles,payload);if(!result.ok)throw Error(result.error);selection=result.value}
  else selection=await api('asset-pick',payload);
  if(dialogContext!==context)return;if(!selection){context.selection=prior;if(prior)renderDelivery(prior,context);return}
  context.selection=selection;renderDelivery(selection,context);$('#asset-summary').scrollIntoView({block:'start'});
 }catch(e){if(dialogContext===context){context.selection=prior;context.namingDirty=true;errorBox(e.message)}}
 finally{context.busy=false;if(dialogContext===context){zone.disabled=false;zone.innerHTML=before;icons()}}
}
async function run(element,fn){
 const context=dialogContext,before=element?.innerHTML;if(element){element.disabled=true;element.innerHTML='<span class="spinner"></span>'+ (element.textContent.trim()||'处理中')}
 try{return await fn()}catch(e){if(dialogContext===context)errorBox(e.message);else toast(e.message,true);return null}finally{if(element?.isConnected){element.disabled=false;element.innerHTML=before;icons()}}
}
async function taskAction(t,action,extra={}){
 try{await api('action',{taskId:t.id,action,version:t.version,...extra})}catch(e){
  if(manager())throw e;
  const locked=/Excel 正在编辑|正在被 Excel 占用|EBUSY|共享冲突/i.test(e.message),label=({start:'开始设计',review:'提交待确认',rework:'恢复设计',pause:'暂停计时',resume:'继续计时'})[action]||'更新任务';
  const message=locked?'流转未完成：请先保存并关闭此需求表的 Excel 窗口，刷新同步后重试。若仍失败，请检查是否被他人占用或没有写入权限。':'流转未确认成功：'+e.message+'。请先刷新核对任务状态，再重试。';
  flowReminders.set(t.id,{state:t.state,message});render();
  openSheet(label+'未完成','<div class="form-error" role="alert">'+esc(message)+'</div><p class="description">实际原因：'+esc(e.message)+'</p><p class="description">需求表：'+esc(t.filename||taskName(t))+'</p><p class="description">所在状态：'+esc(states[t.state])+'</p><p class="description">'+(locked?'关闭 Excel 后，点击工作台右上角的刷新按钮，核对状态后再次操作。程序不会自动关闭 Excel，也不会替你丢弃未保存的内容。':'失败原因：'+esc(e.message))+'</p><div class="sheet-actions">'+button('知道了','close-sheet','',true)+'</div>',{kind:'flow-reminder',taskId:t.id},'流转提醒');return;
 }
 flowReminders.delete(t.id);const updated=await api('snapshot');accept(updated);closeSheet();
 const card=$('[data-card="'+t.id+'"]');if(card&&lastInput==='pointer')card.classList.add('arrival');
 toast(({rollback:'已回退，原需求表和任务状态已同步',assign:'已分配，设计端将收到提醒',start:'已开始设计，需求表已流转',review:'已进入待确认',pause:'计时已暂停',resume:'已继续计时',rework:'已恢复设计',approve:'已完结，设计端可以上传封存'})[action]||'已更新');
}
function accept(snapshot){data=snapshot;clockOffset=snapshot.serverTime?snapshot.serverTime-Date.now():clockOffset;if(first){view=manager()?'team':'tasks';first=false}render()}
document.addEventListener('pointerdown',()=>lastInput='pointer',{passive:true});document.addEventListener('keydown',()=>lastInput='keyboard');
document.addEventListener('dragover',e=>{
 if(!Array.from(e.dataTransfer?.types||[]).includes('Files'))return;
 e.preventDefault();const zone=e.target.closest?.('#asset-dropzone');
 e.dataTransfer.dropEffect=zone&&!zone.disabled?'copy':'none';
 $('#asset-dropzone')?.classList.toggle('drag-over',!!zone&&!zone.disabled);
});
document.addEventListener('dragleave',e=>{const zone=e.target.closest?.('#asset-dropzone');if(zone&&!zone.contains(e.relatedTarget))zone.classList.remove('drag-over')});
document.addEventListener('drop',e=>{
 if(!Array.from(e.dataTransfer?.types||[]).includes('Files'))return;
 e.preventDefault();const zone=e.target.closest?.('#asset-dropzone');$('#asset-dropzone')?.classList.remove('drag-over');
 if(zone&&!zone.disabled)chooseDelivery(Array.from(e.dataTransfer.files));
});
const isSearch=el=>['task-search','asset-search','product-search','review-search'].includes(el?.id);
document.addEventListener('compositionstart',e=>{if(isSearch(e.target))composingSearch=true});
document.addEventListener('compositionend',e=>{if(isSearch(e.target)){composingSearch=false;if(e.target.id==='review-search'){reviewQuery=e.target.value;scheduleReview()}else query=e.target.value;render()}});
document.addEventListener('input',e=>{if(e.target.closest?.('.naming-editor')){if(dialogContext)dialogContext.namingDirty=true;$('#self-check').checked=false;$('#self-check').disabled=true;$('#sheet [data-command="asset-upload"]').disabled=true;$('#naming-dirty').hidden=false}if(isSearch(e.target)){if(e.target.id==='review-search'){reviewQuery=e.target.value;if(!e.isComposing&&!composingSearch)scheduleReview()}else query=e.target.value;if(!e.isComposing&&!composingSearch)render()}});
document.addEventListener('change',async e=>{
 if(['review-basis','review-person','review-state'].includes(e.target.id)){initReview();reviewFilters[{'review-basis':'basis','review-person':'personId','review-state':'state'}[e.target.id]]=e.target.value;await loadReview();return}
 if(['work-month','work-points','work-sessions'].includes(e.target.id)){if(e.target.id==='work-month'){const context=dialogContext;context.policyDrafts[context.policyMonth]=policyInput();context.policyMonth=e.target.value;const targetMonth=context.policyMonth;$('#sheet [data-command="work-policy-save"]').disabled=true;context.selectedDate=null;try{const result=context.policyDrafts[context.policyMonth]?{policy:context.policyDrafts[context.policyMonth]}:await api('work-calendar-preview',{month:context.policyMonth});if(dialogContext!==context||context.policyMonth!==targetMonth)return;context.policyExceptions={...result.policy.exceptions};$('#work-points').value=result.policy.dailyPoints;$('#work-sessions').value=result.policy.sessions.map(a=>a.join('-')).join(', ')}catch(err){errorBox(err.message);return}}await previewPolicy();return}
 if(e.target.id==='asset-person'){assetPerson=e.target.value;render();return}
 if(e.target.id==='asset-date'){assetDate=e.target.value;render();return}
 if(e.target.id==='product-group-choice'){
  dialogContext.productDecision=e.target.value?(e.target.value==='new'?{mode:'new'}:{mode:'group',groupId:e.target.value}):null;
  $('#asset-dropzone').disabled=!productDecisionReady(dialogContext);$('#self-check').checked=false;$('#self-check').disabled=true;$('#sheet [data-command="asset-upload"]').disabled=true;$('#asset-summary').innerHTML='';return;
 }
 if(e.target.id==='self-check'){$('#sheet [data-command="asset-upload"]').disabled=!(e.target.checked&&dialogContext?.selection&&!dialogContext.namingDirty&&!dialogContext.selection.namingIssues?.length);return}
 if(e.target.dataset.preference)try{await api('preferences',{[e.target.dataset.preference]:e.target.checked})}catch(err){toast(err.message,true)}
});
document.addEventListener('submit',e=>{
 e.preventDefault();const form=e.target,submit=form.querySelector('[type="submit"]');
 if(form.id==='pair-form')run(submit,async()=>{try{accept(await api('pair',{code:$('#pair-code-input').value.trim()}))}catch(err){$('#pair-error').textContent=err.message;$('#pair-error').hidden=false}});
 if(form.id==='nas-form')run(submit,async()=>{try{await api('configure',{taskRoot:$('#task-root').value.trim(),assetRoot:$('#asset-root').value.trim()});accept(await api('snapshot'));toast('已连接现有 NAS，可以导入需求')}catch(err){$('#nas-error').textContent=err.message;$('#nas-error').hidden=false}});
});
document.addEventListener('click',async e=>{
 const reviewCalendarTrigger=e.target.closest('[data-calendar^="review-"]');
 if(reviewCalendarTrigger&&!reviewCalendarTrigger.disabled){const field=reviewCalendarTrigger.dataset.calendar.slice(7);window.workbenchCalendar.open({value:reviewCalendarTrigger.value,mode:reviewCalendarTrigger.dataset.mode,animate:lastInput==='pointer',onChange:value=>{reviewFilters[field]=value;loadReview().then(()=>document.querySelector('[data-calendar="review-'+field+'"]')?.focus({preventScroll:true}))}});return}
 const calendar=e.target.closest('[data-calendar]');if(calendar&&!calendar.disabled){window.workbenchCalendar.open({value:calendar.dataset.calendar==='work-policy'?calendar.value+'-01':calendar.value,mode:calendar.dataset.calendar==='asset'?assetPeriod:calendar.dataset.mode,animate:lastInput==='pointer',onChange:value=>{if(calendar.dataset.calendar==='work-policy'){calendar.value=value.slice(0,7);calendar.innerHTML=esc(calendar.value.replace('-',' 年 ')+' 月')+icon('calendar-days');icons();calendar.dispatchEvent(new Event('change',{bubbles:true}))}else if(calendar.dataset.calendar==='asset'){assetDate=value;render();$('#asset-date')?.focus({preventScroll:true})}else{calendar.value=value;calendar.innerHTML=esc(value)+icon('calendar-days');icons()}}});return}
 const period=e.target.closest('[data-period]');if(period&&!period.dataset.command){assetPeriod=period.dataset.period;render();return}
 const el=e.target.closest('button');if(!el||el.disabled)return;if(el.dataset.view){navigate(el.dataset.view);return}if(el.dataset.filter!==undefined){filter=el.dataset.filter;render();return}
 const command=el.dataset.command,t=data.tasks.find(t=>t.id===el.dataset.task)||reviewResult?.tasks.find(t=>t.id===el.dataset.task);
 if(command==='review-refresh'){await loadReview({resetPage:false});return}
 if(command==='review-export'){navigate('reports');return}
 if(command==='review-open'){navigate('review');return}
 if(command==='review-exclude-open'){
  const task=reviewResult?.tasks.find(task=>task.id===el.dataset.task);if(!task)return;
  const r=reviewResult.range,reviewPeriod={frequency:'custom',start:r.startDate,end:r.endDate,basis:reviewResult.basis};
  openSheet('从本期回顾排除','<p class="description">'+esc(taskName(task))+' · '+esc(reviewPersonName(task))+'</p><div class="notice">仅从 '+esc(r.startDate)+' 至 '+esc(r.endDate)+' 的回顾中排除，任务数、事项点数和人员汇总会一起调整。原任务仍正常流转，可在「已排除任务」中恢复。</div><label class="field"><span>排除原因（选填）</span><textarea id="review-exclude-reason" rows="3" maxlength="300" placeholder="例如：月末提出，项目周期较长，暂不纳入本期回顾"></textarea></label><div class="sheet-actions">'+button('取消','close-sheet')+button('确认从本期排除','review-exclude-confirm','',true)+'</div>',{kind:'review-exclude',taskId:task.id,reviewPeriod},'REVIEW EXCLUSION');return;
 }
 if(command==='review-reset'){reviewFilters=null;reviewQuery='';await loadReview();return}
 if(command==='review-person-all'){reviewFilters.personId='';await loadReview();return}
 if(command==='review-person-filter'){reviewFilters.personId=reviewFilters.personId===el.dataset.person?'':el.dataset.person;await loadReview();return}
 if(command==='review-page'){reviewPage+=Number(el.dataset.step);render();$('.review-tasks')?.scrollIntoView({block:'start',behavior:'instant'});return}
 if(command==='review-preset'){initReview();reviewFilters.frequency='month';reviewFilters.anchor=reviewMonth(el.dataset.preset==='previous'?-1:0);await loadReview();return}
 if(command==='review-period'){initReview();const f=reviewFilters;if(el.dataset.period==='custom'){f.start=reviewResult?.range.startDate||f.anchor;f.end=reviewResult?.range.endDate||f.anchor}f.frequency=el.dataset.period;await loadReview();return}
 if(command==='review-shift'){const f=reviewFilters,d=new Date(f.anchor+'T12:00:00Z'),step=Number(el.dataset.step);if(f.frequency==='month'){d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()+step)}else d.setUTCDate(d.getUTCDate()+step*(f.frequency==='week'?7:1));f.anchor=d.toISOString().slice(0,10);await loadReview();return}
 if(command==='work-day'){const d=dialogContext.calendar.days.find(d=>d.date===el.dataset.date);dialogContext.selectedDate=d.date;dialogContext.policyExceptions[d.date]=!d.working;await previewPolicy();return}
 if(command==='work-day-restore'){delete dialogContext.policyExceptions[dialogContext.selectedDate];await previewPolicy();return}
 if(command==='work-month-restore'){for(const d of Object.keys(dialogContext.policyExceptions))if(d.startsWith($('#work-month').value))delete dialogContext.policyExceptions[d];await previewPolicy();return}
 if(command==='team-metric'){teamMetric(Number(el.dataset.metric));return}
 if(command==='work-policy-open'){workPolicySheet();return}
 if(command==='archive-retry'){await loadSpec();return}
 if(command==='asset-replan'){await chooseDelivery(null,true);return}
 if(command==='close-sheet'){closeSheet();return}
 if(command==='sheet-back'){const id=dialogContext?.returnTaskId;if(id)await taskDetail(id);return}
 if(command==='index-refresh'){await loadPage(view,true);return}
 if(command==='upload-dismiss'){if(uploadJob?.status!=='running'){uploadJob=null;drawUpload()}return}
 if(command==='upload-task'){sealSheet(uploadJob.taskId);return}
 if(command==='person-tasks'){if($('#sheet').open)closeSheet();view='tasks';person=el.dataset.person;filter='all';query='';render({animate:true});return}
 if(command==='back-team'){navigate('team');return}
 if(command==='settings-shortcut'){navigate('settings');return}
 if(command==='task-detail'||command==='open-new'){taskDetail(el.dataset.task);return}
 if(command==='pair-person'){pairPerson(el.dataset.person);return}
 if(command==='import-open'){importSheet();return}
 if(command==='report-open'){reportSheet(el.dataset.frequency);return}
 if(command==='product-group-open'){productGroupSheet(el.dataset.group);return}
 if(command==='seal-open'){sealSheet(el.dataset.task);return}
 if(command==='manager-archive-open'){managerArchiveSheet(el.dataset.task);return}
 if(command==='re-pair'){data.requiresPairing=true;render();return}
 if(command==='rollback-open'){
  const target=t.sealed?'待封存':states[t.state-1],description=t.sealed?'撤销完成封存标记，保留已上传文件，可以继续补传。':t.state===4?'撤销运营确认、评分及当前封存关联，原交付文件保留为历史。若需要设计师修改，再回退一次到设计中。':t.state===3?'清除本次提交时间、确认和评分，恢复设计计时。设计师修改后重新提交，运营重新确认。':t.state===2?'停止计时，清除本次开始、提交和确认时间；累计设计耗时保留，设计师可重新开始。':'撤销分配和后续环节记录，需求回到待分配。';
  openSheet('回退到'+target,'<p class="description">'+esc(taskName(t))+'</p><div class="notice">'+esc(description)+'</div><p class="description">'+(t.sealed?'仅撤销本任务的封存标记，不移动原表、不扫描归档文件。操作保留历史记录。':'只核对并备份当前需求表，再移动到上一环节。请先保存并关闭 Excel。')+'</p>'+(t.sealed?'':'<label class="check-line"><input id="rollback-code-correction" type="checkbox"><span>原表的69码已更正，本次回退同时采用新69码。原交付文件仍保留在原目录，作为历史记录。</span></label>')+'<div class="sheet-actions">'+button('取消','close-sheet')+button('确认回退到'+target,'rollback-confirm','data-task="'+t.id+'"',true)+'</div>',{taskId:t.id,rollbackVersion:t.version},'ROLLBACK');return;
 }
 if(command==='approve-open'){
  openSheet('确认本次设计已完成','<p class="description">'+esc(taskName(t))+' · '+fmt(points(t))+' 点</p><div class="notice">确认后，原需求表将流转到「5.已完结」，设计师随后上传最终产物封存。</div><label class="check-line"><input id="chat-confirmed" type="checkbox"><span>运营已在聊天中确认完成，由我记录本次确认。</span></label><div class="sheet-actions">'+button('确认完成','approve-confirm','data-task="'+t.id+'"',true)+'</div>',{taskId:t.id},'COMPLETE TASK');return;
 }
 if(command==='pause-open'){
  openSheet('暂停设计计时','<label class="field"><span>暂停原因</span><select id="pause-reason">'+['等待素材','等待需求补充','插单中断','暂时离开'].map(s=>'<option>'+s+'</option>').join('')+'</select></label><div class="sheet-actions">'+button('确认暂停','pause-confirm','data-task="'+t.id+'"',true)+'</div>',{taskId:t.id},'PAUSE');return;
 }
 if(command==='calibration-open'){
  openSheet('校准已完结任务点数','<p class="description">'+esc(taskName(t))+' · 当前 '+fmt(points(t))+' 点</p><ol class="calibration-steps"><li>打开原需求表，修改事项类型、数量，或增删事项。</li><li>保存并关闭 Excel，读取变更预览。</li><li>核对前后点数，再确认应用。</li></ol><div class="notice">保留完成月份、耗时、封存状态和交付文件，历史报表同步使用校准点数。产品、69码、设计师及流转时间请分别处理。</div><div id="calibration-preview"></div><div class="sheet-actions">'+button('打开需求表','open-requirement','data-task="'+t.id+'"')+button('读取变更预览','calibration-preview','data-task="'+t.id+'"',true)+button('确认应用校准','calibration-confirm','data-task="'+t.id+'" disabled',true)+'</div>',{taskId:t.id,calibrationVersion:t.version},'CALIBRATE CONTRIBUTION');return;
 }
 if(command==='reassign-open'){
  openSheet('改派任务','<p class="description">'+esc(taskName(t))+' · 保留原设计记录，通知新的设计师。</p><label class="field"><span>新的设计负责人</span><select id="reassign-person">'+data.people.filter(p=>!p.removed).map(p=>'<option value="'+p.id+'" '+(p.id===t.owner?'disabled':'')+'>'+esc(p.name)+'</option>').join('')+'</select></label><div class="sheet-actions">'+button('确认改派','reassign-confirm','data-task="'+t.id+'"',true)+'</div>',{taskId:t.id},'REASSIGN');return;
 }
 await run(el,async()=>{
  if(command==='review-exclude-confirm'){
   const context=dialogContext;if(context?.kind!=='review-exclude')throw Error('请重新选择要排除的任务');
   await api('task-review-exclude',{...context.reviewPeriod,taskId:context.taskId,reason:$('#review-exclude-reason').value});if(dialogContext===context)closeSheet();await loadReview({resetPage:false});toast('已从本期回顾排除，可在「已排除任务」中恢复');
  }
  else if(command==='review-restore'){
   const range=reviewResult.range;await api('task-review-restore',{frequency:'custom',start:range.startDate,end:range.endDate,taskId:el.dataset.task});await loadReview({resetPage:false});toast('已恢复到本期回顾');
  }
  else if(command==='work-policy-save'){await api('work-policy-save',{month:$('#work-month').value,revision:dialogContext.policyRevision,policy:policyInput()});closeSheet();accept(await api('snapshot'));toast('工作日历已保存，目标及报表按规则重算')}
  else if(command==='refresh'||command==='refresh-completed'){
   const includeCompleted=manager()&&view==='tasks'&&filter==='4';
   const sync=data.workbookSyncVersion===1?await api('sync-requirements',{includeCompleted}):null;if(view==='assets')assets=await api('assets');accept(await api('snapshot'));
   const details=[];if(sync?.taskIssues)details.push(sync.taskIssues+' 份原表需要处理，请查看任务提示');if(sync?.importIssues)details.push(sync.importIssues+' 份需求未能导入');if(sync?.imported)details.push('新导入 '+sync.imported+' 份');if(sync?.relinked)details.push('重新关联 '+sync.relinked+' 份改名需求');if(sync?.repaired)details.push('修复 '+sync.repaired+' 个重复任务');if(sync?.assetsReopened)details.push(sync.assetsReopened+' 个任务恢复待封存');
   toast(sync?.error||(!sync||sync.checked===false?'尚未检查 NAS，请确认负责人服务已连接':details.length?'NAS 检查完成：'+details.join('，'):includeCompleted?'已完结需求及归档文件已重新检查':data.pendingWorkbookSyncVersion===1?'进行中及待封存任务已刷新；已封存内容保留缓存':'进行中任务已刷新；已完结内容保留缓存'),!!sync?.error||!!sync?.taskIssues||!!sync?.importIssues||!sync||sync.checked===false)
  }
  else if(command==='calibration-preview'){
   const context=dialogContext;context.calibrationPreview=null;$('#sheet [data-command="calibration-confirm"]').disabled=true;
   const result=await api('calibrate-contribution',{taskId:t.id,version:context.calibrationVersion,preview:true});if(dialogContext!==context)return;
   context.calibrationPreview=result;$('#sheet').dataset.preview='true';const item=i=>i?esc(i.typeName)+'<br>'+fmt(i.qty)+' 项 · '+fmt(i.points)+' 点':'—';
   $('#calibration-preview').innerHTML='<div class="calibration-total"><span>'+fmt(result.previousPoints)+' 点</span><span>→</span><strong>'+fmt(result.nextPoints)+' 点</strong></div>'+(result.changes.length?'<table class="calibration-items"><thead><tr><th>行</th><th>原事项</th><th>校准后</th><th>变化</th></tr></thead><tbody>'+result.changes.map(c=>'<tr><td>'+c.row+'</td><td>'+item(c.before)+'</td><td>'+item(c.after)+'</td><td>'+(!c.before?'新增':!c.after?'删除':fmt(c.after.points-c.before.points)+' 点')+'</td></tr>').join('')+'</tbody></table>':'<p class="notice">事项与点数没有变化，无需重复校准。</p>');
   $('#sheet [data-command="calibration-confirm"]').disabled=!result.changes.length;$('#calibration-preview').scrollIntoView({block:'start'});
  }
  else if(command==='calibration-confirm'){
   const preview=dialogContext.calibrationPreview;if(!preview)throw Error('请先读取变更预览');
   const result=await api('calibrate-contribution',{taskId:t.id,version:dialogContext.calibrationVersion,expectedHash:preview.workbookHash});closeSheet();accept(await api('snapshot'));toast('点数已校准：'+fmt(result.previousPoints)+' → '+fmt(result.nextPoints)+' 点');
  }
  else if(command==='asset-scope'){assetScope=el.dataset.scope;render()}
  else if(command==='test-notification'){await api('test-notification');toast('已发送测试提醒；声音遵循当前开关和 Windows 通知设置')}
  else if(command==='scan'){const result=await api('scan');accept(await api('snapshot'));toast('已导入 '+result.imported+' 份需求'+(result.issues.length?'，'+result.issues.length+' 份需要更正':''));if(result.issues.length)navigate('settings')}
  else if(command==='draft-pick')await pickDraft();
  else if(command==='import-submit'){
   await api('import',{draftId:dialogContext.draft.id});closeSheet();accept(await api('snapshot'));await navigate('tasks');toast('需求已上传到待分配');
  }
  else if(command==='report-export'){
   const result=await api('export-report',{frequency:dialogContext.frequency,anchor:$('#report-anchor').value});
   if(result){closeSheet();toast('已导出 '+result.label+' 分析包：'+result.counts.tasks+' 个任务，'+result.counts.items+' 个事项')}
  }
  else if(command==='product-group-save'){
   await api('product-group-update',{groupId:el.dataset.group,canonicalName:$('#group-canonical').value,aliases:$('#group-aliases').value});productGroups=await api('product-groups');closeSheet();render();toast('产品系列已更新');
  }
  else if(command==='product-variant-move'){
   const targetGroupId=$('#move-'+el.dataset.code).value;if(!targetGroupId)throw Error('请选择目标产品系列');productGroups=await api('product-variant-move',{code:el.dataset.code,targetGroupId});closeSheet();render();toast('69码归组已更新');
  }
  else if(command==='rollback-confirm'){await taskAction({...t,version:dialogContext.rollbackVersion},'rollback',{confirmed:true,acceptCodeCorrection:!!$('#rollback-code-correction')?.checked})}
  else if(command==='assign')await taskAction(t,'assign',{owner:$('[data-assignee="'+t.id+'"]').value});
  else if(['start','resume','review','rework'].includes(command))await taskAction(t,command);
  else if(command==='pause-confirm')await taskAction(t,'pause',{reason:$('#pause-reason').value});
  else if(command==='reassign-confirm')await taskAction(t,'assign',{owner:$('#reassign-person').value});
  else if(command==='approve-confirm')await taskAction(t,'approve',{chatConfirmed:$('#chat-confirmed').checked});
  else if(command==='copy-code'){await api('copy',{text:dialogContext.code});toast('连接码已复制')}
  else if(command==='member-remove'){const p=data.people.find(p=>p.id===el.dataset.person);openSheet('移出 '+p.name,'<p class="description">移出后，该成员所有设备和旧连接码都会失效，不再显示于人员看板和分配名单。</p><div class="notice">进行中的任务须先改派给其他成员。已完结但待封存的任务会保留，不会自动标记为已封存；历史任务、产物和贡献归属均保留。</div><div class="sheet-actions">'+button('取消','close-sheet')+button('确认移出','member-remove-confirm','data-person="'+p.id+'"',true)+'</div>',{personId:p.id},'REMOVE MEMBER')}
  else if(command==='member-remove-confirm'){await api('member-remove',{personId:el.dataset.person});closeSheet();accept(await api('snapshot'));toast('已移出成员，所有旧连接已停用')}
  else if(command==='manager-connect'){const code=$('#manager-connection-code').value.trim();managerConnectionStatus='正在连接主机并验证管理权限，请稍候…';$('#manager-connect-status').textContent=managerConnectionStatus;try{const snapshot=await api('manager-connect',{code});managerConnectionStatus='已切换为管理连接端';accept(snapshot);toast('已连接负责人主机')}catch(e){managerConnectionStatus='连接未完成：'+e.message;const status=$('#manager-connect-status');if(status)status.textContent=managerConnectionStatus;throw e}}
  else if(command==='manager-code'){const r=await api('manager-pair-code',{host:$('#manager-host').value});openSheet('管理连接码','<p class="description">此码授予任务管理权限，一次有效，一小时内使用。请仅交给需要管理权限的人。</p><textarea class="connection-code" readonly>'+esc(r.code)+'</textarea>',{},'MANAGEMENT CONNECTION')}
  else if(command==='manager-revoke-open'){openSheet('停用远程管理连接','<p class="description">所有已连接的远程管理电脑和未使用的管理连接码都将失效。本机继续运行。</p><div class="sheet-actions">'+button('取消','close-sheet')+button('确认停用','manager-revoke','',true)+'</div>',{},'REVOKE ACCESS')}
  else if(command==='manager-revoke'){await api('manager-revoke');closeSheet();toast('远程管理连接已停用')}
  else if(command==='revoke'){await api('revoke',{personId:el.dataset.person});closeSheet();accept(await api('snapshot'));toast('该人员的旧设备已解除绑定')}
  else if(command==='duplicate-inspect'){
   const plan=await api('duplicate-inspect',{taskId:t.id});openSheet('修复重复任务','<p class="description">已核对唯一原表与两条任务内容。修复后保留有效任务，重复项及其历史会备份；NAS 原表保持不变。</p><dl>'+[['保留任务',plan.keep.title||plan.keep.product],['设计师',peopleName(plan.keep.owner)],['保留记录分配时间',dateTime(plan.keep.assignedAt)],['移除重复记录分配时间',dateTime(plan.duplicate.assignedAt)],['原需求表',plan.keep.filename]].map(([k,v])=>'<div class="summary-line"><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl><div class="sheet-actions">'+button('取消','close-sheet')+button('备份并修复重复项','duplicate-repair','',true)+'</div>',{duplicatePlan:plan},'REPAIR');
  }
  else if(command==='duplicate-repair'){
   const p=dialogContext.duplicatePlan;await api('duplicate-repair',{taskId:p.duplicate.id,keepId:p.keep.id,version:p.duplicate.version,keepVersion:p.keep.version,hash:p.hash});closeSheet();accept(await api('snapshot'));toast('已保留有效任务，重复项及历史已备份');
  }
  else if(command==='asset-pick')await chooseDelivery();
  else if(command==='asset-upload'){
   const context=dialogContext,selection=context.selection;if(!selection||uploadJob?.status==='running')return;
   const selfChecked=$('#self-check').checked,job={taskId:context.taskId,title:taskName(data.tasks.find(t=>t.id===context.taskId)||{}),status:'running',phase:'准备上传',percent:0};uploadJob=job;closeSheet();drawUpload();
   try{const result=await api('asset-upload',{taskId:job.taskId,selectionId:selection.selectionId,selfChecked});if(result?.pending){job.status='waiting';job.uploadId=result.uploadId;job.phase='等待负责人端自动重试';job.error=result.reason;drawUpload();toast(result.reason);return}job.status='done';job.phase='归档完成';job.percent=100;drawUpload();toast('所选产物已归档，交付地址已回填');try{accept(await api('snapshot'))}catch(e){toast('上传已完成，任务刷新失败：'+e.message,true)}}
   catch(e){job.status='error';job.phase='请检查后重试';job.error=e.message;drawUpload();toast('上传未完成：'+e.message,true)}

  }
  else if(command==='archive-reopen'){
   openSheet('恢复待封存','<p class="description">'+esc(taskName(t))+'</p><div class="notice">已上传的文件和记录会保留。恢复后，设计师可以继续补传；需求表仍在「5.已完结」，不重新计算设计耗时。</div><div class="sheet-actions">'+button('取消','close-sheet')+button('确认恢复待封存','archive-reopen-confirm','data-task="'+t.id+'"',true)+'</div>',{taskId:t.id,reopenVersion:t.version},'RESTORE ARCHIVE');
  }
  else if(command==='archive-reopen-confirm'){await api('archive-reopen',{taskId:t.id,version:dialogContext.reopenVersion});closeSheet();accept(await api('snapshot'));toast('已恢复待封存，设计师可以继续补传')}
  else if(command==='archive-finish'){await api('archive-finish',{taskId:t.id,version:t.version});closeSheet();accept(await api('snapshot'));toast('全部产物已完成封存')}
  else if(command==='manager-archive-confirm'){if(!managerCanFinishArchive(t)||dialogContext?.kind!=='manager-archive'||dialogContext.taskId!==t.id)throw Error('任务状态已变化，请刷新后重新核对');await api('archive-finish',{taskId:t.id,version:dialogContext.managerArchiveVersion});closeSheet();accept(await api('snapshot'));toast('已代为完成封存，原设计师贡献归属已保留')}
  else if(command==='open-requirement'){if(data.workbookSyncVersion!==1)throw Error('请先将负责人端更新至 0.2.4，再打开可同步的 NAS 原表');await api('open-requirement',{taskId:el.dataset.task});toast(t?.state===4?'已打开原表；修改事项后请保存并关闭 Excel，再由负责人点击“校准点数”':'已打开 NAS 原表；修改后请保存并关闭 Excel，自动同步流转')}
  else if(command==='task-asset-location'){await api('task-asset-location',{taskId:el.dataset.task});toast('已打开该产品的封存目录')}
  else if(command==='open-asset')await api('open-asset',{assetId:el.dataset.asset});
  else if(command==='pick-root'){const selected=await api('pick-root');if(selected)document.getElementById(el.dataset.field).value=selected}
  else if(command==='backup'){await api('backup');toast('任务记录已备份到 NAS')}
  else if(command==='archive-resume'){
   const result=await api('archive-resume',{uploadId:el.dataset.upload});accept(await api('snapshot'));
   toast(result.restored?'归档已恢复':result.error||'已恢复自动重试',!result.restored&&!!result.error);
  }
  else if(command==='journal-save'){
   await api('journal-configure',{root:$('#journal-root').value,days:Number($('#journal-days').value),limitGB:Number($('#journal-limit').value)});
   accept(await api('snapshot'));toast('本机备份设置已保存');
  }
  else if(command==='journal-preview'){
   openSheet('清理本机 Excel 备份','<p class="description">从最早的备份开始，一次最多清理 50 组已核验的副本，包括保留期内的版本。清理后无法从本机恢复这些历史版本。待恢复和异常记录会保留，不会改动 NAS 原表。</p><div class="sheet-actions">'+button('取消','close-sheet')+button('确认清理','journal-clean','',true)+'</div>');
  }
  else if(command==='journal-clean'){
   const result=await api('journal-clean',{confirmed:true});closeSheet();accept(await api('snapshot'));
   toast(result.error||('已清理 '+result.removed+' 组，释放 '+(result.freed/1024**2).toFixed(1)+' MB，保护 '+result.protectedCount+' 组'),!!result.error);
  }
  else if(command==='recover'){await api('recover');accept(await api('snapshot'));toast('已重新检查文件同步')}
 });
});
$('#sheet').addEventListener('cancel',e=>{e.preventDefault();closeSheet()});
let assetLoad=0;
window.workbench?.onChange(snapshot=>{accept(snapshot);if(view==='review'&&!composingSearch)scheduleReview({resetPage:false});if(uploadJob?.status==='waiting'&&snapshot.tasks?.find(t=>t.id===uploadJob.taskId)?.deliveries?.some(d=>d.id===uploadJob.uploadId)){uploadJob.status='done';uploadJob.phase='已完成等待中的类别';uploadJob.percent=100;drawUpload();toast('等待中的类别已归档；如有其他类别，请继续选择上传')} if(view==='assets'){const load=++assetLoad;api('assets',{recordsOnly:true}).then(records=>{if(load===assetLoad&&view==='assets'){assets=records;render()}}).catch(e=>toast('资产记录刷新失败：'+e.message,true))}});
window.workbench?.onSyncStatus?.(status=>{data.workbookSync=status;syncBadge()});
window.workbench?.onOpenTask(id=>{if(dialogContext?.uploading){toast('收到新任务，当前产物封存完成后可查看');return}taskDetail(id)});
window.workbench?.onProgress(progress=>{if(uploadJob?.status!=='running')return;uploadJob.phase=progress.phase;uploadJob.percent=Math.max(0,Math.min(100,Number(progress.percent)||0));drawUpload()});
setInterval(()=>{document.querySelectorAll('[data-clock]').forEach(el=>{const task=data.tasks.find(t=>t.id===el.dataset.clock);if(task)el.innerHTML=timing(task)})},1000);
(async()=>{try{if(!window.workbench)throw Error('请通过已安装的负责人端或设计端打开工作台');accept(await api('snapshot'));window.workbench.ready()}catch(e){$('#main').innerHTML=empty('工作台暂未连接',esc(e.message));icons()}})();
})();
