import { describe,it,expect } from 'vitest';
import { assessSkill, compareGradePaths, updateCycle, validatePack } from './pilot-rules';
import type { ContentPack, PilotEvidence, Skill } from './pilot-types';
import type { Grade, Profile, Programme } from './types';
import type { GradeCost } from './pilot-rules';
import { calculateScore, gradeOrder, gradePoints } from './domain';
import { programmeFormula } from './programme-rules';

const skill:Skill={id:'s',name:'技能',prerequisites:[],minutes:[5,10]};
function evidence(id:string,at:string,familyId:string,patch:Partial<PilotEvidence>={}):PilotEvidence{return {id,topicId:'t',questionId:id,quizId:id,date:at.slice(0,10),at,awarded:1,max:1,independent:true,familyId,skillIds:['s'],contentVersion:'1',ruleVersion:'1',criticalPassed:true,reviewed:true,...patch}}
describe('pilot evidence rules',()=>{
 it('keeps unknown separate from wrong',()=>expect(assessSkill(skill,[]).score).toBeNull());
 it('requires true elapsed time, different questions and families',()=>{const a=evidence('a','2026-10-27T15:59:00Z','f1'),b=evidence('b','2026-10-27T16:01:00Z','f2'),c=evidence('c','2026-10-28T15:58:00Z','f2');expect(assessSkill(skill,[a,b,c]).label).toBe('初步掌握');c.at='2026-10-28T16:00:00Z';expect(assessSkill(skill,[a,b,c]).label).toMatch(/^較穩定/)});
 it('rejects hinted, unreviewed, duplicate and single-family farming',()=>{const records=[evidence('a','2026-10-26T10:00:00Z','one'),evidence('b','2026-10-27T10:00:00Z','one'),evidence('c','2026-10-28T10:00:00Z','one')];expect(assessSkill(skill,records).label).toBe('初步掌握');expect(assessSkill(skill,records.map(e=>({...e,independent:false}))).count).toBe(0);expect(assessSkill(skill,records.map(e=>({...e,reviewed:false}))).count).toBe(0);expect(assessSkill(skill,[records[0],records[0],records[0]]).count).toBe(1)});
 it('retains a pause even after a new chat or correct repeat',()=>{let c=updateCycle([],'s',false,'q1','now');c=updateCycle(c,'s',false,'q2','now');expect(c[0].paused).toBe(true);c=updateCycle(c,'s',true,'q2','later');expect(c[0].paused).toBe(true);expect(c[0].failures).toBe(2)});
 it('uses reviewed per-skill thresholds rather than silently applying a universal rule',()=>{const records=[evidence('a','2026-10-26T10:00:00Z','a'),evidence('b','2026-10-27T11:00:00Z','b'),evidence('c','2026-10-27T12:00:00Z','b')];expect(assessSkill({...skill,policy:{stableQuestions:4}},records).label).toBe('初步掌握')});
});
describe('grade path enumeration',()=>{
 const profile={grades:{maths:'5',chem:'2',eng:'4'},targetGrades:{chem:'5'},subjects:['maths','chem','eng']} as unknown as Profile;
 const programme={minimum:{chem:'3'},formula:{count:2,required:[],weights:{},scale:'standard',verified:true}} as unknown as Programme;
 it('finds a replacement requiring multiple levels rather than adding one-level gains',()=>{const r=compareGradePaths(profile,programme,[{subjectId:'chem',from:'2',to:'3',hours:[1,2],source:'test'},{subjectId:'chem',from:'3',to:'4',hours:[2,3],source:'test'},{subjectId:'chem',from:'4',to:'5',hours:[4,6],source:'test'}],20);expect(r.paths.some(p=>p.grades.chem==='4'&&p.minimumMet&&p.hours?.[1]===5)).toBe(true);expect(r.paths.some(p=>p.grades.chem==='3'&&p.gain===0)).toBe(true);expect(r.paths.some(p=>p.grades.chem==='5'&&p.gain===1)).toBe(true)});
 it('keeps missing time costs unknown while allowing reference formula',()=>{const r=compareGradePaths(profile,programme,[],10);expect(r.paths.find(p=>p.grades.chem==='4')?.hours).toBeNull();expect(compareGradePaths(profile,{...programme,formula:{...programme.formula!,verified:false}},[],10).baseline).toBe(9)});
});

function diamondPack():ContentPack{
  const skills=Array.from({length:50},(_,i)=>({
    ...skill,id:'s'+i,prerequisites:[i+1,i+2].filter(n=>n<50).map(n=>'s'+n)
  }));
  const skillIds=skills.map(s=>s.id);
  return {
    id:'diamond',version:1,title:'DAG',topicId:'t',subjectId:'m',status:'draft',source:'fixture',
    skills,reviews:[],professionalVerified:false,lessons:[{title:'lesson',text:'text',skillIds}],
    questions:Array.from({length:4},(_,i)=>({
      id:'q'+i,familyId:'f'+i,skillIds,topicId:'t',subjectId:'m',source:'fixture',paper:'1',original:true,
      kind:'numeric',difficulty:'基礎',marks:1,expectedMinutes:1,prompt:'1+1',answer:'2',hint:'add',explanation:'sum',
      scoring:[{id:'a',critical:true,marks:1}]
    }))
  };
}
describe('skill prerequisite graph',()=>{
  it('validates a 50-node diamond DAG in under 50ms',()=>{
    const pack=diamondPack();
    const start=performance.now(),errors=validatePack(pack),elapsed=performance.now()-start;
    expect(errors).toEqual([]);
    expect(elapsed).toBeLessThan(50);
  });
  it('reports cycles and missing prerequisites for all affected ancestors only',()=>{
    const pack=diamondPack();
    pack.skills[2].prerequisites=['s1'];
    expect(validatePack(pack)).toEqual(['s0','s1','s2'].map(id=>id+'：先修缺失或循環'));
    pack.skills[2].prerequisites=['absent'];
    expect(validatePack(pack)).toEqual(['s0','s1','s2'].map(id=>id+'：先修缺失或循環'));
  });
});

function exhaustive(profile:Profile,programme:Programme,costs:GradeCost[],budget:number){
  const formula=programmeFormula(programme);
  const baseline=calculateScore(profile.grades,formula).score;
  const minimum=Object.entries(programme.minimum);
  const conflicts=minimum.filter(([id,min])=>profile.targetGrades[id]!==undefined&&gradePoints(profile.targetGrades[id])<gradePoints(min)).map(([id])=>id);
  const paths:ReturnType<typeof compareGradePaths>['paths'][number][]=[];
  if(baseline===null)return {baseline,conflicts,paths,missing:'請補充計分所需的整科成績'};
  const ids=Object.keys(profile.targetGrades).filter(id=>gradeOrder.includes(profile.grades[id])&&gradeOrder.includes(profile.targetGrades[id])&&profile.grades[id]!=='U').slice(0,8);
  const ranges=ids.map(id=>gradeOrder.slice(gradeOrder.indexOf(profile.grades[id]),gradeOrder.indexOf(profile.targetGrades[id])+1));
  if(ranges.some(row=>!row.length))return {baseline,conflicts,paths,missing:'組合過多，請縮小目標範圍'};
  function enumerate(i:number,grades:Record<string,Grade>){
    if(i<ids.length){
      for(const grade of ranges[i])enumerate(i+1,{...grades,[ids[i]]:grade});
      return;
    }
    const score=calculateScore(grades,formula).score;
    if(score===null)return;
    let lo=0,hi=0,known=true;
    const assumptions=new Set<string>();
    for(const id of ids){
      for(let j=gradeOrder.indexOf(profile.grades[id]);j<gradeOrder.indexOf(grades[id]);j++){
        const c=costs.find(c=>c.subjectId===id&&c.from===gradeOrder[j]&&c.to===gradeOrder[j+1]);
        if(!c||!c.source||c.hours[0]<0||c.hours[1]<c.hours[0])known=false;
        else{lo+=c.hours[0];hi+=c.hours[1];assumptions.add(c.source)}
      }
    }
    const minimumMet=minimum.every(([id,min])=>grades[id]!==undefined&&gradePoints(grades[id])>=gradePoints(min));
    paths.push({grades,gain:Math.round((score-baseline!)*100)/100,minimumMet,feasible:known?hi<=budget:null,hours:known?[lo,hi]:null,assumptions:[...assumptions]});
  }
  enumerate(0,{...profile.grades});
  paths.sort((a,b)=>Number(b.minimumMet)-Number(a.minimumMet)||Number(b.feasible===true)-Number(a.feasible===true)||b.gain-a.gain||(a.hours?.[1]??Infinity)-(b.hours?.[1]??Infinity));
  return {baseline,conflicts,paths:paths.slice(0,20),missing:paths.some(p=>!p.hours)?'部分提分成本待估；不提供錄取概率':null};
}

function gradeFixture(n:number,target:Grade){
  const ids=Array.from({length:n},(_,i)=>'m'+i);
  const grades=Object.fromEntries(ids.map(id=>[id,'1']));
  const targetGrades=Object.fromEntries(ids.map(id=>[id,target]));
  const profile={grades,targetGrades,subjects:ids} as Profile;
  const programme={minimum:{},formula:{count:n,required:[],weights:{},scale:'enhanced',verified:true}} as unknown as Programme;
  const costs:GradeCost[]=ids.flatMap((subjectId,i)=>gradeOrder.slice(2).map((to,j):GradeCost=>({
    subjectId,from:gradeOrder[j+1],to,hours:[1,2+i],source:'source'+i
  })));
  return {profile,programme,costs};
}
describe('bounded grade search',()=>{
  it('matches exhaustive paths including stable ties, unknown costs, cutoffs and budgets',()=>{
    const {profile,programme,costs}=gradeFixture(4,'4');
    programme.formula={...programme.formula!,count:2,weights:{m1:1.5,m2:2},maxWeightedSubjects:1,sixthBonus:0.1};
    const partial=costs.filter(c=>c.subjectId!=='m3'||c.from!=='3');
    const fractions=costs.map((c,i):GradeCost=>({...c,hours:[0.1,(1+i%3)/10]}));
    for(const minimum of [{},{m1:'3',m2:'4'},{m0:'5'},{absent:'2'}] as Programme['minimum'][]){
      programme.minimum=minimum;
      for(const rows of [costs,partial,[],fractions,[...costs,{...costs[0],source:''}]]){
        for(const budget of [0,0.6,6,100]){
          expect(compareGradePaths(profile,programme,rows,budget)).toEqual(exhaustive(profile,programme,rows,budget));
        }
      }
    }
  });
  it('preserves unknown costs outside the top 20 and rejects empty grade ranges',()=>{
    const {profile,programme,costs}=gradeFixture(4,'4');
    programme.minimum={m0:'3'};
    const partial=costs.filter(c=>c.subjectId!=='m3');
    const result=compareGradePaths(profile,programme,partial,100);
    expect(result).toEqual(exhaustive(profile,programme,partial,100));
    expect(result.missing).toBeTruthy();
    expect(result.paths.every(p=>p.hours!==null)).toBe(true);
    profile.grades.m1='5';
    expect(compareGradePaths(profile,programme,costs,100)).toEqual(exhaustive(profile,programme,costs,100));
    profile.grades.m1='U';
    expect(compareGradePaths(profile,programme,costs,100)).toEqual(exhaustive(profile,programme,costs,100));
  });
  it('allows 100,000 tied leaves including their internal nodes and caps larger unprunable searches',()=>{
    const {profile,programme,costs}=gradeFixture(8,'5');
    Object.assign(profile.targetGrades,{m5:'4',m6:'4',m7:'2'}); // 5^5 * 4^2 * 2
    programme.formula={...programme.formula!,count:1,allowed:['m0'],weights:{m0:0}};
    costs.forEach(c=>c.hours=[0,0]);
    const result=compareGradePaths(profile,programme,costs,0);
    expect(result.missing).toBeNull();
    expect(result.paths).toHaveLength(20);
    expect(result.paths[0].grades).toEqual(profile.grades);
    expect(result.paths[19].grades).toEqual({...profile.grades,m5:'3',m6:'2',m7:'2'});
    profile.targetGrades.m7='3';
    expect(compareGradePaths(profile,programme,costs,0)).toEqual({baseline:0,conflicts:[],paths:[],missing:'組合過多，請縮小目標範圍'});
  });
  it('prunes 7^8 combinations and keeps the exact best 20',()=>{
    const {profile,programme,costs}=gradeFixture(8,'5**');
    const start=performance.now(),result=compareGradePaths(profile,programme,costs,1000),elapsed=performance.now()-start;
    expect(result.missing).toBeNull();
    expect(result.paths).toHaveLength(20);
    expect(result.paths[0].gain).toBe(60);
    expect(result.paths[19].gain).toBe(57);
    expect(elapsed).toBeLessThan(1000);
  });
});
