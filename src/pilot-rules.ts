import { programmeFormula } from './programme-rules.ts';
import type { ContentPack, Cycle, PilotEvidence, Skill, SkillState } from './pilot-types.ts';
import { MASTERY_POLICY } from './pilot-types.ts';
import type { Grade, Profile, Programme } from './types.ts';
import { calculateScore, gradeOrder, gradePoints } from './domain.ts';

export function assessSkill(skill: Skill, all: PilotEvidence[], now = new Date()): SkillState {
  const policy={...MASTERY_POLICY,...skill.policy};
  const unique = new Map<string, PilotEvidence>();
  all.filter(e => e.independent && e.reviewed && e.skillIds.includes(skill.id)).sort((a,b) => a.at.localeCompare(b.at)).forEach(e => unique.set(e.questionId,e));
  const records = [...unique.values()].slice(-8);
  const score = records.length ? Math.round(records.reduce((s,e)=>s+e.awarded,0)/records.reduce((s,e)=>s+e.max,0)*100) : null;
  const passed = records.filter(e=>e.awarded/e.max>=.8&&e.criticalPassed);
  const families = new Set(passed.map(e=>e.familyId)).size;
  const delayed = passed.length>1 && Date.parse(passed.at(-1)!.at)-Date.parse(passed[0].at)>=policy.delayedHours*3600000;
  const last = records.at(-1);
  const stable = passed.length>=policy.stableQuestions && families>=policy.stableFamilies && delayed && score!>=policy.stablePercent && !!last?.criticalPassed;
  const provisional = passed.length>=policy.provisionalQuestions && score!>=policy.stablePercent && !!last?.criticalPassed;
  const nextCheckAt = passed.length ? new Date(Date.parse(passed.at(-1)!.at)+policy.delayedHours*3600000).toISOString() : undefined;
  const due = stable && nextCheckAt! <= now.toISOString();
  return {id:skill.id,name:skill.name,label:!records.length?'未評估':stable?(due?'較穩定 · 復測到期':'較穩定'):provisional?'初步掌握':score!<60?'需加強':'證據不足',score,count:records.length,families,delayed,nextCheckAt};
}

export function updateCycle(cycles: Cycle[], skillId: string, correct: boolean, questionId: string, at: string): Cycle[] {
  const next=structuredClone(cycles);let cycle=next.find(c=>c.skillId===skillId);
  if(!cycle){cycle={skillId,failures:0,paused:false,questionIds:[],updatedAt:at};next.push(cycle)}
  if(!cycle.questionIds.includes(questionId)){
    cycle.questionIds.push(questionId);
    if(!correct)cycle.failures++;
    else if(!cycle.paused)cycle.failures=0;
    // A paused cycle needs an explicit remedial action, not another chat or a correct repeat.
    if(cycle.failures>=2)cycle.paused=true;
    cycle.updatedAt=at;
  }
  return next;
}

export function validatePack(pack: ContentPack): string[] {
  const errors:string[]=[];const ids=new Set<string>();const skills=new Map(pack.skills?.map(s=>[s.id,s])??[]);
  if(!pack.id||!Number.isInteger(pack.version)||pack.version<1||!pack.source||!pack.topicId||!pack.subjectId||!pack.title)errors.push('內容包識別、版本、標題、學科、單元與來源必須完整');
  if(!skills.size)errors.push('缺少技能藍圖');
  if(!/^[a-zA-Z0-9_-]{1,80}$/.test(pack.id)||skills.size>64||pack.questions?.length>500)errors.push('內容包 ID 或規模無效');
  const colors=new Map<string,1|2>();
  const invalid=new Set<string>();
  const visit=(id:string):boolean=>{
    const skill=skills.get(id);
    if(!skill||invalid.has(id)||colors.get(id)===1)return false;
    if(colors.get(id)===2)return true;
    colors.set(id,1);
    if(!skill.prerequisites.every(visit)){
      colors.delete(id);
      invalid.add(id);
      return false;
    }
    colors.set(id,2);
    return true;
  };
  for(const s of skills.values()){
    if(!s.name||!Array.isArray(s.minutes)||s.minutes.length!==2||s.minutes.some(n=>!Number.isFinite(n)||n<=0)||s.minutes[0]>s.minutes[1])errors.push(`${s.id}：時長或名稱無效`);
    if(!visit(s.id))errors.push(`${s.id}：先修缺失或循環`);
  }
  for(const s of skills.values())if(s.policy){const p={...MASTERY_POLICY,...s.policy};if(Object.entries(s.policy).some(([key,value])=>!['provisionalQuestions','stableQuestions','stableFamilies','stablePercent','delayedHours'].includes(key)||!Number.isFinite(value))||p.provisionalQuestions<1||p.stableQuestions<p.provisionalQuestions||p.stableQuestions>8||p.stableFamilies<2||p.stablePercent<50||p.stablePercent>100||p.delayedHours<24)errors.push(`${s.id}：證據規則參數無效`)}
  if(!pack.questions?.length)errors.push('缺少題目');
  for(const q of pack.questions??[]){
    if(ids.has(q.id))errors.push(`${q.id}：題號重複`);ids.add(q.id);
    if(!q.id||!q.prompt||!q.answer?.trim()||!q.explanation||!q.hint||!q.source||!q.familyId)errors.push(`${q.id}：題目／答案／解析／提示／來源／家族不完整`);
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(q.id)||!['choice','numeric','short','essay','audio'].includes(q.kind)||!['基礎','進階'].includes(q.difficulty)||!Number.isFinite(q.marks)||q.marks<=0||!Number.isFinite(q.expectedMinutes)||q.expectedMinutes<=0||q.expectedMinutes>60)errors.push(`${q.id}：識別、題型、難度、分值或預計時間無效`);
    if(q.topicId!==pack.topicId||q.subjectId!==pack.subjectId)errors.push(`${q.id}：單元或學科不一致`);
    if(!q.skillIds?.length||q.skillIds.some(s=>!skills.has(s)))errors.push(`${q.id}：技能不存在`);
    if(!q.scoring?.length||new Set(q.scoring.map(s=>s.id)).size!==q.scoring.length||q.scoring.some(s=>s.marks<=0)||q.scoring.reduce((n,s)=>n+s.marks,0)!==q.marks)errors.push(`${q.id}：評分點無效`);
    if(q.kind==='choice'&&(!q.options||q.options.length<2||q.options.length>4||! /^[A-D]$/.test(q.answer)||q.answer.charCodeAt(0)-65>=q.options.length))errors.push(`${q.id}：選項／答案無效`);
    if(q.kind==='numeric'&&(!Number.isFinite(Number(q.answer))||q.tolerance!==undefined&&(!Number.isFinite(q.tolerance)||q.tolerance<0)))errors.push(`${q.id}：數值答案／誤差無效`);
  }
  for(const s of skills.values()){const qs=(pack.questions??[]).filter(q=>q.skillIds?.includes(s.id));if(qs.length<4||new Set(qs.map(q=>q.familyId)).size<2)errors.push(`${s.id}：需至少四題及兩種題目家族供診斷、補救、復測`)}
  if(!pack.lessons?.length||pack.lessons.some(l=>!l.text||!l.title||!l.skillIds.length||l.skillIds.some(s=>!skills.has(s))))errors.push('教學短塊或技能映射不完整');
  return [...new Set(errors)];
}

export interface GradeCost { subjectId:string; from:Grade; to:Grade; hours:[number,number]; source:string }
export function compareGradePaths(profile:Profile,programme:Programme,costs:GradeCost[],budgetHours:number){
  const formula=programmeFormula(programme);
  const base=calculateScore(profile.grades,formula);
  const conflicts=Object.entries(programme.minimum).filter(([id,min])=>profile.targetGrades[id]!==undefined&&gradePoints(profile.targetGrades[id])<gradePoints(min)).map(([id])=>id);
  if(base.score===null)return {baseline:null,conflicts,paths:[],missing:'請補充計分所需的整科成績'};
  const subjects=Object.keys(profile.targetGrades).filter(id=>gradeOrder.includes(profile.grades[id])&&gradeOrder.includes(profile.targetGrades[id])&&profile.grades[id]!=='U').slice(0,8);
  const baseline=base.score;
  const tooMany={baseline,conflicts,paths:[],missing:'組合過多，請縮小目標範圍'};
  const index=new Map<string,GradeCost>();
  const costKey=(id:string,from:Grade,to:Grade)=>`${id}:${from}:${to}`;
  for(const cost of costs){
    const key=costKey(cost.subjectId,cost.from,cost.to);
    if(!index.has(key))index.set(key,cost);
  }
  const choices=subjects.map(id=>{
    const start=gradeOrder.indexOf(profile.grades[id]);
    const sources:string[]=[],steps:GradeCost[]=[];
    let lo=0,hi=0,known=true;
    return gradeOrder.slice(start,gradeOrder.indexOf(profile.targetGrades[id])+1).map((grade,i)=>{
      if(i){
        const cost=index.get(costKey(id,gradeOrder[start+i-1],grade));
        if(!cost||!cost.source||cost.hours[0]<0||cost.hours[1]<cost.hours[0])known=false;
        else{
          lo+=cost.hours[0];hi+=cost.hours[1];
          sources.push(cost.source);
          steps.push(cost);
        }
      }
      const fractional=steps.some(c=>!Number.isSafeInteger(c.hours[0])||!Number.isSafeInteger(c.hours[1]));
      return {grade,lo,hi,known,sources:[...sources],steps:[...steps],fractional};
    }).reverse();
  });
  if(choices.some(row=>!row.length))return tooMany;
  // Upgrades never change which subjects are present. Every choice extends to a valid path.
  const missing=choices.some(row=>!row[0].known)?'部分提分成本待估；不提供錄取概率':null;
  const product=choices.reduce((n,row)=>n*row.length,1);
  // The legacy limit counted leaves only. Allow all internal nodes for those inputs.
  const visitLimit=product<=100_000?1+subjects.length*product:100_000;
  let visits=0;
  type Path={grades:Record<string,Grade>;gain:number;hours:[number,number]|null;feasible:boolean|null;minimumMet:boolean;assumptions:string[]};
  const paths:Path[]=[];
  const meets=(id:string,grade:Grade)=>programme.minimum[id]===undefined||gradePoints(grade)>=gradePoints(programme.minimum[id]);
  const possible=Array<boolean>(subjects.length+1);
  possible[subjects.length]=Object.keys(programme.minimum).every(id=>subjects.includes(id)||profile.grades[id]!==undefined&&meets(id,profile.grades[id]));
  for(let i=subjects.length-1;i>=0;i--)possible[i]=possible[i+1]&&meets(subjects[i],choices[i][0].grade);
  const rank=(minimumMet:boolean,feasible:boolean|null)=>2*Number(minimumMet)+Number(feasible===true);
  const gainForGrades=()=>{
    const score=calculateScore(grades,formula).score;
    return score===null?null:Math.round((score-baseline)*100)/100;
  };
  const monotone=Object.values(formula.weights).every(w=>w>=0)&&(formula.sixthBonus??0)>=0;
  const grades={...profile.grades};
  subjects.forEach((id,i)=>grades[id]=choices[i][0].grade);
  const assumptions:string[]=[];
  // Unassigned subjects stay at their maximum. Reverse traversal inserts ties first,
  // restoring the original ascending enumeration order even at the cutoff.
  function walk(depth:number,lo:number,hi:number,known:boolean,met:boolean,upperGain?:number):boolean{
    if(++visits>visitLimit)return false;
    const leaf=depth===subjects.length;
    const minimumMet=met&&possible[depth],feasible=known?hi<=budgetHours:null;
    const bestRank=rank(minimumMet,feasible),worst=paths[19];
    const worstRank=worst?rank(worst.minimumMet,worst.feasible):-1;
    if(bestRank<worstRank)return true;
    if(leaf||monotone&&bestRank===worstRank){
      const gain=upperGain??gainForGrades();
      if(gain===null)return true;
      if(bestRank===worstRank){
        if(gain<worst.gain)return true;
        if(gain===worst.gain&&(known?hi:Infinity)>(worst.hours?.[1]??Infinity))return true;
      }
      if(leaf){
        const at=paths.findIndex(p=>{
          const other=rank(p.minimumMet,p.feasible);
          if(bestRank!==other)return bestRank>other;
          if(gain!==p.gain)return gain>p.gain;
          return (known?hi:Infinity)<=(p.hours?.[1]??Infinity);
        });
        if(paths.length===20)paths.pop();
        paths.splice(at<0?paths.length:at,0,{
          grades:{...grades},gain,hours:known?[lo,hi]:null,feasible,minimumMet,assumptions:[...new Set(assumptions)]
        });
        return true;
      }
      upperGain=gain;
    }
    const id=subjects[depth],row=choices[depth];
    for(const choice of row){
      grades[id]=choice.grade;
      const length=assumptions.length;
      assumptions.push(...choice.sources);
      let low=lo+choice.lo,high=hi+choice.hi;
      // Preserve left-to-right rounding at fractional budget boundaries.
      if(known&&choice.known&&(choice.fractional||!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||!Number.isSafeInteger(low)||!Number.isSafeInteger(high))){
        low=lo;high=hi;
        for(const step of choice.steps){low+=step.hours[0];high+=step.hours[1]}
      }
      const cachedGain=choice===row[0]?upperGain:undefined;
      if(!walk(depth+1,low,high,known&&choice.known,met&&meets(id,choice.grade),cachedGain))return false;
      assumptions.length=length;
    }
    grades[id]=row[0].grade;
    return true;
  }
  if(!walk(0,0,0,true,true))return tooMany;
  return {baseline,conflicts,paths,missing};
}
