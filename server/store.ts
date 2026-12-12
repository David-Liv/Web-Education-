import { PG_LOCKS, acquirePgAdvisoryLock } from './locks.ts';
import { SqliteDatabase, PostgresDatabase } from './database.ts';
import type { Database as StorageDatabase } from './database.ts';
import { randomBytes, scrypt, timingSafeEqual, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Database, Quiz } from '../src/types.ts';
import type { ContentPack, Cycle, ErrorCase, Identity, PilotEvidence, Role, VersionedPreview } from '../src/pilot-types.ts';
import { initialPacks } from './content.ts';
import { hkToday, buildWeekGoals } from '../src/domain.ts';
import type { StudioState } from './studio-state.ts';
import { checkpointUsage } from './billing.ts';

export interface PrivateQuiz extends Quiz {
  answerVersion?: number;
  snapshot: ContentPack['questions'];
  blueprints?: Pick<ContentPack, 'id' | 'version' | 'topicId' | 'skills'>[];
  contentVersions: string[];
  purpose: 'formal' | 'practice';
  manualContinue?: boolean;
  response?: unknown;
  independence?: Record<string, boolean>;
}
export interface StudentState extends Omit<Database,'quizzes'|'evidence'|'studio'> {
  practice?:import('./practice-state.ts').PracticeState;
  pendingTutorTerms?:Record<string,{term:string;definition:string;recordId:string}>;
  studio?:StudioState;
  revision:number; quizzes:PrivateQuiz[]; evidence:PilotEvidence[]; assists:{questionId:string;at:string;kind:string;quizId:string}[];
  errors:ErrorCase[]; cycles:Cycle[]; appliedPreviews:string[];
  reorders?:{taskId:string;before:string;after:string;at:string}[];
}
export interface ModelConfig { id:string; name:string; baseUrl:string; secret:string; model:string; protocol:'openai-chat'|'openai-responses'; enabled:boolean; maxRetries?:number; tested?:{at:string;model:string;ok:boolean}; models?:string[] }
const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const deriveKey = promisify(scrypt);
export async function passwordHash(password:string):Promise<string>{
  const salt=randomBytes(16).toString('hex');
  const key=await deriveKey(password,salt,64) as Buffer;
  return `${salt}:${key.toString('hex')}`;
}
export async function passwordMatches(password:string,hash:string):Promise<boolean>{
  if(typeof hash!=='string'||!/^[a-f0-9]{32}:[a-f0-9]{128}$/i.test(hash))return false;
  const [salt,value]=hash.split(':');
  const key=await deriveKey(password,salt,64) as Buffer;
  return timingSafeEqual(key,Buffer.from(value,'hex'));
}
export function newState(name:string):StudentState{return {version:2,revision:0,profile:{name,year:2028,teachingLanguage:'zh-HK',subjects:['chi','eng','maths','chem','csd'],mathModule:'none',chemistryElectives:[],grades:{},targetGrades:{},gradeSource:'尚未提供整科成績',primaryProgramme:null,backupProgrammes:[],dailyMinutes:[30,30,30,30,30,60,60],availability:['18:00','18:00','18:00','18:00','18:00','10:00','10:00'],reviewPercent:20,date:hkToday(),demo:false},events:[],evidence:[],reviews:[],reviewSessions:[],tasks:[],weeks:[],chats:[],quizzes:[],wrong:[],notes:[],bookmarks:[],resourceClicks:{},attachments:[],notificationsRead:false,assists:[],errors:[],cycles:[],appliedPreviews:[]}}
export function countPendingManualGrades(state: StudentState): number {
  return state.quizzes.reduce((total, quiz) =>
    total + (quiz.submittedAt ? (quiz.results ?? []).filter(mark => mark.state === 'pending').length : 0), 0);
}

export class Store {
  private lastSessionPrune = 0;
  db:StorageDatabase;key:Buffer;ready:Promise<void>;
  constructor(path:string,options:{databaseUrl?:string;encryptionKey?:string}={}){
    if(options.databaseUrl){
      if(!options.encryptionKey||! /^[A-Za-z0-9+/]{43}=$/.test(options.encryptionKey)||Buffer.from(options.encryptionKey,'base64').length!==32)throw new Error('雲端模式必須提供固定的 HOKSE_ENCRYPTION_KEY（32 bytes Base64），不能使用臨時本機密鑰。');
      this.key=Buffer.from(options.encryptionKey,'base64');this.db=new PostgresDatabase(options.databaseUrl);
    }else{
      if(path!==':memory:')mkdirSync(dirname(path),{recursive:true});
      this.db=new SqliteDatabase(path);
      const keyPath=path===':memory:'?null:join(dirname(path),'secret.key');
      this.key=keyPath&&existsSync(keyPath)?readFileSync(keyPath):randomBytes(32);
      if(keyPath&&!existsSync(keyPath))writeFileSync(keyPath,this.key,{mode:0o600});
    }
    this.ready=this.initialize();
  }
  private async initialize(){
    if(this.db.kind==='postgres')await this.db.exec('CREATE SCHEMA IF NOT EXISTS hokse; REVOKE ALL ON SCHEMA hokse FROM PUBLIC;');
    await this.db.exec(`CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY); INSERT INTO migrations VALUES(1) ON CONFLICT DO NOTHING;
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,password TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),expires BIGINT NOT NULL);
      CREATE TABLE IF NOT EXISTS students(user_id TEXT PRIMARY KEY REFERENCES users(id),revision INTEGER NOT NULL,body TEXT NOT NULL,pending_grade_count INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS packs(id TEXT NOT NULL,version INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,version));
      CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),name TEXT,type TEXT,data ${this.db.kind==='postgres'?'BYTEA':'BLOB'} NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(id TEXT PRIMARY KEY,body TEXT NOT NULL);`);
    await this.db.exec(`CREATE TABLE IF NOT EXISTS billing_accounts(user_id TEXT PRIMARY KEY REFERENCES users(id),body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS credit_operations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),period TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS credit_user_period ON credit_operations(user_id,period,status);
      CREATE TABLE IF NOT EXISTS billing_orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(user_id,request_key));
      CREATE INDEX IF NOT EXISTS orders_user_date ON billing_orders(user_id,created_at);
      CREATE TABLE IF NOT EXISTS billing_audit(id TEXT PRIMARY KEY,actor_id TEXT NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS ai_usage_logs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),operation_id TEXT NOT NULL,started_at TEXT NOT NULL,status TEXT NOT NULL,body TEXT NOT NULL,content TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS usage_date ON ai_usage_logs(started_at);
      CREATE INDEX IF NOT EXISTS usage_operation ON ai_usage_logs(operation_id);
      INSERT INTO migrations VALUES(2) ON CONFLICT DO NOTHING;`);
    await this.db.exec(`CREATE TABLE IF NOT EXISTS forum_profiles(user_id TEXT PRIMARY KEY REFERENCES users(id),nickname TEXT NOT NULL,muted_until BIGINT,mute_reason TEXT,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS forum_posts(id TEXT PRIMARY KEY,board_id TEXT NOT NULL,author_id TEXT REFERENCES users(id),is_official INTEGER NOT NULL DEFAULT 0,is_anonymous INTEGER NOT NULL DEFAULT 0,visibility TEXT NOT NULL,flair TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,question_ref TEXT,poll_body TEXT,image_ids TEXT NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,locked INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL,upvote_count INTEGER NOT NULL DEFAULT 0,comment_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS forum_posts_board_date ON forum_posts(board_id,status,created_at);
      CREATE TABLE IF NOT EXISTS forum_images(id TEXT PRIMARY KEY,author_id TEXT NOT NULL REFERENCES users(id),post_id TEXT,mime_type TEXT NOT NULL,size INTEGER NOT NULL,data ${this.db.kind==='postgres'?'BYTEA':'BLOB'} NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS forum_comments(id TEXT PRIMARY KEY,post_id TEXT NOT NULL REFERENCES forum_posts(id),parent_id TEXT,author_id TEXT REFERENCES users(id),is_official INTEGER NOT NULL DEFAULT 0,is_anonymous INTEGER NOT NULL DEFAULT 0,anon_index INTEGER,body TEXT NOT NULL,status TEXT NOT NULL,upvote_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS forum_comments_post_date ON forum_comments(post_id,created_at);
      CREATE TABLE IF NOT EXISTS forum_reactions(target_type TEXT NOT NULL,target_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(target_type,target_id,user_id,kind));
      CREATE TABLE IF NOT EXISTS forum_poll_votes(post_id TEXT NOT NULL REFERENCES forum_posts(id),user_id TEXT NOT NULL REFERENCES users(id),option_id TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(post_id,user_id));
      CREATE TABLE IF NOT EXISTS forum_reports(id TEXT PRIMARY KEY,target_type TEXT NOT NULL,target_id TEXT NOT NULL,reporter_id TEXT NOT NULL REFERENCES users(id),reason TEXT NOT NULL,details TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,resolved_by TEXT,UNIQUE(target_type,target_id,reporter_id));
      CREATE TABLE IF NOT EXISTS forum_notifications(id TEXT PRIMARY KEY,recipient_id TEXT NOT NULL REFERENCES users(id),post_id TEXT NOT NULL REFERENCES forum_posts(id),comment_id TEXT NOT NULL,actor_label TEXT NOT NULL,post_title TEXT NOT NULL,excerpt TEXT NOT NULL,is_read INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS forum_notifications_recipient ON forum_notifications(recipient_id,is_read,created_at);
      INSERT INTO migrations VALUES(3) ON CONFLICT DO NOTHING;`);
    await this.db.exec(`CREATE TABLE IF NOT EXISTS partner_tutors(id TEXT PRIMARY KEY,status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS teaching_playbooks(id TEXT NOT NULL,version INTEGER NOT NULL,partner_tutor_id TEXT NOT NULL REFERENCES partner_tutors(id),topic_id TEXT NOT NULL,subject_id TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,body TEXT NOT NULL,PRIMARY KEY(id,version));
      CREATE INDEX IF NOT EXISTS playbooks_topic_status ON teaching_playbooks(topic_id,status);
      CREATE INDEX IF NOT EXISTS playbooks_partner ON teaching_playbooks(partner_tutor_id,status);
      CREATE TABLE IF NOT EXISTS playbook_sandbox_runs(id TEXT PRIMARY KEY,playbook_id TEXT NOT NULL,version INTEGER NOT NULL,actor_id TEXT NOT NULL,passed INTEGER NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS playbook_sandbox_lookup ON playbook_sandbox_runs(playbook_id,version,created_at);
      CREATE TABLE IF NOT EXISTS user_consents(user_id TEXT PRIMARY KEY REFERENCES users(id),terms_version TEXT NOT NULL,accepted_at TEXT NOT NULL,share_partner_chats INTEGER NOT NULL DEFAULT 1,updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS playbook_events(id TEXT PRIMARY KEY,playbook_id TEXT NOT NULL,version TEXT NOT NULL,partner_tutor_id TEXT NOT NULL,topic_id TEXT NOT NULL,kind TEXT NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS playbook_events_lookup ON playbook_events(playbook_id,kind,created_at);
      CREATE TABLE IF NOT EXISTS tutor_export_audit(id TEXT PRIMARY KEY,partner_tutor_id TEXT NOT NULL,playbook_id TEXT,actor_id TEXT NOT NULL,chat_count INTEGER NOT NULL,created_at TEXT NOT NULL,body TEXT NOT NULL);
      INSERT INTO migrations VALUES(4) ON CONFLICT DO NOTHING;`);
    await this.db.exec(`CREATE TABLE IF NOT EXISTS partner_accounts(user_id TEXT PRIMARY KEY REFERENCES users(id),partner_tutor_id TEXT UNIQUE NOT NULL REFERENCES partner_tutors(id),created_at TEXT NOT NULL);
      INSERT INTO migrations VALUES(5) ON CONFLICT DO NOTHING;`);
    await this.db.exec(`CREATE TABLE IF NOT EXISTS forum_post_boosts(post_id TEXT PRIMARY KEY REFERENCES forum_posts(id),boosted_until TEXT NOT NULL);
      INSERT INTO migrations VALUES(6) ON CONFLICT DO NOTHING;`);
    await this.transaction(async () => {
      await acquirePgAdvisoryLock(this.db, PG_LOCKS.MIGRATIONS);
      if (this.db.kind === 'postgres') {
        await this.db.exec('ALTER TABLE students ADD COLUMN IF NOT EXISTS pending_grade_count INTEGER NOT NULL DEFAULT 0');
      } else {
        const fields = await this.db.prepare('PRAGMA table_info(students)').all();
        if (!fields.some(field => field.name === 'pending_grade_count')) {
          await this.db.exec('ALTER TABLE students ADD COLUMN pending_grade_count INTEGER NOT NULL DEFAULT 0');
        }
      }
      await this.db.exec(`
        CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
        CREATE INDEX IF NOT EXISTS files_user ON files(user_id);
        CREATE INDEX IF NOT EXISTS previews_user ON previews(user_id);
        CREATE INDEX IF NOT EXISTS forum_posts_active_top ON forum_posts(status, pinned, upvote_count, created_at);
        CREATE INDEX IF NOT EXISTS students_pending_grade ON students(pending_grade_count);`);
      if (await this.db.prepare('SELECT 1 FROM migrations WHERE version=7').get()) return;
      const update = this.db.prepare('UPDATE students SET pending_grade_count=? WHERE user_id=?');
      let after: string | undefined;
      for (;;) {
        const rows = await this.db.prepare(
          `SELECT user_id,pending_grade_count,body FROM students ${after === undefined ? '' : 'WHERE user_id>?'} ORDER BY user_id LIMIT 100`,
        ).all(...(after === undefined ? [] : [after]));
        for (const row of rows) {
          const count = countPendingManualGrades(JSON.parse(row.body));
          if (count !== row.pending_grade_count) await update.run(count, row.user_id);
        }
        if (rows.length < 100) break;
        after = rows[rows.length - 1].user_id;
      }
      await this.db.exec('INSERT INTO migrations VALUES(7) ON CONFLICT DO NOTHING');
    });
    if(this.db.kind==='postgres'){
      const protectedTables='billing_accounts,credit_operations,billing_orders,billing_audit,ai_usage_logs,forum_profiles,forum_posts,forum_post_boosts,forum_images,forum_comments,forum_reactions,forum_poll_votes,forum_reports,forum_notifications,partner_tutors,teaching_playbooks,playbook_sandbox_runs,user_consents,playbook_events,tutor_export_audit,partner_accounts';
      await this.db.exec(protectedTables.split(',').map(t=>`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY;`).join(' ')+` REVOKE ALL ON ${protectedTables} FROM PUBLIC;`);
      for(const role of ['anon','authenticated'])if(await this.db.prepare('SELECT 1 FROM pg_roles WHERE rolname=?').get(role))await this.db.exec(`REVOKE ALL ON ${protectedTables} FROM ${role}`);
    }
    const legacyModel=await this.db.prepare("SELECT body FROM settings WHERE id='model'").get();
    if(legacyModel)try{this.decrypt(JSON.parse(legacyModel.body).secret)}catch{throw new Error('資料庫密鑰不匹配，拒絕啟動；請恢復原有 HOKSE_ENCRYPTION_KEY／secret.key。')}
    await this.db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT DO NOTHING').run('encryption-check',this.seal('hokse-key-v1',randomBytes(12)));
    const check=await this.db.prepare('SELECT body FROM settings WHERE id=?').get('encryption-check');
    try{if(this.decrypt(check!.body)!=='hokse-key-v1')throw new Error()}catch{throw new Error('資料庫密鑰不匹配，拒絕啟動；請恢復原有 HOKSE_ENCRYPTION_KEY／secret.key。')}
    for(const pack of initialPacks()){
      await this.db.prepare('INSERT INTO packs VALUES(?,?,?) ON CONFLICT DO NOTHING').run(pack.id,pack.version,JSON.stringify(pack));
      // Before first setup only: keep machine-authored initial drafts current. Never replace reviewed or user-created versions.
      if(await this.userCount()===0){const old=(await this.packs()).find(p=>p.id===pack.id&&p.version===pack.version);if(old?.status==='draft'&&!old.reviews.length)await this.putPack(pack)}
    }
  }
  async close(){await this.ready.catch(()=>{});await this.db.close()}
  transaction<T>(fn:()=>T|Promise<T>):Promise<T>{return this.db.transaction(fn)}
  contentTransaction<T>(fn:()=>T|Promise<T>):Promise<T>{return this.transaction(async()=>{await acquirePgAdvisoryLock(this.db, PG_LOCKS.CONTENT_PACKS);return fn()})}
  async userCount(){return Number((await this.db.prepare('SELECT count(*) as n FROM users').get())!.n)}
  async createUser(username:string,password:string,name:string,role:Role,firstUserOnly=false):Promise<Identity>{
    return this.createUserWithHash(username,await passwordHash(password),name,role,firstUserOnly);
  }
  async createUserWithHash(username:string,hash:string,name:string,role:Role,firstUserOnly=false):Promise<Identity>{
    const id=crypto.randomUUID();
    return this.transaction(async()=>{
      if(firstUserOnly)await acquirePgAdvisoryLock(this.db, PG_LOCKS.FIRST_USER);
      if(firstUserOnly&&await this.userCount()!==0)throw new Error('已有帳戶，拒絕重新初始化或覆寫管理員。');
      await this.db.prepare('INSERT INTO users VALUES(?,?,?,?,?)').run(id,username.toLowerCase(),name,role,hash);
      await this.db.prepare('INSERT INTO students (user_id,revision,body,pending_grade_count) VALUES(?,?,?,0)').run(id,0,JSON.stringify(newState(name)));
      return {id,username:username.toLowerCase(),name,role};
    });
  }
  async authenticate(username:string,password:string):Promise<Identity|null>{
    const row=await this.db.prepare('SELECT * FROM users WHERE username=?').get(username.toLowerCase());
    if(!row||!await passwordMatches(password,row.password))return null;
    return {id:row.id,username:row.username,name:row.name,role:row.role};
  }
  async session(user: Identity) {
    const token = randomBytes(32).toString('hex');
    const now = Date.now();
    if (now - this.lastSessionPrune >= 5 * 60_000) {
      this.lastSessionPrune = now;
      await this.db.prepare('DELETE FROM sessions WHERE expires<?').run(now);
    }
    await this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(token),user.id,now+7*86400000);
    return token;
  }
  async identity(token:string):Promise<Identity|null>{const row=await this.db.prepare('SELECT u.id,u.username,u.name,u.role FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?').get(digest(token),Date.now());return row as Identity??null}
  async logout(token:string){await this.db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token))}
  async state(userId:string):Promise<StudentState>{const lock=this.db.kind==='postgres'&&this.db.inTransaction()?' FOR UPDATE':'';const row=await this.db.prepare('SELECT body FROM students WHERE user_id=?'+lock).get(userId);if(!row)throw new Error('Student missing');const data=JSON.parse(row.body);data.profile.date=hkToday();return data}
  async save(userId: string, state: StudentState): Promise<void> {
    if (!this.db.inTransaction()) return this.transaction(() => this.save(userId, state));
    state.weeks = buildWeekGoals(state.tasks, state.profile.date);
    const expected = state.revision, next = expected + 1;
    const result = await this.db.prepare('UPDATE students SET body=?,revision=?,pending_grade_count=? WHERE user_id=? AND revision=?')
      .run(JSON.stringify({...state,revision:next}), next, countPendingManualGrades(state), userId, expected);
    if (result.changes !== 1) throw Object.assign(new Error('資料版本衝突，請重新載入'), {status:409,code:'STALE_STATE'});
    await checkpointUsage(this,userId);
    state.revision = next;
  }
  async packs(publishedOnly=false):Promise<ContentPack[]>{const rows=await this.db.prepare('SELECT body FROM packs ORDER BY id,version DESC').all();return rows.map(r=>JSON.parse(r.body) as ContentPack).filter(p=>!publishedOnly||p.status==='published')}
  async latestPacks(publishedOnly=true){const seen=new Set<string>();return (await this.packs(publishedOnly)).filter(p=>{if(seen.has(p.id))return false;seen.add(p.id);return true})}
  async putPack(pack:ContentPack){await this.db.prepare('INSERT INTO packs VALUES(?,?,?) ON CONFLICT(id,version) DO UPDATE SET body=excluded.body').run(pack.id,pack.version,JSON.stringify(pack))}
  async putPreview(userId:string,preview:VersionedPreview){await this.db.prepare('INSERT INTO previews VALUES(?,?,?)').run(preview.previewId,userId,JSON.stringify(preview))}
  async preview(userId:string,id:string):Promise<VersionedPreview|null>{const row=await this.db.prepare('SELECT body FROM previews WHERE id=? AND user_id=?').get(id,userId);return row?JSON.parse(row.body):null}
  private seal(value:string,iv:Buffer){const c=createCipheriv('aes-256-gcm',this.key,iv);const encrypted=Buffer.concat([c.update(value,'utf8'),c.final()]);return Buffer.concat([iv,c.getAuthTag(),encrypted]).toString('base64')}
  encrypt(value:string){return this.seal(value,randomBytes(12))}
  decrypt(value:string){const buf=Buffer.from(value,'base64'),d=createDecipheriv('aes-256-gcm',this.key,buf.subarray(0,12));d.setAuthTag(buf.subarray(12,28));return Buffer.concat([d.update(buf.subarray(28)),d.final()]).toString('utf8')}
  async model():Promise<ModelConfig|null>{const row=await this.db.prepare("SELECT body FROM settings WHERE id='model'").get();if(!row)return null;const value=JSON.parse(row.body);value.secret=this.decrypt(value.secret);return value}
  async putModel(config:ModelConfig){const value={...config,secret:this.seal(config.secret,randomBytes(12))};await this.db.prepare("INSERT INTO settings VALUES('model',?) ON CONFLICT(id) DO UPDATE SET body=excluded.body").run(JSON.stringify(value))}
  async putFile(id:string,userId:string,name:string,type:string,bytes:Buffer){
    return this.transaction(async()=>{
    if(this.db.kind==='postgres'){
      await acquirePgAdvisoryLock(this.db, PG_LOCKS.STUDENT_FILES);
      const used=Number((await this.db.prepare('SELECT COALESCE(SUM(LENGTH(data)),0) AS n FROM files').get())!.n);
      if(used+bytes.length>100*1024*1024)throw Object.assign(new Error('免費試用附件容量已滿，請聯絡維護者；本次未上傳。'),{status:413,code:'STORAGE_LIMIT'});
    }
    await this.db.prepare('INSERT INTO files VALUES(?,?,?,?,?)').run(id,userId,name,type,bytes);
    });
  }
}
