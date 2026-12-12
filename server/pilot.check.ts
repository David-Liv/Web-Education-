import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { chunkRowsForBatchInsert } from './cloud-data.ts';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, join, sep } from 'node:path';
import { Store, passwordHash, passwordMatches } from './store.ts';
import { BoundedAttemptLimiter } from './rate-limit.ts';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { scryptSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createPilot } from './app.ts';
import { initialPacks } from './content.ts';
import { packCSV, packFromCSV } from './csv.ts';
import { validatePack } from '../src/pilot-rules.ts';
import { dailyCapacity, hasConflict } from '../src/domain.ts';
import { reconcileToday } from './planner.ts';
import { Billing } from './billing.ts';
import { newState } from './store.ts';

const password='fixture-password-123';
const app=createPilot({database:':memory:',databaseUrl:process.env.HOKSE_CHECK_DATABASE_URL,encryptionKey:process.env.HOKSE_CHECK_ENCRYPTION_KEY});let base='',admin='',reviewer='';
async function call(path:string,cookie='',method='GET',body?:unknown,headers:Record<string,string>={}){
  const r=await fetch(base+'/api/v1'+path,{method,headers:{'X-Hokse-Client':'1','X-Hokse-Request-ID':crypto.randomUUID(),...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});
  const data=await r.json();
  return {status:r.status,data,headers:r.headers,cookie:r.headers.get('set-cookie')?.split(';')[0]??''};
}
async function student(){const username='s'+crypto.randomUUID().slice(0,8);const r=await call('/admin/users',admin,'POST',{username,name:'測試學生',password,role:'student'});assert.equal(r.status,201);const login=await call('/auth/login','','POST',{username,password});assert.equal(login.status,200);return {cookie:login.cookie,id:r.data.id}}
async function quiz(cookie:string,input:any={}){const r=await call('/quizzes',cookie,'POST',{subjectId:'maths',topicIds:['maths-quadratic'],kind:'diagnostic',count:5,...input});assert.equal(r.status,201,JSON.stringify(r.data));return r.data}
async function answersFor(q:any,correct=true){const original=(await app.store.packs()).flatMap(p=>p.questions);return Object.fromEntries(q.questions.map((item:any)=>[item.id,{value:correct?original.find(x=>x.id===item.id)!.answer:'999999',hinted:false}]))}
test.before(async()=>{
  base=`http://127.0.0.1:${await app.listen(0)}`;
  const setup=await call('/auth/setup','','POST',{username:'developer',name:'測試開發者',password});assert.equal(setup.status,200);admin=setup.cookie;
  assert.equal((await call('/admin/users',admin,'POST',{username:'reviewer',name:'測試復核者',password,role:'reviewer'})).status,201);
  reviewer=(await call('/auth/login','','POST',{username:'reviewer',password})).cookie;
});
test.after(async()=>{await app.close()});

test('v7 upgrades a legacy SQLite database and backfills only submitted pending marks once', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hokse-v7-'));
  const path = join(folder, 'legacy.sqlite');
  try {
    const legacy = new DatabaseSync(path);
    try {
      legacy.exec(`CREATE TABLE migrations(version INTEGER PRIMARY KEY);
        INSERT INTO migrations VALUES(6);
        CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,password TEXT NOT NULL);
        CREATE TABLE students(user_id TEXT PRIMARY KEY REFERENCES users(id),revision INTEGER NOT NULL,body TEXT NOT NULL);`);
      const pending = { state: 'pending' };
      const body = JSON.stringify({ ...newState('Legacy'), quizzes: [
        { submittedAt: '2026-10-01', results: [pending, { state: 'graded' }, pending] },
        { submittedAt: '2026-10-02', results: [pending] }, { results: [pending] }, { submittedAt: '2026-10-03' },
      ] });
      const insertUser = legacy.prepare('INSERT INTO users VALUES(?,?,?,?,?)');
      const insertStudent = legacy.prepare('INSERT INTO students VALUES(?,?,?)');
      legacy.exec('BEGIN');
      const empty = JSON.stringify(newState('Empty'));
      for (let i = 0; i < 100; i++) {
        const id = 'empty-' + i;
        insertUser.run(id, id, 'Empty', 'student', 'unused');
        insertStudent.run(id, 0, empty);
      }
      insertUser.run('old', 'legacy', 'Legacy', 'student', 'unused');
      insertStudent.run('old', 0, body);
      legacy.exec('COMMIT');
    } finally { legacy.close(); }
    for (const first of [true, false]) {
      const store = new Store(path);
      const original = store.db.prepare;
      let scans = 0;
      store.db.prepare = function(sql) {
        if (/SELECT .*body FROM students/i.test(sql)) scans++;
        return original.call(this, sql);
      };
      try {
        await store.ready;
        assert.equal(scans, first ? 2 : 0);
        const column = (await store.db.prepare('PRAGMA table_info(students)').all()).find(c => c.name === 'pending_grade_count');
        assert.equal(column?.notnull, 1);
        assert.equal(column?.dflt_value, '0');
        assert.equal((await store.db.prepare('SELECT pending_grade_count FROM students WHERE user_id=?').get('old'))?.pending_grade_count, 3);
        assert.equal((await store.db.prepare('SELECT count(*) AS n FROM students WHERE pending_grade_count=0').get())?.n, 100);
        assert.equal((await store.db.prepare('SELECT count(*) AS n FROM migrations WHERE version=7').get())?.n, 1);
      } finally { await store.close(); }
    }
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

test('session pruning runs once for two logins and all five query indexes exist', async () => {
  const store = new Store(':memory:', {
    databaseUrl: process.env.HOKSE_CHECK_DATABASE_URL, encryptionKey: process.env.HOKSE_CHECK_ENCRYPTION_KEY,
  });
  try {
    await store.ready;
    const db = store.db;
    const indexes = await db.prepare(db.kind === 'postgres'
      ? "SELECT indexname AS name FROM pg_indexes WHERE schemaname='hokse'"
      : "SELECT name FROM sqlite_master WHERE type='index'").all();
    for (const name of ['sessions_expires','files_user','previews_user','forum_posts_active_top','students_pending_grade']) {
      assert.ok(indexes.some(index => index.name === name), name);
    }
    const user = await store.createUserWithHash('session-' + crypto.randomUUID(), 'unused', 'Session fixture', 'student');
    const original = db.prepare;
    let deletes = 0;
    db.prepare = function(sql) {
      if (/DELETE FROM sessions WHERE expires\s*<\s*\?/i.test(sql)) deletes++;
      return original.call(this, sql);
    };
    const token = await store.session(user);
    assert.equal(deletes, 1);
    await db.prepare('UPDATE sessions SET expires=0 WHERE user_id=?').run(user.id);
    const second = await store.session(user);
    assert.equal(deletes, 1);
    assert.equal(await store.identity(token), null);
    assert.equal((await store.identity(second))?.id, user.id);
  } finally { await store.close(); }
});

test('cloud restore batches cap rows, binary bytes and derive student counts without changing archive rows', () => {
  const rows = Array.from({ length: 201 }, (_, i) => [i]);
  const batches = [...chunkRowsForBatchInsert('migrations', rows)];
  assert.deepEqual(batches.map(b => b.rows.length), [100, 100, 1]);
  assert.deepEqual(batches.flatMap(b => b.rows), rows);
  assert.deepEqual([...chunkRowsForBatchInsert('users', [])], []);
  const student = ['u', 0, JSON.stringify({ quizzes: [{ submittedAt: 'now', results: [{ state: 'pending' }] }] })];
  assert.deepEqual([...chunkRowsForBatchInsert('students', [student])][0].rows, [[...student, 1]]);
  assert.equal(student.length, 3);
  const limit = 4 * 1024 * 1024;
  const half = Buffer.alloc(limit / 2).toString('base64');
  for (const table of ['files', 'forum_images'] as const) {
    const row = (data: string) => table === 'files' ? ['f','u','name','type',data] : ['i','u',null,'type',0,data,'now'];
    const sizes = (data: string[]) => [...chunkRowsForBatchInsert(table, data.map(row))].map(batch => batch.rows.length);
    assert.deepEqual(sizes(Array(21).fill('YQ==')), [10, 10, 1]);
    assert.deepEqual(sizes([half, half, 'YQ==']), [2, 1]);
    assert.deepEqual(sizes([half, 'YQ==', half]), [2, 1]);
    const big = Buffer.alloc(limit + 1, 17);
    const [batch] = chunkRowsForBatchInsert(table, [row(big.toString('base64'))]);
    const first = batch.rows[0][table === 'files' ? 4 : 5];
    assert.ok(Buffer.isBuffer(first) && first.length === limit);
    assert.deepEqual(Buffer.concat([first, batch.tail!]), big);
  }
});

test('pack reads are scoped to the requested route', async t => {
  const { cookie } = await student();
  const db = app.store.db, original = db.prepare;
  let reads = 0;
  db.prepare = function(sql) {
    if (/\bFROM\s+packs\b/i.test(sql)) reads++;
    return original.call(this, sql);
  };
  try {
    for (const [path, session] of [['/profile', cookie], ['/calculator', cookie], ['/admin/users', admin], ['/learning', cookie]]) {
      assert.equal((await call(path, session)).status, 200);
      assert.equal(reads, 0, path);
    }
    assert.equal((await call('/tasks', cookie, 'POST', { title: 'Task', date: '2028-02-14', start: '18:00', minutes: 30, subjectId: 'maths' })).status, 201);
    assert.equal((await call('/notes', cookie, 'POST', { body: 'Note' })).status, 201);
    assert.equal(reads, 0);
    assert.equal((await call('/admin/content', admin)).status, 200);
    assert.equal(reads, 1);
    t.diagnostic('packs queries: profile/calculator/admin users/learning/tasks/notes 0 each, admin content 1');
  } finally {
    db.prepare = original;
  }
});

test('web sessions remain HttpOnly and Bearer sessions take precedence over cookies and revoke independently',async()=>{
  const credentials={username:'developer',password};
  const web=await call('/auth/login','','POST',credentials);
  assert.equal(web.status,200);
  assert.match(web.headers.get('set-cookie')??'',/^hokse_session=.+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800/);
  assert.ok(!('sessionToken' in web.data));
  assert.equal((await call('/bootstrap',web.cookie)).status,200);

  const login=await call('/auth/login','','POST',credentials,{'X-Hokse-Auth-Mode':'bearer'});
  assert.equal(login.status,200);
  assert.equal(login.headers.get('set-cookie'),null);
  assert.ok(typeof login.data.sessionToken==='string'&&login.data.sessionToken.length>0);
  const headers={Authorization:'Bearer '+login.data.sessionToken};
  assert.equal((await call('/bootstrap','','GET',undefined,headers)).status,200);
  const guide=await fetch(base+'/api/v1/admin/guide?download=1',{headers});
  assert.equal(guide.status,200);
  assert.match(guide.headers.get('content-disposition')??'',/attachment/);
  assert.ok((await guide.text()).length>0);
  for(const Authorization of ['Bearer bad-token','Bearer','Basic invalid','Bearer bad token']){
    assert.equal((await call('/bootstrap',web.cookie,'GET',undefined,{Authorization})).status,401);
  }
  const logout=await call('/auth/logout','','POST',undefined,headers);
  assert.equal(logout.status,200);
  assert.equal(logout.headers.get('set-cookie'),null);
  assert.equal((await call('/bootstrap','','GET',undefined,headers)).status,401);
  assert.equal((await call('/bootstrap',web.cookie)).status,200);
  const webLogout=await call('/auth/logout',web.cookie,'POST');
  assert.match(webLogout.headers.get('set-cookie')??'',/Max-Age=0/);
});

test('CORS preflight and Bearer requests allow only listed origins without credentials',async()=>{
  const pilot=createPilot({database:':memory:',allowedOrigins:['capacitor://localhost','tauri://localhost','*']});
  const url=`http://127.0.0.1:${await pilot.listen(0)}/api/v1`;
  try{
    const body=JSON.stringify({username:'developer',password});
    const client={'X-Hokse-Client':'1','X-Hokse-Auth-Mode':'bearer','Content-Type':'application/json'};
    const setup=await fetch(url+'/auth/setup',{method:'POST',headers:client,body});
    assert.equal(setup.status,200);
    assert.equal(setup.headers.get('set-cookie'),null);
    assert.ok((await setup.json()).sessionToken);

    const preflight=await fetch(url+'/auth/login',{method:'OPTIONS',headers:{Origin:'capacitor://localhost','Access-Control-Request-Method':'POST'}});
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get('access-control-allow-origin'),'capacitor://localhost');
    assert.equal(preflight.headers.get('vary'),'Origin');
    assert.equal(preflight.headers.get('access-control-expose-headers'),'Content-Disposition');
    assert.equal(preflight.headers.get('access-control-allow-methods'),'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    assert.equal(preflight.headers.get('access-control-allow-headers'),'Authorization, Content-Type, X-Hokse-Client, X-Hokse-Auth-Mode, X-Hokse-Request-ID, X-File-Name');
    assert.equal(preflight.headers.get('access-control-max-age'),'600');
    assert.equal(preflight.headers.get('access-control-allow-credentials'),null);

    const Origin='tauri://localhost';
    const login=await fetch(url+'/auth/login',{method:'POST',headers:{...client,Origin},body});
    assert.equal(login.status,200);
    assert.equal(login.headers.get('access-control-allow-origin'),Origin);
    assert.equal(login.headers.get('set-cookie'),null);
    const {sessionToken}=await login.json();
    assert.ok(sessionToken);
    for(const path of ['/bootstrap','/admin/guide?download=1']){
      const response=await fetch(url+path,{headers:{Origin,Authorization:'Bearer '+sessionToken}});
      assert.equal(response.status,200);
      assert.equal(response.headers.get('access-control-allow-origin'),Origin);
      assert.equal(response.headers.get('access-control-allow-credentials'),null);
      await response.text();
    }
    const missingMarker=await fetch(url+'/auth/login',{method:'POST',headers:{Origin},body});
    assert.equal(missingMarker.status,403);
    assert.equal(missingMarker.headers.get('access-control-allow-origin'),Origin);
    assert.equal((await missingMarker.json()).error.code,'ORIGIN');
    for(const method of ['OPTIONS','POST']){
      const denied=await fetch(url+'/auth/login',{method,headers:{...client,Origin:'https://evil.example'},body:method==='POST'?body:undefined});
      assert.equal(denied.status,403);
      assert.equal((await denied.json()).error.code,'ORIGIN');
      assert.equal(denied.headers.get('access-control-allow-origin'),null);
    }
  }finally{await pilot.close()}
});

test('guarded calendar moves and Undo preserve duration, validate constraints and reject stale or unowned edits',async()=>{
 const owner=await student(),other=await student();
 assert.equal((await call('/profile',owner.cookie,'PATCH',{dailyMinutes:Array(7).fill(120),availability:Array(7).fill('16:00')})).status,200);
 const a=(await call('/tasks',owner.cookie,'POST',{title:'Move me',date:'2028-02-14',start:'18:00',minutes:30,subjectId:'maths'})).data;
 assert.ok(a.id);assert.equal((await call('/tasks',owner.cookie,'POST',{title:'Keep me',date:'2028-02-15',start:'18:30',minutes:30,subjectId:'eng'})).status,201);
 const origin=(t:any)=>({date:t.date,start:t.start,minutes:t.minutes}),move=(from:any,date:string,start:string)=>call('/tasks/'+a.id,owner.cookie,'PATCH',{date,start,moveFrom:origin(from)});
 assert.equal((await move(a,'2028-02-15','18:00')).status,403);
 assert.equal((await call(`/admin/billing/users/${owner.id}`,admin,'PATCH',{plan:'Plus'})).status,200);
 assert.equal((await call(`/admin/billing/users/${other.id}`,admin,'PATCH',{plan:'Plus'})).status,200);
 const moved=await move(a,'2028-02-15','18:00');assert.equal(moved.status,200);assert.equal(moved.data.minutes,30);assert.equal(moved.data.id,a.id);assert.equal(moved.data.moveFrom,undefined);
 assert.equal((await move(a,'2028-02-15','19:00')).status,409);
 const undo=await move(moved.data,a.date,a.start);assert.equal(undo.status,200);assert.equal(undo.data.date,a.date);
 assert.equal((await move(a,'2028-02-15','18:30')).status,409);assert.equal((await move(a,a.date,'23:45')).status,409);
 assert.equal((await call('/tasks/'+a.id,other.cookie,'PATCH',{date:a.date,start:'19:00',moveFrom:origin(a)})).status,404);
 assert.equal((await call('/tasks/'+a.id,owner.cookie,'PATCH',{date:a.date,start:'19:00',moveFrom:origin(a),minutes:45})).status,400);
 assert.equal((await call('/tasks/'+a.id,owner.cookie,'PATCH',{locked:true})).status,200);assert.equal((await move(a,a.date,'19:00')).status,409);
 assert.equal((await call('/tasks/'+a.id,owner.cookie,'PATCH',{locked:false,status:'done'})).status,200);assert.equal((await move(a,a.date,'19:00')).status,409);
 const saved=(await call('/bootstrap',owner.cookie)).data.tasks.find((t:any)=>t.id===a.id);assert.equal(saved.start,a.start);assert.equal(saved.minutes,30);
});

test('setup closes after first account and requires same-site marker',async()=>{
  assert.equal((await call('/auth/setup','','POST',{username:'another',name:'x',password})).status,403);
  assert.equal((await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'developer',password})})).status,403);
  assert.equal((await call('/bootstrap')).status,401);
});

test('two-character UV invite can sign in case-insensitively without gaining admin access',async()=>{
  const created=await call('/admin/users',admin,'POST',{username:'UV',name:'UV',password,role:'student'});assert.equal(created.status,201);
  const login=await call('/auth/login','','POST',{username:'UV',password});assert.equal(login.status,200);assert.equal(login.data.username,'uv');
  assert.equal((await call('/bootstrap',login.cookie)).data.profile.name,'UV');assert.equal((await call('/admin/users',login.cookie)).status,403);
  assert.equal((await call('/admin/users',admin,'POST',{username:'x',name:'Too short',password,role:'student'})).status,400);
});

test('existing short trial credentials can sign in while setup and new invites still require ten characters',async()=>{
  for(const short of ['a1b','c2de','f3ghi']){
    const role=short.length===5?'developer':'student',username=`short_trial_${short.length}`;
    const user=await app.store.createUser(username,short,'Short trial fixture',role);
    const login=await call('/auth/login','','POST',{username,password:short});assert.equal(login.status,200);assert.equal(login.data.id,user.id);
    assert.equal((await call('/admin/users',login.cookie)).status,role==='developer'?200:403);
    assert.equal((await call('/auth/login','','POST',{username,password:'wrong'})).status,401);
    assert.equal((await call('/auth/logout',login.cookie,'POST',{})).status,200);
    assert.equal((await call('/admin/users',admin,'POST',{username:`invite_${short.length}`,name:'No short invite',password:short,role})).status,400);
    assert.equal((await call('/auth/setup','','POST',{username:'no_short_setup',name:'No short setup',password:short})).status,400);
  }
  assert.equal((await call('/auth/login','','POST',{username:'developer',password:'ab'})).status,400);
});
test('draft bank refuses formal quizzes and needs two actual review identities per question',async()=>{
  const {cookie}=await student();assert.equal((await call('/quizzes',cookie,'POST',{subjectId:'maths',count:5})).status,422);
  for(const p of (await app.store.latestPacks(false))){
    assert.equal((await call(`/admin/content/${p.id}/${p.version}/publish`,admin,'POST',{})).status,422);
    const path = '/admin/content/' + p.id + '/' + p.version;
    for (const id of [...p.questions.map(q => q.id), ...p.lessons.map((_, i) => 'lesson-' + i)]) {
      await Promise.all([admin, reviewer].map(async who => {
        const review = await call(path + '/review', who, 'POST', { questionId: id, method: '自動化測試用復核身分，不代表實際人工審校', confirmed: true });
        assert.equal(review.status, 200);
        assert.ok(review.data.reviews.some((r: { questionId: string }) => r.questionId === id));
      }));
    }
    const published = await call(path + '/publish', admin, 'POST', {});
    assert.equal(published.status, 200);
    assert.equal(published.data.status, 'published');
    assert.deepEqual((await app.store.latestPacks()).find(row => row.id === p.id), published.data);
    const csv = await fetch(base + '/api/v1' + path + '/csv', { headers: { Cookie: admin, 'X-Hokse-Client': '1' } });
    assert.equal(csv.status, 200);
    assert.equal(csv.headers.get('content-disposition'), 'attachment; filename="' + p.id + '-v' + p.version + '.csv"');
    assert.equal(await csv.text(), packCSV(published.data).replace(/^\uFEFF/, ''));
  }
  assert.equal((await app.store.latestPacks()).length,2);
});
test('grading list and attachment filter on pending_grade_count and drain after manual review', async () => {
  const { cookie, id } = await student();
  const db = app.store.db;
  for (let i = 0; i < 2; i++) {
    const other = await app.store.createUserWithHash('empty-' + crypto.randomUUID(), 'unused', 'No pending grades', 'student');
    assert.equal((await db.prepare('SELECT pending_grade_count FROM students WHERE user_id=?').get(other.id))?.pending_grade_count, 0);
  }
  const q = await quiz(cookie), answers = await answersFor(q);
  const bytes = Buffer.from([0x89,0x50,0x4e,0x47,1,2,3]);
  const upload = await fetch(base + '/api/v1/attachments/upload', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'image/png', 'X-Hokse-Client': '1', 'X-File-Name': 'mark.png' }, body: bytes,
  });
  assert.equal(upload.status, 201);
  const file = await upload.json();
  for (const answer of Object.values(answers)) Object.assign(answer, { attachmentId: file.id });
  const submitted = await call(`/quizzes/${q.quiz.id}/submit`, cookie, 'POST', { answers });
  assert.equal(submitted.status, 200);
  const count = async () => (await db.prepare('SELECT pending_grade_count FROM students WHERE user_id=?').get(id))?.pending_grade_count;
  const pending = await count();
  assert.ok(pending > 0);
  const original = db.prepare;
  const reads: string[] = [];
  db.prepare = function(sql) {
    if (/SELECT .*body.* FROM students\b/i.test(sql)) reads.push(sql);
    return original.call(this, sql);
  };
  const attachment = () => fetch(base + '/api/v1/admin/grading/attachments/' + file.id, { headers: { Cookie: reviewer } });
  try {
    const list = await call('/admin/grading', reviewer);
    assert.equal(list.status, 200);
    assert.equal(list.data.length, pending);
    const response = await attachment();
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    assert.equal(reads.length, 2);
    assert.match(reads[0], /WHERE s\.pending_grade_count\s*>\s*0/i);
    assert.match(reads[1], /WHERE pending_grade_count\s*>\s*0/i);
    for (const item of list.data) {
      assert.equal(item.userId, id);
      const grade = { userId: id, quizId: item.quizId, questionId: item.question.id, awarded: item.question.marks,
        criticalPassed: true, feedback: '測試用人工批改回執，並非實際審校' };
      assert.equal((await call('/admin/grading', reviewer, 'POST', grade)).status, 200);
    }
    assert.equal(await count(), 0);
    assert.deepEqual((await call('/admin/grading', reviewer)).data, []);
    assert.equal((await attachment()).status, 404);
  } finally { db.prepare = original; }
});

test('formal quiz protects newer answers from out-of-order saves', async () => {
  const { cookie } = await student(), session = await quiz(cookie);
  const path = '/quizzes/' + session.quiz.id, id = session.questions[0].id;
  const save = (value: string, saveVersion?: number) => call(path + '/answers', cookie, 'PUT', { answers: { [id]: { value } }, saveVersion });
  assert.deepEqual((await save('first')).data, { ok: true, answerVersion: 0 });
  assert.deepEqual((await save('new', 2)).data, { ok: true, answerVersion: 2 });
  const stale = await save('old', 1);
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error.code, 'STALE_DRAFT');
  const current = (await call(path, cookie)).data.quiz;
  assert.equal(current.answerVersion, 2);
  assert.equal(current.answers[id].value, 'new');
});
test('question projections do not expose keys or hints; hints cannot be unmarked by client',async()=>{
  const {cookie}=await student(),q=await quiz(cookie);
  for(const item of q.questions)for(const key of ['answer','explanation','hint','scoring','errorCandidates'])assert.equal(key in item,false);
  assert.equal((await call(`/quizzes/${q.quiz.id}/hint`,cookie,'POST',{questionId:q.questions[0].id})).status,200);
  const submitted=await call(`/quizzes/${q.quiz.id}/submit`,cookie,'POST',{answers:(await answersFor(q))});assert.equal(submitted.status,200);
  const state=(await call('/bootstrap',cookie)).data;
  assert.equal(state.evidence.find((e:any)=>e.questionId===q.questions[0].id).independent,false);
  assert.equal('snapshot' in state.quizzes[0],false);assert.equal('independence' in state.quizzes[0],false);
  assert.ok(state.evidence.some((e:any)=>e.independent));
});
test('unanswered remains unknown and duplicate submit does not duplicate evidence or results',async()=>{
  const {cookie}=await student(),q=await quiz(cookie),answers=(await answersFor(q));delete answers[q.questions[0].id];
  const first=await call(`/quizzes/${q.quiz.id}/submit`,cookie,'POST',{answers});assert.equal(first.data.results[0].state,'unanswered');
  const n=(await call('/bootstrap',cookie)).data.evidence.length;
  assert.equal((await call(`/quizzes/${q.quiz.id}/submit`,cookie,'POST',{answers})).status,200);
  assert.equal((await call('/bootstrap',cookie)).data.evidence.length,n);
});
test('same-question feedback exposure cannot be turned into a new independent attempt',async()=>{
  const {cookie}=await student();const ids:string[]=[];
  for(let n=0;n<7;n++){const q=await quiz(cookie,{kind:'practice',count:1,skillId:'quadratic-factor'});ids.push(q.questions[0].id);assert.equal((await call(`/quizzes/${q.quiz.id}/submit`,cookie,'POST',{answers:(await answersFor(q))})).status,200)}
  assert.equal(new Set(ids).size,6);const state=(await call('/bootstrap',cookie)).data;assert.equal(state.evidence.at(-1).independent,false);
});
test('critical steps await manual grading, keep original independence and cannot be graded twice',async()=>{
  const {cookie,id}=await student(),q=await quiz(cookie);
  const submitted=await call(`/quizzes/${q.quiz.id}/submit`,cookie,'POST',{answers:(await answersFor(q))});
  const pending=submitted.data.results.find((m:any)=>m.state==='pending');assert.ok(pending);
  let state=(await call('/bootstrap',cookie)).data;assert.equal(state.evidence.some((e:any)=>e.questionId===pending.questionId),false);
  const grade={userId:id,quizId:q.quiz.id,questionId:pending.questionId,awarded:pending.max,criticalPassed:true,feedback:'測試用人工批改回執；不是實際學生或真實人工審校'};
  assert.equal((await call('/admin/grading',cookie,'POST',grade)).status,403);
  assert.equal((await call('/admin/grading',reviewer,'POST',grade)).status,200);
  state=(await call('/bootstrap',cookie)).data;assert.equal(state.evidence.find((e:any)=>e.questionId===pending.questionId).independent,true);
  assert.equal((await call('/admin/grading',reviewer,'POST',grade)).status,409);
});
test('second failure pauses the skill; new chat does not reset cycle; student can correct cause',async()=>{
  const {cookie}=await student();let last:any;
  for(let n=0;n<2;n++){last=await quiz(cookie,{kind:'practice',count:1,skillId:'quadratic-factor'});await call(`/quizzes/${last.quiz.id}/submit`,cookie,'POST',{answers:(await answersFor(last,false))})}
  let state=(await call('/bootstrap',cookie)).data;assert.equal(state.pilot.cycles.find((c:any)=>c.skillId==='quadratic-factor').paused,true);
  await call('/chats',cookie,'POST',{topicId:'maths-quadratic'});
  assert.equal((await call('/quizzes',cookie,'POST',{kind:'practice',skillId:'quadratic-factor',count:1})).status,422);
  assert.equal((await call(`/wrong/${last.questions[0].id}`,cookie,'PATCH',{reason:'輸入失誤'})).status,200);
  state=(await call('/bootstrap',cookie)).data;assert.equal(state.pilot.errors.at(-1).selected,'輸入失誤');assert.ok(state.pilot.errors.at(-1).observed.includes('不足'));
  assert.equal((await call(`/wrong/${last.questions[0].id}`,cookie,'PATCH',{resolved:true})).status,409);
  assert.equal((await call('/remediation',cookie,'POST',{skillId:'quadratic-factor',action:'worked-example'})).status,200);
});
test('ownership, role checks and attachment bytes survive a reload',async()=>{
  const a=await student(),b=await student(),q=await quiz(a.cookie);
  assert.equal((await call(`/quizzes/${q.quiz.id}`,b.cookie)).status,404);
  assert.equal((await call(`/quizzes/${q.quiz.id}/submit`,b.cookie,'POST',{answers:(await answersFor(q))})).status,404);
  assert.equal((await call('/admin/model',a.cookie)).status,403);assert.equal((await call('/admin/content',a.cookie)).status,403);
  const bytes=Buffer.from([0x89,0x50,0x4e,0x47,1,2,3]);const upload=await fetch(base+'/api/v1/attachments/upload',{method:'POST',headers:{Cookie:a.cookie,'Content-Type':'image/png','X-Hokse-Client':'1','X-File-Name':'fixture.png'},body:bytes});assert.equal(upload.status,201);const file=await upload.json() as any;
  const own=await fetch(base+`/api/v1/attachments/${file.id}`,{headers:{Cookie:a.cookie}});assert.deepEqual(Buffer.from(await own.arrayBuffer()),bytes);
  assert.equal((await fetch(base+`/api/v1/attachments/${file.id}`,{headers:{Cookie:b.cookie}})).status,404);
  assert.equal((await call(`/wrong/${q.questions[0].id}`,a.cookie)).status,404);
});
test('previews are exact, stale-aware, capacity constrained and idempotently applied',async()=>{
  const s=await student(),{cookie}=s;await call('/profile',cookie,'PATCH',{dailyMinutes:[30,30,30,30,30,30,30]});
  assert.equal((await call('/plans/preview',cookie,'POST',{})).status,403);
  assert.equal((await call(`/admin/billing/users/${s.id}`,admin,'PATCH',{plan:'Plus'})).status,200);
  let preview=(await call('/plans/preview',cookie,'POST',{})).data;
  assert.equal((await call('/profile',cookie,'PATCH',{name:'新名字'})).status,200);
  assert.equal((await call('/plans/apply',cookie,'POST',{previewId:preview.previewId})).status,409);
  preview=(await call('/plans/preview',cookie,'POST',{})).data;
  const apply=await call('/plans/apply',cookie,'POST',{previewId:preview.previewId});assert.equal(apply.status,200);assert.deepEqual(apply.data.tasks,preview.tasks);
  assert.equal((await call('/plans/apply',cookie,'POST',{previewId:preview.previewId})).status,200);
  const state=(await call('/bootstrap',cookie)).data;assert.equal(state.tasks.length,preview.tasks.length);
  for(const task of state.tasks){assert.equal(hasConflict(task,state.tasks.filter((t:any)=>t.id!==task.id)),false);assert.ok(state.tasks.filter((t:any)=>t.date===task.date).reduce((n:number,t:any)=>n+t.minutes,0)<=dailyCapacity(state.profile,task.date))}
  await call('/profile',cookie,'PATCH',{dailyMinutes:[0,0,0,0,0,0,0]});preview=(await call('/plans/preview',cookie,'POST',{})).data;assert.equal(preview.tasks.length,0);assert.ok(preview.unscheduled.length>0);
});
test('content versions are immutable; CSV retains quoting and is validated before import',async()=>{
  const p=initialPacks()[0],text=packCSV(p),{questions,reviews,status,professionalVerified,...metadata}=p;
  const roundtrip=packFromCSV(text,{...metadata,version:2});assert.equal(validatePack(roundtrip).length,0);assert.equal(roundtrip.questions[0].prompt,p.questions[0].prompt);
  assert.equal((await call('/admin/content/import',admin,'POST',{pack:roundtrip,preview:true})).data.valid,true);
  assert.equal((await app.store.packs()).some(p=>p.version===2),false);
  const original = app.store.contentTransaction;
  app.store.contentTransaction = fn => original.call(app.store, async () => {
    await fn();
    throw Object.assign(new Error('Simulated transaction failure'), { status: 409 });
  }) as Promise<never>;
  try {
    assert.equal((await call('/admin/content/import', admin, 'POST', { pack: roundtrip, preview: false })).status, 409);
  } finally {
    app.store.contentTransaction = original;
  }
  assert.equal((await app.store.packs()).some(row => row.version === 2), false);
  const imported = await call('/admin/content/import', admin, 'POST', { pack: roundtrip, preview: false });
  assert.equal(imported.status, 201);
  assert.deepEqual(imported.data, { valid: true, id: p.id, version: 2 });
  assert.equal((await app.store.packs()).find(row => row.id === p.id && row.version === 2)?.status, 'draft');
  assert.equal((await call('/admin/content/import',admin,'POST',{pack:roundtrip,preview:false})).status,409);
  const bad=structuredClone(roundtrip);bad.version=3;bad.skills[0].prerequisites=[bad.skills[0].id];assert.equal((await call('/admin/content/import',admin,'POST',{pack:bad,preview:true})).data.valid,false);
});
test('small rescheduling stays in the same day and preserves locks, order and total minutes',()=>{
  const data=newState('排程測試');data.profile.date='2026-10-27';data.tasks=[{id:'a',date:data.profile.date,start:'17:00',minutes:10,title:'單項活動',subjectId:'maths',kind:'study',status:'pending',locked:false,reason:'test'},{id:'b',date:data.profile.date,start:'19:00',minutes:10,title:'鎖定活動',subjectId:'chem',kind:'study',status:'pending',locked:true,reason:'test'}];
  assert.equal(reconcileToday(data,new Date('2026-10-27T10:05:00Z')),1);assert.equal(data.tasks[0].start,'18:05');assert.equal(data.tasks[1].start,'19:00');assert.equal(data.tasks.reduce((n,t)=>n+t.minutes,0),20);assert.equal(data.reorders?.length,1);
});
test('SQLite state and encrypted model key persist across close/reopen and backup restore',async ()=>{
  const root=resolve('.data');mkdirSync(root,{recursive:true});const dir=mkdtempSync(join(root,'check-'));try{const path=join(dir,'pilot.sqlite');let s=new Store(path);await s.ready;const u=(await s.createUser('persist',password,'持久化','student')),state=(await s.state(u.id));state.notes.push({id:'n',title:'重啟保留',body:'內容',date:state.profile.date});(await s.save(u.id,state));(await s.putModel({id:'default',name:'fixture',baseUrl:'http://127.0.0.1',secret:'test-only-key',model:'fixture',protocol:'openai-chat',enabled:true}));const raw=(await s.db.prepare("SELECT body FROM settings WHERE id='model'").get()) as any;assert.ok(!raw.body.includes('test-only-key'));(await s.db.prepare('VACUUM INTO ?').run(join(dir,'backup.sqlite')));(await s.close());s=new Store(path);await s.ready;assert.equal((await s.state(u.id)).notes[0].title,'重啟保留');assert.equal((await s.model())?.secret,'test-only-key');(await s.close());const restored=new Store(join(dir,'backup.sqlite'));await restored.ready;assert.equal((await restored.state(u.id)).notes.length,1);assert.equal((await restored.model())?.secret,'test-only-key');(await restored.close())}finally{const checked=resolve(dir);assert.ok(checked.startsWith(root+sep));rmSync(checked,{recursive:true,force:true})}
});
test('configured provider is actually fetched, keys stay server-side, chat requests are idempotent',async()=>{
  let calls=0;const provider=createServer(async(req,res)=>{res.setHeader('Content-Type','application/json');if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'pggo-抗截断-fixture-model'}]}));return}calls++;let text='';for await(const chunk of req)text+=chunk;const body=JSON.parse(text);assert.equal(body.model,'pggo-抗截断-fixture-model');res.end(JSON.stringify({choices:[{message:{content:'```review\n{"scope":"none"}\n```\n這是測試提供方的文字回覆。'}}]}))});
  await new Promise<void>(resolve=>provider.listen(0,'127.0.0.1',resolve));try{const port=(provider.address() as any).port;
    assert.equal((await call('/admin/model',admin,'PUT',{name:'本機測試服務',baseUrl:`http://127.0.0.1:${port}/v1`,apiKey:'test-only-key',model:'pggo-抗截断-fixture-model',protocol:'openai-chat',enabled:true})).status,200);
    const models=await call('/admin/model/models',admin,'POST',{});assert.deepEqual(models.data.models,['pggo-抗截断-fixture-model']);
    assert.equal((await call('/admin/model/test',admin,'POST',{})).data.ok,true);assert.ok(!JSON.stringify((await call('/admin/model',admin)).data).includes('test-only-key'));
    const billing=new Billing(app.store),p=await billing.policy();p.models['pggo-抗截断-fixture-model']={credits:2,enabled:true};p.plans.Free.models=['pggo-抗截断-fixture-model'];p.plans.Free.defaultModel='pggo-抗截断-fixture-model';delete p.plans.Free.defaultModels;await billing.updatePolicy('fixture',p);
    const {cookie}=await student(),chat=(await call('/chats',cookie,'POST',{topicId:'maths-quadratic'})).data,requestId=crypto.randomUUID();
    const first=await fetch(base+`/api/v1/chats/${chat.id}/messages`,{method:'POST',headers:{Cookie:cookie,'X-Hokse-Client':'1','Content-Type':'application/json'},body:JSON.stringify({content:'請解釋判別式',requestId})});assert.equal(first.status,200);assert.match(await first.text(),/event: done/);
    const before=calls;const repeat=await fetch(base+`/api/v1/chats/${chat.id}/messages`,{method:'POST',headers:{Cookie:cookie,'X-Hokse-Client':'1','Content-Type':'application/json'},body:JSON.stringify({content:'請解釋判別式',requestId})});assert.match(await repeat.text(),/event: done/);assert.equal(calls,before);
    const state=(await call('/bootstrap',cookie)).data;assert.equal(state.chats[0].messages.length,2);
  }finally{await new Promise<void>(resolve=>provider.close(()=>resolve()))}
});
test('provider failure is explicit, Responses adapter works, and stopping preserves one interrupted request',async()=>{
  const provider=createServer(async(req,res)=>{res.setHeader('Content-Type','application/json');let text='';for await(const c of req)text+=c;const body=text?JSON.parse(text):{};
    if(body.model==='pggo-抗截断-unavailable'){res.writeHead(429);res.end('{}');return}
    if(body.model==='pggo-抗截断-slow'){setTimeout(()=>{if(!res.destroyed)res.end(JSON.stringify({choices:[{message:{content:'延遲測試'}}]}))},1000);return}
    res.end(JSON.stringify({output:[{content:[{type:'output_text',text:'Responses 測試成功'}]}]}));
  });await new Promise<void>(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try{const baseUrl=`http://127.0.0.1:${(provider.address() as any).port}/v1`;
    await call('/admin/model',admin,'PUT',{baseUrl,model:'pggo-抗截断-unavailable',protocol:'openai-chat',enabled:true});const failure=await call('/admin/model/test',admin,'POST',{});assert.equal(failure.status,502);assert.match(failure.data.error.message,/限額/);
    await call('/admin/model',admin,'PUT',{baseUrl,model:'pggo-抗截断-responses-fixture',protocol:'openai-responses',enabled:true});assert.equal((await call('/admin/model/test',admin,'POST',{})).data.ok,true);
    await call('/admin/model',admin,'PUT',{baseUrl,model:'pggo-抗截断-slow',protocol:'openai-chat',enabled:true});const billing=new Billing(app.store),p=await billing.policy();p.models['pggo-抗截断-slow']={credits:2,enabled:true};p.plans.Free.models=['pggo-抗截断-slow'];p.plans.Free.defaultModel='pggo-抗截断-slow';delete p.plans.Free.defaultModels;await billing.updatePolicy('fixture',p);const {cookie}=await student(),chat=(await call('/chats',cookie,'POST',{topicId:'maths-quadratic'})).data;
    const requestId=crypto.randomUUID(),controller=new AbortController(),running=fetch(base+`/api/v1/chats/${chat.id}/messages`,{method:'POST',headers:{Cookie:cookie,'X-Hokse-Client':'1','Content-Type':'application/json'},body:JSON.stringify({content:'停止測試',requestId}),signal:controller.signal}).catch(()=>null);
    for(let n=0;n<20;n++){if((await call('/bootstrap',cookie)).data.chats[0].messages.length===2)break;await new Promise(r=>setTimeout(r,10))}
    assert.equal((await call(`/chats/${chat.id}/stop`,cookie,'POST',{})).status,200);controller.abort();await running;
    const state=(await call('/bootstrap',cookie)).data;assert.equal(state.chats[0].messages.length,2);assert.equal(state.chats[0].messages[1].status,'interrupted');
  }finally{await new Promise<void>(resolve=>provider.close(()=>resolve()))}
});

test('Google Apps Script email OTP supports passcode/open registration, Gmail canonicalisation, 5-attempt lockout, email login, password reset and account email binding',async()=>{
  const sent:{to:string;subject:string;text:string}[]=[];
  const gas=createServer(async(req,res)=>{
    if(req.url==='/redirect-echo'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,remainingDailyQuota:96}));return}
    let raw='';for await(const c of req)raw+=c;const body=JSON.parse(raw||'{}');
    if(body.secret!=='test-only-gas-secret'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:false,error:'SHARED_SECRET_MISMATCH'}));return}
    sent.push({to:body.to,subject:body.subject,text:body.text});
    res.writeHead(302,{Location:'/redirect-echo'});res.end();
  });
  await new Promise<void>(resolve=>gas.listen(0,'127.0.0.1',resolve));
  const codeFromLastMail=()=>{const m=sent.at(-1)?.text.match(/(\d{6})/);assert.ok(m);return m[1]};
  try{
    const webhookUrl=`http://127.0.0.1:${(gas.address() as any).port}/exec`;
    assert.equal((await call('/auth/register/code','','POST',{email:'student1@gmail.com'})).status,403);
    assert.equal((await call('/admin/auth-mail',reviewer)).status,403);
    const saved=await call('/admin/auth-mail',admin,'PUT',{senderName:'學序測試',webhookUrl,secret:'test-only-gas-secret',enabled:true,mode:'passcode',passcode:'DSE2028-CLASS'});
    assert.equal(saved.status,200);assert.equal(saved.data.hasSecret,true);assert.equal(saved.data.hasPasscode,true);
    assert.ok(!JSON.stringify(saved.data).includes('test-only-gas-secret'));assert.ok(!JSON.stringify(saved.data).includes('DSE2028-CLASS'));
    const draftTest=await call('/admin/auth-mail/test',admin,'POST',{config:{senderName:'學序測試',webhookUrl,secret:'',enabled:true,mode:'passcode'},to:'admin-check@gmail.com'});
    assert.equal(draftTest.status,200);assert.equal(draftTest.data.tested.remainingDailyQuota,96);

    const beforeCount=sent.length;
    assert.equal((await call('/auth/register/code','','POST',{email:'student1@gmail.com',passcode:'WRONG'})).status,403);
    assert.equal(sent.length,beforeCount);
    assert.equal((await call('/auth/register/code','','POST',{email:'temp@10minutemail.com',passcode:'DSE2028-CLASS'})).status,400);
    assert.equal(sent.length,beforeCount);

    assert.equal((await call('/auth/register/code','','POST',{email:'Student.One+dse@gmail.com',passcode:'DSE2028-CLASS'})).status,200);
    assert.equal((await call('/auth/register/code','','POST',{email:'studentone@gmail.com',passcode:'DSE2028-CLASS'})).status,429);
    const otp1=codeFromLastMail();
    const taken=await call('/auth/register','','POST',{email:'Student.One+dse@gmail.com',passcode:'DSE2028-CLASS',code:otp1,username:'developer',name:'陳同學',password:'student-pass-123'});
    assert.equal(taken.status,409);
    assert.equal(taken.data.error.code,'USERNAME_TAKEN');
    const reg=await call('/auth/register','','POST',{email:'Student.One+dse@gmail.com',passcode:'DSE2028-CLASS',code:otp1,username:'stu_one',name:'陳同學',password:'student-pass-123'});
    assert.equal(reg.status,201);assert.equal(reg.data.role,'student');assert.ok(reg.cookie);
    assert.match(reg.headers.get('set-cookie')??'',/HttpOnly; SameSite=Strict/);
    assert.ok(!('sessionToken' in reg.data));

    const native={email:'native.student@outlook.com',passcode:'DSE2028-CLASS'};
    assert.equal((await call('/auth/register/code','','POST',native)).status,200);
    const registered=await call('/auth/register','','POST',{...native,code:codeFromLastMail(),username:'native_student',name:'李同學',password},{'X-Hokse-Auth-Mode':'bearer'});
    assert.equal(registered.status,201);
    assert.equal(registered.data.email,native.email);
    assert.ok(registered.data.sessionToken);
    assert.equal(registered.headers.get('set-cookie'),null);
    assert.equal((await call('/bootstrap','','GET',undefined,{Authorization:'Bearer '+registered.data.sessionToken})).status,200);

    assert.equal((await call('/auth/register/code','','POST',{email:'studentone+another@googlemail.com',passcode:'DSE2028-CLASS'})).status,409);

    const emailLogin=await call('/auth/login','','POST',{username:'studentone@gmail.com',password:'student-pass-123'});
    assert.equal(emailLogin.status,200);assert.equal(emailLogin.data.username,'stu_one');

    assert.equal((await call('/auth/reset/code','','POST',{email:'studentone@gmail.com'})).status,200);
    for(let i=0;i<4;i++)assert.equal((await call('/auth/reset','','POST',{email:'studentone@gmail.com',code:'000000',password:'new-student-pass-456'})).status,400);
    const locked=await call('/auth/reset','','POST',{email:'studentone@gmail.com',code:'000000',password:'new-student-pass-456'});
    assert.equal(locked.status,429);
    assert.equal(locked.data.error.code,'OTP_MAX_ATTEMPTS');
    const expired=await call('/auth/reset','','POST',{email:'studentone@gmail.com',code:codeFromLastMail(),password:'new-student-pass-456'});
    assert.equal(expired.data.error.code,'OTP_EXPIRED');

    const manual=await student();
    assert.equal((await call('/auth/email/code',manual.cookie,'POST',{email:'manual.student@outlook.com'})).status,200);
    const bindOtp=codeFromLastMail();
    const bindings=await Promise.all([1,2].map(()=>call('/auth/email/bind',manual.cookie,'POST',{email:'manual.student@outlook.com',code:bindOtp})));
    assert.deepEqual(bindings.map(r=>r.status).sort(),[200,400]);
    assert.equal(bindings.find(r=>r.status===400)?.data.error.code,'OTP_EXPIRED');
    assert.equal((await call('/auth/email',manual.cookie)).data.email,'manual.student@outlook.com');

    assert.equal((await call('/auth/reset/code','','POST',{email:'manual.student@outlook.com'})).status,200);
    const resetOtp=codeFromLastMail();
    assert.equal((await call('/auth/reset','','POST',{email:'manual.student@outlook.com',code:resetOtp,password:'reset-pass-7890'})).status,200);
    assert.equal((await call('/bootstrap',manual.cookie)).status,401);
    assert.equal((await call('/auth/login','','POST',{username:'manual.student@outlook.com',password:'reset-pass-7890'})).status,200);
  }finally{await new Promise<void>(resolve=>gas.close(()=>resolve()))}
});

test('async scrypt preserves legacy hashes and rejects malformed encodings',async()=>{
  const pending=Array.from({length:4},()=>passwordHash(password));
  assert.ok(pending.every(value=>value instanceof Promise));
  const hashes=await Promise.all(pending);
  assert.equal(new Set(hashes).size,4);
  for(const hash of hashes)assert.match(hash,/^[a-f0-9]{32}:[a-f0-9]{128}$/);
  const salt='0123456789abcdef'.repeat(2);
  const hex=scryptSync(password,salt,64).toString('hex');
  assert.deepEqual(await Promise.all([...hashes,salt+':'+hex].map(hash=>passwordMatches(password,hash))),Array(5).fill(true));
  assert.equal(await passwordMatches('other',hashes[0]),false);
  for(const malformed of ['',salt,':'+hex,salt+':',salt+':'+hex.slice(1),salt+':'+hex+'a',salt+':'+hex+'zz',salt+':'+hex+':',salt+':z'+hex.slice(1)]){
    assert.equal(await passwordMatches(password,malformed),false);
  }
});

test('attempt limits refresh only on accepted attempts, reset and evict expired keys first',()=>{
  const rates=new BoundedAttemptLimiter(2);
  assert.ok(rates.check('a',2,100,0));
  rates.record('a',100,0);
  assert.ok(rates.consume('a',2,100,90));
  assert.equal(rates.consume('a',2,100,189),false);
  assert.ok(rates.consume('a',2,100,190));
  rates.reset('a');
  assert.equal(rates.size,0);
  rates.record('live',100,200);
  rates.record('short',5,201);
  rates.record('new',100,206);
  assert.equal(rates.check('live',1,100,206),false);
  assert.ok(rates.check('short',1,5,206));
  rates.record('next',100,207);
  assert.ok(rates.check('live',1,100,207));
  for(let i=0;i<100;i++){
    assert.ok(rates.consume(String(i),1,100,208));
    assert.equal(rates.size,2);
  }
});

test('liveness stays fast and readiness queries the active database without leaking errors',async()=>{
  const live=await fetch(base+'/health');
  assert.equal(live.status,200);
  assert.deepEqual(await live.json(),{ok:true});
  const ready=await fetch(base+'/health/ready');
  assert.equal(ready.status,200);
  assert.deepEqual(await ready.json(),{ok:true,database:app.store.db.kind});
  const isolated=createPilot({database:':memory:'});
  const url='http://127.0.0.1:'+await isolated.listen(0);
  try{
    await isolated.store.close();
    const failed=await fetch(url+'/health/ready');
    assert.equal(failed.status,503);
    assert.deepEqual(await failed.json(),{ok:false,error:{code:'DATABASE_UNAVAILABLE',message:'資料庫暫時未能連線'}});
    assert.deepEqual(await (await fetch(url+'/health')).json(),{ok:true});
  }finally{
    await new Promise<void>(resolve=>isolated.server.close(()=>resolve()));
  }
});

test('production requires DATABASE_URL except explicit non-Render SQLite',async()=>{
  const main=fileURLToPath(new URL('./main.ts',import.meta.url));
  for(const [allow,render,starts] of [['','','no'],['true','true','no'],['true','','yes']]){
    const env={...process.env,NODE_ENV:'production',DATABASE_URL:'',HOKSE_ALLOW_LOCAL_SQLITE:allow,RENDER:render,HOKSE_DATABASE:':memory:',HOST:'127.0.0.1',PORT:'0'};
    const child=spawn(process.execPath,[main],{env,windowsHide:true,timeout:15_000});
    let errors='',output='';
    child.stderr.on('data',chunk=>errors+=chunk);
    child.stdout.on('data',chunk=>{
      output+=chunk;
      if(output.includes('HOKSE API:'))child.kill();
    });
    const [code]=await once(child,'close');
    if(starts==='yes')assert.match(output,/HOKSE API: .*sqlite/,errors);
    else{
      assert.equal(code,1,errors);
      assert.match(errors,/DATABASE_URL/);
      assert.equal(output,'');
    }
  }
});
