import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createPilot} from './app.ts';
import {newState} from './store.ts';
import {Billing} from './billing.ts';
import {quadraticSkills} from '../src/quadratic-skills.ts';
import {quadraticItems,checkMath,mathValue,assessmentMath} from './quadratic-practice.ts';
import {practiceState,registerQuestion,registerChatQuestions,putAttempt,assistQuestion,resolveQuestion,answerIntent,queueReview,learningView,markReferencedAssistance} from './practice-state.ts';
import {studySkills,planningPacks} from './studio-state.ts';
import {planStudent} from './planner.ts';
import {addDays,hasConflict,minutesTime,timeMinutes,dailyCapacity} from '../src/domain.ts';
import type {Task} from '../src/types.ts';
import {generateAssessment,validateQuiz,QUIZ_CONTRACT} from './quiz-contract.ts';
import {units} from './studio-state.ts';
import {lessonVisual} from './lesson-pdf.ts';

const fence=(kind:string,v:unknown)=>'```'+kind+'\n'+JSON.stringify(v)+'\n```';
let mode='chat',calls=0,lastSystem='',release:(()=>void)|undefined;
const provider=createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const b=JSON.parse(raw);calls++;lastSystem=b.messages[0].content;let content='';
 if(lastSystem.includes('獨立核對學生質疑')){if(mode==='wait')await new Promise<void>(r=>release=r);content=mode==='bad'?'invalid':JSON.stringify({score:100,verdict:'correct',text:'The supplied answer is correct.',reason:'The two factors give the stated roots.'});}
 else if(lastSystem.includes('獨立的香港中學生練習復核者'))content=JSON.stringify({verdict:'pass',reason:'Fixture review'});
 else if(mode==='answer') {const id=lastSystem.match(/questionId:"([^"]+)"/)?.[1];content=fence('review',{scope:'none'})+'\n'+fence('teaching',{attempt:{questionId:id,score:0,verdict:'incorrect',text:'Fixture model disagrees.',reason:'Deliberately wrong to test the code oracle.'}})+'\nCheck the coefficient in standard form.';}
 else content=fence('review',{scope:'all'})+'\n'+fence('teaching',{exerciseSkills:['quadratic-factor']})+'\n'+fence('exercise',{question:'Solve x²−5x+6=0. Give the larger root.',answer:'3',explanation:'The roots are 2 and 3.',hint:'Factorise first.'});
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content}}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}));
});
const app=createPilot({database:':memory:',databaseUrl:process.env.HOKSE_CHECK_DATABASE_URL,encryptionKey:process.env.HOKSE_CHECK_ENCRYPTION_KEY,allowSetup:false}),billing=new Billing(app.store);
let base='',cookie='',other='',student:any;
async function call(path:string,method='GET',body?:unknown,who=cookie){return fetch(base+'/api/v1'+path,{method,headers:{Cookie:who,'X-Hokse-Client':'1',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});}
async function json(path:string,method='GET',body?:unknown,who=cookie){const r=await call(path,method,body,who),data=await r.json();assert.ok(r.ok,JSON.stringify({path,status:r.status,data}));return data;}
const model='pggo-抗截断-practice-fixture',review='pggo-抗截断-review-fixture';
test.before(async()=>{await new Promise<void>(r=>provider.listen(0,'127.0.0.1',r));await app.store.ready;await app.store.putModel({id:'default',name:'Fixture',baseUrl:'http://127.0.0.1:'+(provider.address() as any).port+'/v1',secret:'',model,protocol:'openai-chat',enabled:true});const p=await billing.policy();p.models[model]={credits:2,enabled:true};p.models[review]={credits:5,enabled:true};p.reviewModel=review;p.plans.Free.models=[model];p.plans.Free.defaultModel=model;delete p.plans.Free.defaultModels;await billing.updatePolicy('fixture',p);const suffix=crypto.randomUUID().slice(0,8);student=await app.store.createUser('practice-'+suffix,'fixturepass','Practice','student');const o=await app.store.createUser('other-'+suffix,'fixturepass','Other','student');cookie='hokse_session='+await app.store.session(student);other='hokse_session='+await app.store.session(o);base='http://127.0.0.1:'+await app.listen(0);});
test.after(async()=>{await app.close();await new Promise<void>(r=>provider.close(()=>r()));});

test('six original skill families have finite code oracles and both teaching languages',()=>{for(const skill of quadraticSkills){const items=quadraticItems(skill.id,5);assert.equal(new Set(items.map(i=>i.family)).size,3);for(const q of items){assert.equal(checkMath(q,q.answer,q.mathRule?.method?.[0])!.score,100);assert.equal(checkMath(q,'99999',q.mathRule?.method?.[0])!.score,0);}assert.doesNotMatch(quadraticItems(skill.id,3,[],true).map(q=>q.prompt).join(''),/\p{Script=Han}/u);}assert.equal(checkMath(quadraticItems('quadratic-model',1)[0],'2')!.score,null);});
test('bounded mathematical expression parser accepts fractions and radicals and never runs code',()=>{assert.equal(mathValue('x = 1/2'),.5);assert.equal(mathValue('(-2+sqrt(16))/2'),1);assert.equal(mathValue('\\frac{3}{2}'),1.5);assert.equal(mathValue('√9'),3);for(const s of ['process.exit()','globalThis.x=1','1/0','2;3','while(true){}','x'.repeat(1000)])assert.ok(!Number.isFinite(mathValue(s)));const q=quadraticItems('quadratic-formula',1)[0];assert.equal(checkMath(q,'I used another valid representation')!.score,null);});
test('AI parameters are rebuilt into the requested skill and contradictions cannot enter code scoring',()=>{for(const s of quadraticSkills){const q=assessmentMath(s.id,{a:1,b:-5,c:6,root:'larger'});if(s.id==='quadratic-model')assert.equal(q,null);else {assert.ok(q);assert.equal(checkMath(q as any,q.answer)!.score,100);}}assert.equal(assessmentMath('quadratic-factor',{a:1,b:0,c:1}),null);assert.equal(assessmentMath('quadratic-standard',{a:0,b:1,c:1}),null);});
test('specific assistance and repeats survive Tutor changes; ordinary questions and acknowledgements are not attempts',()=>{const d=newState('Student'),q=registerQuestion(d,quadraticItems('quadratic-factor',1)[0],{kind:'pack',quizId:'one',ordinal:1,version:1}),otherQ=registerQuestion(d,quadraticItems('quadratic-standard',1)[0],{kind:'pack',quizId:'two',ordinal:1,version:1});assistQuestion(d,q.id,'answer');assert.equal(putAttempt(d,q,'a',q.answer).independent,false);assert.equal(putAttempt(d,otherQ,'b',otherQ.answer).independent,true);assert.equal(putAttempt(d,otherQ,'c',otherQ.answer, '',undefined,{...otherQ.source,tutor:{id:'matt',version:'1'}}).independent,false);assert.equal(putAttempt(d,otherQ,'b','changed').answer,otherQ.answer);assert.equal(putAttempt(d,q,'empty','').independent,false);for(const s of ['why is it 3?','請解釋 Q1','謝謝','thanks','不明白','這是什麼意思'])assert.equal(answerIntent(s),false,s);for(const s of ['3','x=3','我的答案是 3','I think x=3'])assert.equal(answerIntent(s),true,s);});
test('question/version ambiguity is rejected and public registry never includes private answers',()=>{const d=newState('Student'),chat:any={id:'chat',topicId:'maths-quadratic',tutor:{id:'matt',version:'1'},documents:[{id:'doc1',number:1,version:1},{id:'doc2',number:1,version:2}]},text=fence('exercise',{question:'Solve x²−5x+6=0.',answer:'PRIVATE_ANSWER',hint:'PRIVATE_HINT'});registerChatQuestions(d,chat,'message1',text,'doc1');registerChatQuestions(d,chat,'message2',text,'doc2');assert.throws(()=>resolveQuestion(d,chat,{},'Q1 my answer is 3'),/版本/);assert.equal(resolveQuestion(d,chat,{documentId:'doc2'},'Q1 my answer is 3')!.source.version,2);assert.throws(()=>resolveQuestion(newState('Other'),chat,{questionId:practiceState(d).items[0].id},'3'),/帳戶/);assert.doesNotMatch(JSON.stringify(learningView(d)),/PRIVATE_ANSWER|PRIVATE_HINT|mathRule/);});
test('pasted question assistance affects its snapshot, not the whole open unit',()=>{const d=newState('Student');d.quizzes.push({id:'formal',topicIds:['maths-quadratic'],snapshot:[{id:'formal-one',prompt:'Solve the quadratic x² − 5x + 6 = 0.'},{id:'formal-two',prompt:'Find the discriminant of x² + 8x + 2 = 0.'}]} as any);markReferencedAssistance(d,'maths-quadratic','Please explain: Solve the quadratic x² − 5x + 6 = 0.');assert.deepEqual(d.assists.map(a=>a.questionId),['formal-one']);markReferencedAssistance(d,'maths-quadratic','Thanks for the general lesson.');assert.equal(d.assists.length,1);});
test('stability needs three independent questions, two families and at least 24 hours',()=>{const d=newState('Student');for(let i=0;i<3;i++){const item=quadraticItems('quadratic-standard',1,Array(i).fill('x'))[0];item.prompt+=' '+i;const q=registerQuestion(d,item,{kind:'pack',quizId:'q'+i,ordinal:1,version:1}),a=putAttempt(d,q,'request'+i,item.answer);a.at=new Date(Date.now()-(i===0?25:0)*3600000).toISOString();}assert.match(studySkills(d).find(s=>s.id==='quadratic-standard')!.label,/較穩定/);d.studio!.attempts[2].at=d.studio!.attempts[0].at;assert.doesNotMatch(studySkills(d).find(s=>s.id==='quadratic-standard')!.label,/較穩定/);});
test('same-day review merges, and zero capacity remains unscheduled without changing protected tasks',()=>{const d=newState('Student');queueReview(d,'quadratic-factor','one');queueReview(d,'quadratic-factor','two');assert.equal(d.practice!.reviews.length,1);assert.equal(d.practice!.reviews[0].sourceIds.length,2);d.profile.dailyMinutes=Array(7).fill(0);const p=planStudent(d,planningPacks([]));assert.equal(p.tasks.length,0);assert.ok(p.unscheduled.some(t=>t.skillId==='quadratic-factor'&&t.kind==='review'));assert.equal(d.practice!.reviews[0].dueDate,addDays(d.profile.date,1));});
test('AI retest cannot reuse a recorded question, even after bounded repairs',async()=>{const q=assessmentMath('quadratic-factor',{a:1,b:-5,c:6,root:'larger'})!,{family,mathRule,...raw}=q,unit={...units[0],skills:units[0].skills.filter(s=>s.id==='quadratic-factor')},text=JSON.stringify({contractVersion:QUIZ_CONTRACT.version,items:[raw]});assert.equal(validateQuiz(text,unit,1).issues.length,0);let n=0;await assert.rejects(generateAssessment(unit,1,async()=>{n++;return text},[q.prompt]),/三次/);assert.equal(n,3);});
test('expired claimed appeals stay disputed, clear pending and cost no credits', async () => {
  const before = await billing.view(student.id);
  const original = await app.store.state(student.id), d = structuredClone(original);
  const q = registerQuestion(d, quadraticItems('quadratic-standard', 1)[0], { kind: 'pack', ordinal: 1, version: 1 });
  const a = putAttempt(d, q, 'old-review', q.answer);
  a.pending = true;
  a.disputed = true;
  a.appeal = { status: 'pending', at: new Date(Date.now() - 190000).toISOString(), reason: 'Interrupted review', previous: a.feedback };
  await app.store.save(student.id, d);
  try {
    const { studio } = await json('/bootstrap');
    const recovered = studio.attempts.find((attempt: typeof a) => attempt.id === a.id);
    assert.equal(recovered.appeal.status, 'uncertain');
    assert.equal(recovered.feedback.score, null);
    assert.equal(recovered.disputed, true);
    assert.equal(recovered.pending, false);
    practiceState(d);
    assert.equal(studySkills(d).find(s => s.id === q.skillId)!.count, 0);
    const after = await billing.view(student.id);
    assert.equal(after.spent - before.spent, 0);
    assert.equal(after.held - before.held, 0);
  } finally {
    await app.store.save(student.id, { ...original, revision: d.revision });
  }
});
test('PDF branch diagrams route a common condition above the outcomes',()=>{const svg=lessonVisual({kind:'diagram',layout:'flow',title:'Roots',nodes:[{id:'d',label:'Calculate D'},{id:'two',label:'Two roots'},{id:'one',label:'One root'},{id:'none',label:'No roots'}],edges:[{from:'d',to:'two',label:'D > 0'},{from:'d',to:'one',label:'D = 0'},{from:'d',to:'none',label:'D < 0'}]});assert.match(svg,/x1="315" y1="62"/);assert.match(svg,/D &lt; 0/);assert.doesNotMatch(svg,/x1="105" y1="50" x2="525"/);});
test('targeted pack limits, privacy, novel questions, idempotency and same-snapshot PDF export',async()=>{const requestId=crypto.randomUUID(),body={subjectId:'maths',skillId:'quadratic-standard',count:3,purpose:'assessment',source:'auto',requestId};const q=await json('/studio/quizzes','POST',body);assert.equal(q.questions.length,3);assert.equal((await json('/studio/quizzes','POST',body)).id,q.id);assert.equal((await call('/studio/quizzes','POST',{...body,count:4})).status,409);for(const item of q.questions)assert.equal('mathRule' in item,false);assert.equal((await call('/studio/quizzes/'+q.id,'GET',undefined,other)).status,404);const before=calls,credits=(await billing.view(student.id)).spent;const pdf=await call('/studio/quizzes/'+q.id+'/pdf');assert.equal(pdf.headers.get('content-type'),'application/pdf');assert.match(Buffer.from(await pdf.arrayBuffer()).subarray(0,5).toString(),/%PDF/);assert.equal(calls,before);assert.equal((await billing.view(student.id)).spent,credits);const next=await json('/studio/quizzes','POST',{...body,retest:true,count:2,requestId:crypto.randomUUID()});assert.ok(next.questions.every((x:any)=>!q.questions.some((y:any)=>x.prompt===y.prompt)));assert.equal((await call('/studio/quizzes','POST',{...body,count:3,retest:true,requestId:crypto.randomUUID()})).status,422);});
test('empty submit neither calls AI nor queues review; exact code result ignores hallucinated feedback',async()=>{const q=await json('/studio/quizzes','POST',{subjectId:'maths',skillId:'quadratic-discriminant',count:1,purpose:'assessment',source:'auto',requestId:crypto.randomUUID()}),before=calls;await json('/studio/quizzes/'+q.id+'/submit','POST',{});assert.equal(calls,before);const d=await app.store.state(student.id);assert.equal(d.practice?.reviews.some(r=>r.skillId==='quadratic-discriminant'),false);assert.equal(d.studio!.attempts.find(a=>a.quizId===q.id)!.independent,false);});
test('the original formal learning-state route remains available beside the new registry',async()=>{assert.equal((await call('/learning-state')).status,200);assert.equal((await call('/learning')).status,200);});
test('one chat operation saves targeted feedback, code wins, and a question about it does not add an attempt',async()=>{mode='answer';const q=await json('/studio/quizzes','POST',{subjectId:'maths',skillId:'quadratic-standard',count:1,purpose:'assessment',source:'auto',requestId:crypto.randomUUID()}),privateQ=(await app.store.state(student.id)).practice!.items.find(i=>i.id===q.questions[0].id)!;const chat=await json('/chats','POST',{topicId:'maths-quadratic',tutorId:'david'}),spent=(await billing.view(student.id)).spent,requestId=crypto.randomUUID();const result=await call('/chats/'+chat.id+'/messages','POST',{questionId:privateQ.id,content:privateQ.answer,requestId});assert.equal(result.status,200);assert.match(await result.text(),/event: done/);let d=await app.store.state(student.id),a=d.studio!.attempts.find(a=>a.requestId===requestId)!;assert.equal(a.pending,false);assert.equal(a.feedback.score,100);assert.equal(a.feedback.source,'code');assert.equal((await billing.view(student.id)).spent-spent,2);const count=d.studio!.attempts.length;await (await call('/chats/'+chat.id+'/messages','POST',{questionId:privateQ.id,content:'Why does the sign change?',requestId:crypto.randomUUID()})).text();d=await app.store.state(student.id);assert.equal(d.studio!.attempts.length,count);assert.match(lastSystem,/目前指定題目/);});
test('code appeal corrects the same attempt once and costs no student credits',async()=>{let attemptId='';await app.store.transaction(async()=>{const d=await app.store.state(student.id),q=registerQuestion(d,quadraticItems('quadratic-formula',1)[0],{kind:'pack',quizId:'appeal-code',ordinal:1,version:1}),a=putAttempt(d,q,'appeal-code-request',q.answer);a.feedback={source:'ai',score:0,verdict:'incorrect',text:'Wrong fixture.',reason:'Fixture'};attemptId=a.id;await app.store.save(student.id,d);});const before=calls,spent=(await billing.view(student.id)).spent,reason='Please recheck the calculation.';const result=await json('/learning/attempts/'+attemptId+'/appeal','POST',{reason,requestId:crypto.randomUUID()});assert.equal(result.appeal.status,'corrected');assert.equal(result.feedback.score,100);await json('/learning/attempts/'+attemptId+'/appeal','POST',{reason,requestId:crypto.randomUUID()});assert.equal(calls,before);assert.equal((await billing.view(student.id)).spent,spent);assert.equal((await call('/learning/attempts/'+attemptId+'/appeal','POST',{reason,requestId:crypto.randomUUID()},other)).status,404);});
test('concurrent AI appeals claim once, use review model, and remain free with zero allowance',async()=>{let id='';await app.store.transaction(async()=>{const d=await app.store.state(student.id),q=registerQuestion(d,{id:crypto.randomUUID(),skillId:'quadratic-factor',kind:'short',family:'chat-appeal',prompt:'Explain the roots.',answer:'x=2 or x=3',explanation:'Factorise.',hint:'Factors',criterion:'Correct roots'}, {kind:'chat',chatId:'appeal-chat',ordinal:1,version:1}),a=putAttempt(d,q,'appeal-ai-request','The two factors are zero.');id=a.id;await app.store.save(student.id,d);});const p=await billing.policy();p.plans.Free.credits=0;await billing.updatePolicy('fixture',p);mode='wait';const before=calls,one=json('/learning/attempts/'+id+'/appeal','POST',{reason:'Check both factors.',requestId:crypto.randomUUID()});while(!release)await new Promise(r=>setTimeout(r,10));const two=await json('/learning/attempts/'+id+'/appeal','POST',{reason:'Check again.',requestId:crypto.randomUUID()});assert.equal(two.appeal.status,'pending');release!();release=undefined;const result=await one;assert.equal(result.feedback.score,100);assert.equal(calls-before,1);assert.match(lastSystem,/獨立核對/);const logs=await billing.logs(new URLSearchParams());assert.ok(logs.rows.some(l=>l.model===review&&l.plan==='Platform'));assert.equal((await billing.view(student.id)).held,0);const fresh=await billing.policy();fresh.plans.Free.credits=500;await billing.updatePolicy('fixture',fresh);});
test('guided factorisation course persists unassisted part progress, blocks assisted inflation until fresh variant retest, and costs zero AI credits',async()=>{const beforeCalls=calls,beforeSpent=(await billing.view(student.id)).spent;const cat=await json('/catalog');assert.equal(cat.topics.find((t:any)=>t.id==='maths-factorisation')?.ready,true);const unassisted=await json('/learning/guided','POST',{topicId:'maths-factorisation',itemId:'fac-p1-c1',action:'submit',answer:'7pq(2p - 3q)'});assert.equal(unassisted.check.verdict,'correct');assert.equal(unassisted.state.independent,true);assert.equal(unassisted.progress.parts[0].percent,50);await json('/learning/guided','POST',{topicId:'maths-factorisation',itemId:'fac-p1-c2',action:'assist'});const assisted=await json('/learning/guided','POST',{topicId:'maths-factorisation',itemId:'fac-p1-c2',action:'submit',answer:'4x^2y(2x - 3y + 1)'});assert.equal(assisted.check.verdict,'correct');assert.equal(assisted.state.solved,true);assert.equal(assisted.state.independent,false);assert.equal(assisted.progress.parts[0].percent,50);const rotated=await json('/learning/guided','POST',{topicId:'maths-factorisation',itemId:'fac-p1-c2',action:'next-variant'});assert.equal(rotated.state.variantIndex,1);const retest=await json('/learning/guided','POST',{topicId:'maths-factorisation',itemId:'fac-p1-c2',action:'submit',answer:'3a^2b(3a + 5b - 1)'});assert.equal(retest.check.verdict,'correct');assert.equal(retest.state.independent,true);assert.equal(retest.progress.parts[0].percent,100);const boot=await json('/bootstrap');assert.equal(boot.learning.guided['fac-p1-c2'].independent,true);assert.ok(boot.events.some((e:any)=>e.topicId==='maths-factorisation'&&e.type==='quiz'));const facChat=await json('/chats','POST',{topicId:'maths-factorisation',tutorId:'david'});assert.equal(facChat.topicId,'maths-factorisation');assert.equal(calls,beforeCalls);assert.equal((await billing.view(student.id)).spent,beforeSpent);});

test('chat question reads preserve student revision and plan previews, hydrating legacy exercises once', async () => {
  await billing.adminAccount('fixture', student.id, 'Plus');
  const ordinary = await json('/chats', 'POST', { topicId: 'maths-factorisation', tutorId: 'david' });
  const quadratic = await json('/chats', 'POST', { topicId: 'maths-quadratic', tutorId: 'david' });
  const questions = (id: string) => json('/learning/chats/' + id + '/questions');
  const revision = async () => {
    const row = await app.store.db.prepare('SELECT revision FROM students WHERE user_id=?').get(student.id);
    assert.ok(row);
    return Number(row.revision);
  };
  await app.store.transaction(async () => {
    const data = await app.store.state(student.id);
    const chat = data.chats.find(c => c.id === quadratic.id);
    assert.ok(chat);
    chat.messages.push({
      id: crypto.randomUUID(), role: 'assistant', status: 'complete',
      content: fence('exercise', { question: 'Solve x²−5x+6=0. Give the larger root.', answer: '3' }),
    });
    await app.store.save(student.id, data);
  });

  const before = await revision();
  const first = await questions(quadratic.id);
  assert.equal(first.length, 1);
  assert.equal(await revision(), before + 1);
  const preview = await json('/plans/preview', 'POST', {});
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(await questions(ordinary.id), []);
    assert.equal(await revision(), before + 1);
    assert.deepEqual(await questions(quadratic.id), first);
    assert.equal(await revision(), before + 1);
  }
  const applied = await call('/plans/apply', 'POST', { previewId: preview.previewId });
  assert.equal(applied.status, 200, await applied.text());
});

test('14-day interval jumps match five-minute stepping across overlaps, odd offsets and midnight',()=>{
  const data=newState('Student');
  const date='2026-12-14';
  data.profile.date=date;
  data.profile.subjects=['maths'];
  data.profile.dailyMinutes=[42,62,20,12,34,12,12];
  data.profile.availability=['18:00','18:00','23:40','23:48','18:00','18:00','18:00'];
  function lock(day:number,start:string,minutes:number,extra:Partial<Task>={}){
    data.tasks.push({id:String(data.tasks.length),date:addDays(date,day),start,minutes,subjectId:'other',title:'locked',reason:'fixture',kind:'study',locked:true,status:'pending',...extra});
  }
  for(const offset of [0,7]){
    lock(offset,'18:03',30);
    lock(offset+1,'18:23',15);
    lock(offset+1,'18:02',20);
    lock(offset+1,'18:17',15);
    lock(offset+2,'23:46',8);
    lock(offset+3,'23:48',30,{kind:'exam'});
    lock(offset+4,'18:13',10,{status:'done',locked:false});
    lock(offset+5,'18:00',40,{schedule:'floating'});
    lock(offset+6,'',30);
  }
  const saved=structuredClone(data.tasks);
  const packs=Array.from({length:30},(_,i)=>({...planningPacks([])[0],id:'p'+i,topicId:'t'+i,subjectId:'maths'}));
  const expected:[string,string][]=[];
  for(let d=0;d<14;d++){
    const day=addDays(date,d);
    const used=data.tasks.filter(t=>t.date===day&&t.start&&t.kind!=='exam'&&t.schedule!=='floating').reduce((sum,t)=>sum+t.minutes,0);
    let cursor=timeMinutes(data.profile.availability[d%7]);
    for(let left=dailyCapacity(data.profile,day)-used;left>=12;left-=12){
      while(cursor+12<=1440&&hasConflict({date:day,start:minutesTime(cursor),minutes:12},data.tasks))cursor+=5;
      if(cursor+12>1440)break;
      expected.push([day,minutesTime(cursor)]);
      cursor+=12;
    }
  }
  const result=planStudent(data,packs,undefined,new Date(date+'T01:00:00Z'));
  assert.deepEqual(result.tasks.map(t=>[t.date,t.start]),expected);
  assert.deepEqual(expected.slice(0,5).map(pair=>pair[1]),['18:35','18:40','23:48','18:00','18:27']);
  assert.equal(expected.length,14);
  assert.equal(expected.at(-1)?.[0],addDays(date,13));
  assert.equal(result.unscheduled.length,16);
  assert.deepEqual(data.tasks,saved);
});
