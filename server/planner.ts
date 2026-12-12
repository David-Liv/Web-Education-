import type { PlanPreview, Programme, Task } from '../src/types.ts';
import type { ContentPack, VersionedPreview } from '../src/pilot-types.ts';
import { RULE_VERSION } from '../src/pilot-types.ts';
import { assessSkill } from '../src/pilot-rules.ts';
import { buildWeekGoals, addDays, calculateScore, dailyCapacity, gradePoints, hasConflict, minutesTime, timeMinutes } from '../src/domain.ts';
import type { StudentState } from './store.ts';
import { studySkills } from './studio-state.ts';
import { subjectPriorities, SCORING_VERSION } from '../src/admissions.ts';
import { catalog } from '../src/data/catalog.ts';

function firstBy<T>(items:T[],key:(item:T)=>string){
  const map=new Map<string,T>();
  for(const item of items)if(!map.has(key(item)))map.set(key(item),item);
  return map;
}

export function planStudent(data:StudentState,packs:ContentPack[],programme?:Programme,now=new Date(),preferences:{maintainTopic?:string;subjectFocus?:string[]}={}):VersionedPreview{
  const tasks:Task[]=[],unscheduled:Task[]=[];
  const date=data.profile.date;const preserved=data.tasks.filter(t=>t.locked||t.status==='done'||t.kind==='exam');
  const provisional=firstBy(studySkills(data),s=>s.id);
  const cycles=firstBy(data.cycles,c=>c.skillId);
  const states=firstBy(packs.flatMap(pack=>pack.skills.map(s=>{
    const formal=assessSkill(s,data.evidence,now),p=provisional.get(s.id);
    return formal.count||!p?.count?formal:{...formal,score:p.score,count:p.count,label:p.paused?'需加強':p.score===null?'未評估':p.score<60?'需加強':'初步掌握'};
  })),s=>s.id);
  const scheduled=new Set<string>();const allocations=new Map<string,{subjectId:string;minutes:number;reason:string}>();
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Hong_Kong',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
  const todayMinute=Math.ceil(timeMinutes(clock)/5)*5;
  type Candidate={pack:ContentPack;key:string;title:string;minutes:number;kind:Task['kind'];rank:number;reason:string;skillId?:string};
  const candidates=packs.filter(p=>data.profile.subjects.includes(p.subjectId)).flatMap<Candidate>(p=>{
    const g=data.profile.grades[p.subjectId],target=data.profile.targetGrades[p.subjectId];
    const maintaining=preferences.maintainTopic===p.topicId||g&&target&&g!=='U'&&gradePoints(g)>=gradePoints(target);
    const minimum=programme?.minimum[p.subjectId];const conflict=minimum&&target&&gradePoints(target)<gradePoints(minimum);
    if(conflict){unscheduled.push({id:crypto.randomUUID(),date,start:'00:00',minutes:0,title:`${p.title}：個人目標與課程必要要求有衝突`,subjectId:p.subjectId,kind:'study',status:'pending',locked:false,reason:'先檢查升學目標；不自動更改目標'});return []}
    if(maintaining)return [{pack:p,key:`maintain-${p.id}`,title:`維持與抽查 · ${p.title}`,minutes:10,kind:'review' as const,rank:4,reason:preferences.maintainTopic===p.topicId?'你選擇暫時維持此單元；既有弱項和未完成證據保留，整科目標不變':'整科基準已達個人目標；維持所學，主要時間留給未達目標科目',skillId:undefined}];
    const unknown=p.skills.every(s=>states.get(s.id)?.label==='未評估');
    if(unknown)return [{pack:p,key:`diagnose-${p.topicId}`,title:`單元摸底 · ${p.title}`,minutes:12,kind:'practice' as const,rank:2,reason:'缺少單元證據，先做約 10–15 分鐘診斷；不推算整科等級',skillId:undefined}];
    return p.skills.filter(s=>s.prerequisites.every(id=>{const st=states.get(id);return st?.label.startsWith('較穩定')||st?.label==='初步掌握'})).map(s=>{
      const st=states.get(s.id)!;const paused=cycles.get(s.id)?.paused;
      return {pack:p,key:`skill-${s.id}`,title:`${paused?'前置補救':st.label.startsWith('較穩定')?'隔時復測':'理解與新題'} · ${s.name}`,minutes:Math.round((s.minutes[0]+s.minutes[1])/2),kind:st.label.startsWith('較穩定')?'review' as const:'study' as const,rank:paused?0:st.label==='需加強'?1:st.label==='未評估'?2:3,reason:paused?'同一補救周期兩次失敗，先看完整示例或補前置能力':`${st.label}；按技能證據及先修安排，不承諾固定升級`,skillId:s.id};
    });
  });
  const priorities=firstBy(programme?subjectPriorities(programme,data.profile,catalog.programmes):[],p=>p.subjectId);
  const gain=(subject:string)=>priorities.get(subject)?.gain??0;
  const priority=(subject:string)=>priorities.get(subject)?.priority??0;
  const gate=(subject:string)=>priorities.get(subject)?.gate?1:0;
  const subjectFocus=new Map<string,number>();
  preferences.subjectFocus?.forEach((id,i)=>{if(!subjectFocus.has(id))subjectFocus.set(id,i)});
  const focus=(subject:string)=>subjectFocus.get(subject)??100;
  candidates.sort((a,b)=>gate(b.pack.subjectId)-gate(a.pack.subjectId)||a.rank-b.rank||focus(a.pack.subjectId)-focus(b.pack.subjectId)||priority(b.pack.subjectId)-priority(a.pack.subjectId)||a.minutes-b.minutes||a.key.localeCompare(b.key));
  const reviewed=new Set(data.evidence.filter(e=>e.reviewed).flatMap(e=>e.skillIds));
  for(const c of candidates){
    if(c.skillId&&provisional.get(c.skillId)?.count&&!reviewed.has(c.skillId))c.reason+='；採用暫定練習依據，後續新題再驗證';
    const improvement=gain(c.pack.subjectId);
    if(improvement)c.reason+=`；假設此科提升一級，參考加權分 +${improvement.toFixed(2)}。此活動只涵蓋相關技能，並非完成即得該增益`;
  }
  const occupied=new Map<string,{intervals:[number,number][];minutes:number}>();
  const reviewDays=new Set<string>(),firstExam=new Map<string,string>();
  for(const task of preserved){
    if(task.kind==='review')reviewDays.add(task.date);
    if(task.kind==='exam'){
      const date=firstExam.get(task.subjectId);
      if(!date||task.date<date)firstExam.set(task.subjectId,task.date);
      continue;
    }
    if(!task.start||task.schedule==='floating')continue;
    const start=timeMinutes(task.start);
    const day=occupied.get(task.date)??{intervals:[],minutes:0};
    day.intervals.push([start,start+task.minutes]);
    day.minutes+=task.minutes;
    occupied.set(task.date,day);
  }
  for(let d=0;d<14;d++){
    const day=addDays(date,d),busy=occupied.get(day);
    const intervals=busy?.intervals.sort((a,b)=>a[0]-b[0])??[];
    let next=0,remaining=Math.max(0,dailyCapacity(data.profile,day)-(busy?.minutes??0));
    let cursor=Math.max(timeMinutes(data.profile.availability[(new Date(day+'T12:00:00Z').getUTCDay()+6)%7]??'18:00'),d===0?todayMinute:0);
    const put=(task:Task)=>{
      if(task.minutes>remaining)return false;
      let probe=cursor,scan=next;
      while(probe+task.minutes<=1440&&scan<intervals.length){
        const [start,end]=intervals[scan];
        if(probe+task.minutes<=start)break;
        if(probe<end)probe+=Math.ceil((end-probe)/5)*5;
        scan++;
      }
      if(probe+task.minutes>1440)return false;
      intervals.splice(scan,0,[probe,probe+task.minutes]);
      next=scan+1;
      task.start=minutesTime(probe);
      tasks.push(task);
      if(task.kind==='review')reviewDays.add(day);
      remaining-=task.minutes;
      cursor=probe+task.minutes;
      return true;
    };
    const due=data.reviews.filter(r=>r.lastReviewed!==day&&[r.dueDate<date?date:r.dueDate,addDays(r.lastLearned,3),addDays(r.lastLearned,7)].includes(day));
    const reviewMinutes=Math.floor(Math.min(20,Math.floor(dailyCapacity(data.profile,day)*data.profile.reviewPercent/100),remaining)/5)*5;
    const skillDue=data.practice?.reviews.filter(r=>!r.completedAt&&(r.dueDate<date?date:r.dueDate)===day)??[];
    if((due.length||skillDue.length)&&reviewMinutes>=5&&!reviewDays.has(day)){
      put({id:crypto.randomUUID(),date:day,start:'00:00',minutes:reviewMinutes,title:'每日溫習 · 到期回顧與小測',subjectId:'all',kind:'review',status:'pending',locked:false,reason:'回顧包含在每日總時間內；未完成項目保留'});
    }
    for(const c of candidates){
      const exam=firstExam.get(c.pack.subjectId);
      if(scheduled.has(c.key)||exam&&exam<=day)continue;
      const task:Task={id:crypto.randomUUID(),date:day,start:'00:00',minutes:c.minutes,title:c.title,subjectId:c.pack.subjectId,topicId:c.pack.topicId,skillId:c.skillId,kind:c.kind,status:'pending',locked:false,reason:c.reason};
      if(put(task)){scheduled.add(c.key);const a=allocations.get(c.pack.subjectId)??{subjectId:c.pack.subjectId,minutes:0,reason:c.reason};a.minutes+=c.minutes;allocations.set(c.pack.subjectId,a)}
    }
  }
  for(const c of candidates.filter(c=>!scheduled.has(c.key)))unscheduled.push({id:crypto.randomUUID(),date,start:'00:00',minutes:c.minutes,title:c.title,subjectId:c.pack.subjectId,topicId:c.pack.topicId,skillId:c.skillId,kind:c.kind,status:'pending',locked:false,reason:'目前 14 天可用時段不足；請選擇取捨，不自動增加時間'});
  for(const r of data.practice?.reviews.filter(r=>!r.completedAt)??[]){
    const day=r.dueDate<date?date:r.dueDate;
    if(day<=addDays(date,13)&&!reviewDays.has(day)){
      unscheduled.push({id:crypto.randomUUID(),date:day,start:'',schedule:'floating',minutes:r.minutes,title:'待安排的技能復測',subjectId:'maths',topicId:'maths-quadratic',skillId:r.skillId,kind:'review',status:'pending',locked:false,reason:'當日復習時間不足；保留在每日溫習，不增加預算'});
    }
  }
  if(!packs.length)unscheduled.push({id:crypto.randomUUID(),date,start:'00:00',minutes:0,title:'內容仍待雙人復核發布',subjectId:'all',kind:'study',status:'pending',locked:false,reason:'可以先設定目標或自行加入任務；正式診斷在內容發布後開放'});
  const weeks=buildWeekGoals([...preserved,...tasks],date);
  return {tasks,unscheduled,allocations:[...allocations.values()],weeks,source:'pilot-rules',previewId:crypto.randomUUID(),revision:data.revision,ruleVersion:RULE_VERSION,generatedAt:now.toISOString(),planDate:date,contentSignature:packs.map(p=>`${p.id}@${p.version}`).sort().join(','),programmeId:programme?.id??null,scoringVersion:SCORING_VERSION};
}

export function canSmallReorder(before:Task,after:Task,others:Task[]){return !before.locked&&before.status==='pending'&&before.kind!=='exam'&&before.date===after.date&&before.subjectId===after.subjectId&&before.kind===after.kind&&before.minutes===after.minutes&&!hasConflict(after,others)}

export function reconcileToday(data:StudentState,now=new Date()){
  const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Hong_Kong',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now);
  let cursor=Math.ceil(timeMinutes(clock)/5)*5,changed=0;
  for(const before of data.tasks.filter(t=>t.date===data.profile.date&&!!t.start&&t.schedule!=='floating'&&t.status==='pending'&&!t.locked&&t.kind!=='exam').sort((a,b)=>a.start.localeCompare(b.start))){
    if(timeMinutes(before.start)>=cursor)continue;
    const other=data.tasks.filter(t=>t.id!==before.id&&t.status!=='skipped');
    const earlierDependency=other.some(t=>t.date===before.date&&t.status==='pending'&&t.subjectId===before.subjectId&&t.start<before.start&&t.kind!==before.kind);
    if(earlierDependency)continue;
    // Preserve all existing activity order; never push through a later prerequisite/task.
    const next=other.filter(t=>t.date===before.date&&t.start>before.start).sort((a,b)=>a.start.localeCompare(b.start))[0];
    const after={...before,start:minutesTime(cursor)};
    if(cursor+before.minutes>1440||next&&cursor+before.minutes>timeMinutes(next.start)||!canSmallReorder(before,after,other))continue;
    data.reorders??=[];data.reorders.push({taskId:before.id,before:before.start,after:after.start,at:now.toISOString()});before.start=after.start;cursor+=before.minutes;changed++;
  }
  return changed;
}
