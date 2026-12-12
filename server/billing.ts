import { PG_LOCKS, acquirePgAdvisoryLock } from './locks.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Store, ModelConfig } from './store.ts';
import type { Identity } from '../src/pilot-types.ts';
import { BILLING_CYCLE_DAYS, FEATURE_MIN_PLAN, FREE_WEEKLY_DEFAULT, hasPlanFeature } from '../src/billing-types.ts';
import type { BillingPolicy, BillingAccount, BillingOrder, BillingView, PlanFeature, PlanId, CreditUsage, UsageLog, TokenUsage } from '../src/billing-types.ts';
import { reject } from './learning.ts';
import { isAllowedModel, isLiteModel, modelDisplayName, modelPurposes } from '../src/model-catalog.ts';
import type { ModelPurpose } from '../src/model-catalog.ts';

const plans: PlanId[] = ['Free', 'Plus', 'Pro'];
const CURRENT_POLICY_SCHEMA = 3;
const CYCLE_MS = BILLING_CYCLE_DAYS * 86400000;
const WEEK_MS = 7 * 86400000;
export const defaults = ['pggo-抗截断-gemini-3.5-flash-lite', 'pggo-抗截断-gemini-3.8-flash', 'pggo-抗截断-gemini-4-argon'];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export function hkPeriod(now = new Date()) { return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 7); }
export function periodEnd(period: string) { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 1) - 8 * 3600000).toISOString(); }
const emptyTokens = (): TokenUsage => ({ input: null, output: null, total: null });
export function initialPolicy(): BillingPolicy {
  const models: BillingPolicy['models'] = {};
  for (const suffix of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3-flash-preview', 'gemini-4-argon']) models['pggo-抗截断-' + suffix] = { credits: suffix.includes('lite') ? 2 : suffix.includes('argon') ? 20 : 5, enabled: true };
  const all = Object.keys(models);
  const lite = all.filter(isLiteModel);
  return {
    version: 1,
    schemaVersion: CURRENT_POLICY_SCHEMA,
    models,
    plans: {
      Free: { price: 0, credits: 100, weeklyCredits: FREE_WEEKLY_DEFAULT, models: lite, defaultModel: defaults[0] },
      Plus: { price: 48, credits: 2000, weeklyCredits: null, models: [...all], defaultModel: defaults[1] },
      Pro: { price: 98, credits: 5000, weeklyCredits: null, models: [...all], defaultModel: defaults[2] },
    },
  };
}
const purposeModels = (model: string) => ({ quiz: model, chat: model, evaluation: model });
const counterpart = (model: string) => 'pggo-抗截断-' + modelDisplayName(model);
export function requestModelPurpose(path: string, input: any): ModelPurpose {
  if (path === '/studio/quizzes' && input?.purpose === 'assessment') return 'quiz';
  if (path.endsWith('/submit') || path.endsWith('/analyse') || /^\/learning\/attempts\/[^/]+\/appeal$/.test(path)) return 'evaluation';
  return 'chat'; // Chat, guided/quick exercises and plan explanations stay on the fast path.
}
export function isPlatformAiRoute(path: string): boolean { return path === '/admin/model/test' || /^\/learning\/attempts\/[^/]+\/appeal$/.test(path); }
export function isBillableAiRoute(method: string, path: string, input: any): boolean { return method === 'POST' && (isPlatformAiRoute(path) || path === '/plans/explain' || /^\/wrong\/[^/]+\/analyse$/.test(path) || (path === '/studio/quizzes' && ['ai', 'auto', 'hybrid'].includes(input?.source)) || /^\/studio\/quizzes\/[^/]+\/submit$/.test(path)); }
function permitted(policy: BillingPolicy, plan: PlanId, model: string) {
  return isAllowedModel(model) && policy.plans[plan].models.includes(model) && !!policy.models[model]?.enabled;
}
function planDefault(policy: BillingPolicy, plan: PlanId, purpose: ModelPurpose) {
  return policy.plans[plan].defaultModels?.[purpose] ?? policy.plans[plan].defaultModel;
}
// Old JSON settings need no DDL migration. Preserve admin custom edits once migrated to the latest schema.
export function migrateModelPolicy(input: BillingPolicy): BillingPolicy {
  const p = structuredClone(input);
  p.reviewModel ??= defaults[1];
  p.models = Object.fromEntries(Object.entries(p.models).filter(([id]) => isAllowedModel(id)));
  const enabledIds = Object.entries(p.models).filter(([, m]) => m.enabled).map(([id]) => id);
  const schema = p.schemaVersion ?? 1;
  if (schema < 2) {
    if (p.plans.Free.credits === 500) p.plans.Free.credits = 100;
    if (p.plans.Free.weeklyCredits === undefined) p.plans.Free.weeklyCredits = FREE_WEEKLY_DEFAULT;
    if (p.plans.Plus.weeklyCredits === undefined) p.plans.Plus.weeklyCredits = null;
    if (p.plans.Pro.weeklyCredits === undefined) p.plans.Pro.weeklyCredits = null;
    const liteEnabled = enabledIds.filter(isLiteModel);
    if (liteEnabled.length > 0) {
      p.plans.Free.models = p.plans.Free.models.filter(m => isLiteModel(m) && p.models[m]?.enabled);
      if (!p.plans.Free.models.length) p.plans.Free.models = [...liteEnabled];
    } else if (enabledIds.length > 0) {
      const cheapest = [...enabledIds].sort((a, b) => (p.models[a]?.credits ?? 5) - (p.models[b]?.credits ?? 5))[0];
      p.plans.Free.models = [cheapest];
    }
    p.plans.Plus.models = [...new Set([...p.plans.Plus.models, ...enabledIds])];
    p.plans.Pro.models = [...new Set([...p.plans.Pro.models, ...enabledIds])];
  }
  if (schema < 3) {
    if (p.plans.Plus.price === 39) p.plans.Plus.price = 48;
    if (p.plans.Pro.price === 79) p.plans.Pro.price = 98;
  }
  if (schema < CURRENT_POLICY_SCHEMA) {
    p.schemaVersion = CURRENT_POLICY_SCHEMA;
  }
  for (const id of plans) {
    const rule = p.plans[id];
    const resolve = (model: string) => p.models[model]?.enabled ? model : counterpart(model);
    rule.models = [...new Set(rule.models.map(resolve))].filter(m => isAllowedModel(m) && p.models[m]?.enabled);
    if (!rule.models.length && enabledIds.length) {
      const fallbackPool = id === 'Free' ? (enabledIds.filter(isLiteModel).length ? enabledIds.filter(isLiteModel) : enabledIds) : enabledIds;
      rule.models = [fallbackPool[0]];
    }
    const pick = (model: string) => {
      const m = resolve(model);
      return rule.models.includes(m) ? m : rule.models[0] ?? '';
    };
    rule.defaultModels = Object.fromEntries(modelPurposes.map(k => [k, pick(rule.defaultModels?.[k] ?? rule.defaultModel)])) as Record<ModelPurpose, string>;
    rule.defaultModel = rule.defaultModels.chat;
    if (!isAllowedModel(p.reviewModel) || !p.models[p.reviewModel]?.enabled) { const fb = counterpart(p.reviewModel ?? ''); p.reviewModel = p.models[fb]?.enabled ? fb : enabledIds[0] ?? defaults[1]; }
  }
  return p;
}
export function redact(text: string, secret = '') {
  if (secret) text = text.split(secret).join('[REDACTED]');
  return text.replace(/\b(?:sk-[\w-]{8,}|sb_secret_[\w-]+)\b/gi, '[REDACTED]').replace(/((?:authorization|api[_ -]?key|cookie|set-cookie)\s*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n,}]+)/gi, '$1[REDACTED]').replace(/Bearer\s+[\w.+/=-]+/gi, 'Bearer [REDACTED]');
}
export function normalizeTokens(value: any): TokenUsage {
  const n = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
  return { input: n(value?.prompt_tokens ?? value?.input_tokens), output: n(value?.completion_tokens ?? value?.output_tokens), total: n(value?.total_tokens) };
}
function combinedTokens(logs: UsageLog[]): TokenUsage {
  const sum = (key: keyof TokenUsage) => logs.length && logs.every(l => l.tokens[key] !== null) ? logs.reduce((s, l) => s + l.tokens[key]!, 0) : null;
  return { input: sum('input'), output: sum('output'), total: sum('total') };
}
export const DEFAULT_RESERVATION_TTL_MS = 10 * 60000;
interface Operation extends CreditUsage { expiresAt?: string; runId?: string; signature: string; result?: string; source: { path: string; requestId: string }; platform: boolean }
interface UsageContext { leaseMs?: number; runId?: string; billing: Billing; identity: Identity; id: string; signature: string; source: Operation['source']; modelPurpose: ModelPurpose; platform: boolean; op?: Operation; logs: UsageLog[]; discarded: boolean; completed: boolean; signal: AbortSignal; deferCheckpoint?: boolean; retry?: boolean }
function isReservationActive(op: Operation, nowMs: number): boolean {
  const expires = op.expiresAt ? Date.parse(op.expiresAt) : NaN;
  if (Number.isFinite(expires)) return expires > nowMs;
  return Date.parse(op.updatedAt || op.createdAt) + DEFAULT_RESERVATION_TTL_MS > nowMs;
}

function belongsToOtherRun(op: Operation, runId?: string): boolean {
  return Boolean(runId && op.runId && runId !== op.runId);
}

const context = new AsyncLocalStorage<UsageContext>();
export function discardUsage() { const ctx = context.getStore(); if (ctx) ctx.discarded = true; }
// Chat metadata and hidden drafts are not student deliveries.
export function deferUsageCheckpoint(defer=true) { const ctx=context.getStore();if(ctx)ctx.deferCheckpoint=defer; }
export async function usageModel(config: ModelConfig): Promise<ModelConfig> {
  const ctx = context.getStore(); if (!ctx || ctx.platform) return config;
  if (ctx.op) return { ...config, model: ctx.op.model };
  const view = await ctx.billing.view(ctx.identity.id);
  const model = view.account.models[ctx.modelPurpose];
  return { ...config, model };
}
export async function beginProvider(config: ModelConfig, review=false, reviewModelOverride?: string) {
  const ctx = context.getStore(); if (!ctx) return { config, signal: undefined };
  config = await usageModel(config);
  if (!isAllowedModel(config.model)) reject('只可使用抗截斷模型；此模型不可用', 403, 'MODEL_NOT_ALLOWED');
  if (!ctx.op) ctx.op = await ctx.billing.reserve(ctx, config.model);
  if(review){const policy=await ctx.billing.policy(),model=reviewModelOverride??policy.reviewModel!;if(!isAllowedModel(model)||!policy.models[model]?.enabled)reject('請管理員設定可用的練習復核模型',503,'REVIEW_MODEL_NOT_CONFIGURED');config={...config,model}}
  return { config: { ...config, model: review ? config.model : ctx.op.model }, signal: ctx.signal };
}
export async function recordProvider(log: Omit<UsageLog, 'id' | 'userId' | 'username' | 'name' | 'operationId' | 'plan' | 'purpose'>, content: string, secret: string) {
  const ctx = context.getStore(); if (!ctx || !ctx.op) return;
  const row: UsageLog = { ...log, id: crypto.randomUUID(), userId: ctx.identity.id, username: ctx.identity.username, name: ctx.identity.name, operationId: ctx.id, plan: ctx.op.plan, purpose: ctx.op.purpose, error: log.error ? { ...log.error, message: redact(log.error.message, secret).slice(0, 2000) } : null };
  ctx.logs.push(row); await ctx.billing.log(row, redact(content, secret));
}
export async function finishUsage(result: unknown, status = 200) {
  const ctx = context.getStore(); if (!ctx || ctx.completed || !ctx.op) return;
  const usable = status < 400 && !ctx.discarded && ctx.logs.some(l => l.status === 'success');
  await ctx.billing.settle(ctx.identity.id, ctx.id, usable, result, ctx.logs, usable ? undefined : 'No usable AI result delivered', ctx.runId); ctx.completed = true;
}
// Store.save calls this inside the same short transaction as the learning result.
// A crash after commit can lose the replay cache, but cannot refund a saved result.
export async function checkpointUsage(store: Store, userId: string) {
  const ctx = context.getStore();
  if (!ctx || ctx.deferCheckpoint || ctx.billing.store !== store || ctx.identity.id !== userId || !ctx.op || ctx.discarded || ctx.signal.aborted || !ctx.logs.some(l => l.status === 'success')) return;
  const lock = store.db.kind === 'postgres' ? ' FOR UPDATE' : '';
  const row = await store.db.prepare('SELECT body FROM credit_operations WHERE id=? AND user_id=?' + lock).get(ctx.id, userId);
  if (!row) return; const op: Operation = JSON.parse(row.body); if (op.status !== 'held' || belongsToOtherRun(op, ctx.runId)) return;
  op.status = 'charged'; op.updatedAt = ctx.billing.now().toISOString(); op.tokens = combinedTokens(ctx.logs); op.reason = 'Learning result saved atomically';
  await store.db.prepare('UPDATE credit_operations SET status=?,body=? WHERE id=?').run(op.status, JSON.stringify(op), ctx.id);
}
export class Billing {
  store: Store; now: () => Date;
  constructor(store: Store, now = () => new Date()) { this.store = store; this.now = now; }
  async policy(): Promise<BillingPolicy> { const row = await this.store.db.prepare("SELECT body FROM settings WHERE id='billing-policy'").get(); return migrateModelPolicy(row ? JSON.parse(row.body) : initialPolicy()); }
  private async audit(actor: string, action: string, before: unknown, after: unknown) { await this.store.db.prepare('INSERT INTO billing_audit VALUES(?,?,?,?)').run(crypto.randomUUID(), actor, this.now().toISOString(), JSON.stringify({ action, before, after })); }
  private newAccount(now: Date): BillingAccount {
    const stamp = now.toISOString();
    return {
      plan: 'Free', period: stamp, cycleStart: stamp, cycleEnd: new Date(now.getTime() + CYCLE_MS).toISOString(),
      carryover: 0, renewal: true, pendingPlan: null, model: '', models: purposeModels(''), updatedAt: stamp,
    };
  }

  private refreshCycle(account: BillingAccount, now: Date) {
    const stamp = now.toISOString(), cycleEnd = new Date(now.getTime() + CYCLE_MS).toISOString();
    let dirty = false;
    // Migrate legacy calendar-month accounts seamlessly without losing current-month spend.
    if (!account.cycleStart || !account.cycleEnd) {
      if (/^\d{4}-\d{2}$/.test(account.period)) {
        account.cycleStart = new Date(account.period + '-01T00:00:00+08:00').toISOString();
        account.cycleEnd = periodEnd(account.period);
      } else {
        account.cycleStart = stamp;
        account.cycleEnd = cycleEnd;
        account.period = stamp;
      }
      account.carryover ??= 0;
      dirty = true;
    }
    // Rolling 30-day cycle expiry: reset cleanly without rollover (Free never stacks; renewals reset to plan quota).
    if (now.getTime() >= Date.parse(account.cycleEnd)) {
      account.plan = account.pendingPlan ?? (account.renewal ? account.plan : 'Free');
      account.cycleStart = stamp;
      account.cycleEnd = cycleEnd;
      account.period = stamp;
      account.carryover = 0;
      account.pendingPlan = null;
      account.renewal = true;
      account.model = '';
      account.models = purposeModels('');
      account.updatedAt = stamp;
      dirty = true;
    }
    return dirty;
  }

  private resolveModels(account: BillingAccount, policy: BillingPolicy) {
    // Migrate the previous shared selection to all three purposes once.
    const selected = account.models ?? purposeModels(account.model);
    account.models = Object.fromEntries(modelPurposes.map(k => {
      const m = selected[k] ?? '', mapped = permitted(policy, account.plan, m) ? m : counterpart(m);
      return [k, permitted(policy, account.plan, mapped) ? mapped : planDefault(policy, account.plan, k)];
    })) as Record<ModelPurpose, string>;
    account.model = account.models.chat; // Legacy read-only alias for older clients.
  }

  private balance(account: BillingAccount, policy: BillingPolicy, ops: Operation[], now: Date) {
    let spent = 0, held = 0;
    for (const op of ops) {
      if (op.period !== account.period || op.platform) continue;
      if (op.status === 'charged') spent += op.cost;
      if (op.status === 'held' && isReservationActive(op, now.getTime())) held += op.cost;
    }
    const carryover = Math.max(0, account.carryover ?? 0);
    const cap = policy.plans[account.plan].credits + carryover;
    return { spent, held, available: Math.max(0, cap - spent - held), carryover, cap };
  }

  private async account(userId: string): Promise<BillingAccount> {
    const now = this.now(), initial = this.newAccount(now);
    await this.store.db.prepare('INSERT INTO billing_accounts VALUES(?,?) ON CONFLICT DO NOTHING').run(userId, JSON.stringify(initial));
    const row = await this.store.db.prepare('SELECT body FROM billing_accounts WHERE user_id=?' + (this.store.db.kind === 'postgres' ? ' FOR UPDATE' : '')).get(userId);
    const account: BillingAccount = JSON.parse(row!.body);
    if (this.refreshCycle(account, now)) await this.saveAccount(userId, account);
    return account;
  }

  async adminAccountSummaries() {
    const { db } = this.store;
    const [users, rows, operations, policy] = await Promise.all([
      db.prepare('SELECT id, name, username, role FROM users ORDER BY username').all(),
      db.prepare('SELECT user_id, body FROM billing_accounts').all(),
      db.prepare("SELECT user_id, body FROM credit_operations WHERE status <> 'released' ORDER BY created_at DESC").all(),
      this.policy(),
    ]);
    const now = this.now();
    const accounts = new Map(rows.map(row => [row.user_id, JSON.parse(row.body) as BillingAccount]));
    const byUser = new Map<string, Operation[]>();
    for (const row of operations) {
      const ops = byUser.get(row.user_id) ?? [];
      ops.push(JSON.parse(row.body));
      byUser.set(row.user_id, ops);
    }
    return users.map(user => {
      const account = accounts.get(user.id) ?? this.newAccount(now);
      this.refreshCycle(account, now);
      this.resolveModels(account, policy);
      const { spent, held, available } = this.balance(account, policy, byUser.get(user.id) ?? [], now);
      return { ...user, ...account, spent, held, available };
    });
  }
  private async saveAccount(id: string, account: BillingAccount) { await this.store.db.prepare('UPDATE billing_accounts SET body=? WHERE user_id=?').run(JSON.stringify(account), id); }
  private async operations(userId: string, period?: string): Promise<Operation[]> { const rows = await this.store.db.prepare('SELECT body FROM credit_operations WHERE user_id=?' + (period ? ' AND period=?' : '') + ' ORDER BY created_at DESC').all(...(period ? [userId, period] : [userId])); return rows.map(r => JSON.parse(r.body)); }
  private async putOperation(op: Operation, userId: string) { await this.store.db.prepare('INSERT INTO credit_operations VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body').run(op.id, userId, op.period, op.status, op.createdAt, JSON.stringify(op)); }
  private async recover(userId: string) {
    const stale = (await this.operations(userId)).filter(o => o.status === 'held' && !isReservationActive(o, this.now().getTime()));
    if (!stale.length) return;
    for (const op of stale) {
      op.status = 'released'; op.updatedAt = this.now().toISOString(); op.reason = 'Expired reservation; no committed delivery checkpoint';
      await this.store.db.prepare("UPDATE credit_operations SET status=?,body=? WHERE id=? AND user_id=? AND status='held'")
        .run(op.status, JSON.stringify(op), op.id, userId);
    }
  }
  async hasFeature(identity: Identity, feature: PlanFeature): Promise<boolean> {
    if (identity.role === 'developer' || identity.role === 'reviewer') return true;
    const view = await this.view(identity.id);
    return hasPlanFeature(view.account.plan, feature, identity.role);
  }
  async requireFeature(identity: Identity, feature: PlanFeature): Promise<BillingView | null> {
    if (identity.role === 'developer' || identity.role === 'reviewer') return null;
    const view = await this.view(identity.id);
    if (!hasPlanFeature(view.account.plan, feature, identity.role)) {
      const needed = FEATURE_MIN_PLAN[feature];
      reject(`此功能需要 ${needed} 或以上套餐，請前往「套餐與帳單」升級`, 403, 'PLAN_REQUIRED');
    }
    return view;
  }
  async view(userId: string): Promise<BillingView> {
    return this.store.transaction(async () => {
      const account = await this.account(userId); await this.recover(userId); const policy = await this.policy(); const rule = policy.plans[account.plan];
      const before = JSON.stringify(account);
      this.resolveModels(account, policy);
      if (JSON.stringify(account) !== before) await this.saveAccount(userId, account);
      const ops = await this.operations(userId, account.period);
      const { spent, held, available, carryover, cap } = this.balance(account, policy, ops, this.now());
      const weeklyCap = typeof rule.weeklyCredits === 'number' && rule.weeklyCredits >= 0 ? rule.weeklyCredits : null;
      const weekCutoff = this.now().getTime() - WEEK_MS;
      const weekOps = ops.filter(o => !o.platform && Date.parse(o.createdAt) >= weekCutoff);
      const weeklySpent = weekOps.filter(o => o.status === 'charged').reduce((s, o) => s + o.cost, 0);
      const weeklyHeld = weekOps.filter(o => o.status === 'held').reduce((s, o) => s + o.cost, 0);
      const weeklyAvailable = weeklyCap === null ? null : Math.max(0, weeklyCap - weeklySpent - weeklyHeld);
      const orders = (await this.store.db.prepare('SELECT body FROM billing_orders WHERE user_id=? ORDER BY created_at DESC').all(userId)).map(r => JSON.parse(r.body));
      const usage = ops.slice(0, 100).map(({ signature, result, source, platform, runId, expiresAt, ...op }) => op);
      return {
        account,
        policy,
        spent,
        held,
        available,
        cap,
        baseCap: rule.credits,
        carryover,
        weeklyCap,
        weeklySpent,
        weeklyHeld,
        weeklyAvailable,
        resetsAt: account.cycleEnd ?? new Date(this.now().getTime() + CYCLE_MS).toISOString(),
        usage,
        orders: orders.slice(0, 100),
      };
    });
  }
  async selectModel(userId: string, model: string, purpose: ModelPurpose = 'chat') {
    if (!modelPurposes.includes(purpose)) reject('請選擇有效的模型用途');
    if (!isAllowedModel(model)) reject('只可使用抗截斷模型；此模型不可用', 403, 'MODEL_NOT_ALLOWED');
    return this.store.transaction(async () => {
      const { account: a, policy: p } = await this.view(userId);
      if (!permitted(p, a.plan, model)) reject('此套餐未開放這個模型', 403, 'MODEL_NOT_ALLOWED');
      a.models[purpose] = model; a.model = a.models.chat; a.updatedAt = this.now().toISOString();
      await this.saveAccount(userId, a); return { ok: true };
    });
  }
  async updatePolicy(actor: string, input: BillingPolicy) {
    if (!input || !input.plans || !input.models || Object.keys(input.models).length > 1000) reject('套餐設定格式無效');
    for (const [id, rule] of Object.entries(input.models)) {
      if (!isAllowedModel(id)) reject('只可使用抗截斷模型；此模型不可用', 403, 'MODEL_NOT_ALLOWED');
      if (id.length > 200 || !Number.isInteger(rule.credits) || rule.credits < 1 || rule.credits > 100000 || typeof rule.enabled !== 'boolean') reject('模型單價需為正整數');
    }
    for (const id of plans) {
      const p = input.plans[id];
      const validWeekly = p?.weeklyCredits === undefined || p.weeklyCredits === null || (Number.isInteger(p.weeklyCredits) && p.weeklyCredits >= 1 && p.weeklyCredits <= 10000000);
      if (!p || !validWeekly || !Number.isInteger(p.credits) || p.credits < 0 || p.credits > 10000000 || !Number.isFinite(p.price) || p.price < 0 || p.price > 100000 || !Array.isArray(p.models) || !p.models.length || p.models.some(m => !input.models[m]?.enabled) || new Set(p.models).size !== p.models.length || !p.models.includes(p.defaultModel)) reject('請檢查套餐額度、價格、開放模型與預設模型');
    }
    if (input.plans.Free.price !== 0) reject('Free 套餐價格必須為零');
    if(input.reviewModel!==undefined&&(!isAllowedModel(input.reviewModel)||!input.models[input.reviewModel]?.enabled))reject('請選擇已啟用的練習復核模型');
    for (const id of plans) {
      const rule = input.plans[id];
      if (rule.defaultModels && modelPurposes.some(k => !rule.models.includes(rule.defaultModels![k]))) reject('請為每個用途選擇套餐允許的預設模型');
    }
    return this.store.transaction(async () => { await acquirePgAdvisoryLock(this.store.db, PG_LOCKS.BILLING_POLICY); const old = await this.policy(); if (input.version !== old.version) reject('設定已更新，請重新載入', 409, 'STALE_POLICY'); const next = migrateModelPolicy({ version: old.version + 1, schemaVersion: CURRENT_POLICY_SCHEMA, plans: input.plans, models: input.models, reviewModel: input.reviewModel ?? old.reviewModel }); await this.store.db.prepare("INSERT INTO settings VALUES('billing-policy',?) ON CONFLICT(id) DO UPDATE SET body=excluded.body").run(JSON.stringify(next)); await this.audit(actor, 'policy', old, next); return next; });
  }
  async adminAccount(actor: string, userId: string, plan: PlanId) { if (!plans.includes(plan)) reject('套餐無效'); if (!await this.store.db.prepare('SELECT id FROM users WHERE id=?').get(userId)) reject('帳戶不存在', 404); return this.store.transaction(async () => { const before = await this.account(userId), next: BillingAccount = { ...before, plan, carryover: plan === 'Free' ? 0 : (before.carryover ?? 0), pendingPlan: null, renewal: true, model: '', models: purposeModels(''), updatedAt: this.now().toISOString() }; await this.saveAccount(userId, next); await this.audit(actor, 'account:' + userId, before, next); return { ok: true }; }); }
  async subscription(userId: string, action: string) { return this.store.transaction(async () => { const a = await this.account(userId); if (action === 'cancel') { a.renewal = false; a.pendingPlan = 'Free'; } else if (action === 'restore') { a.renewal = true; a.pendingPlan = null; } else reject('訂閱操作無效'); a.updatedAt = this.now().toISOString(); await this.saveAccount(userId, a); await this.audit(userId, action, null, a); return { ok: true }; }); }
  async order(userId: string, target: PlanId, requestId: string) {
    if (!plans.includes(target) || !/^[\w-]{8,80}$/.test(requestId)) reject('套餐或訂單請求 ID 無效');
    return this.store.transaction(async () => {
      const a = await this.account(userId), policy = await this.policy(), old = await this.store.db.prepare('SELECT body FROM billing_orders WHERE user_id=? AND request_key=?').get(userId, requestId);
      if (old) { const o = JSON.parse(old.body); if (o.target !== target) reject('訂單請求 ID 已被使用', 409); return o; }
      if (a.plan === target) reject('目前已使用此套餐');
      const now = this.now();
      const upgrade = plans.indexOf(target) > plans.indexOf(a.plan);
      const ops = await this.operations(userId, a.period);
      const committed = ops.filter(op => op.status !== 'released' && !op.platform).reduce((s, op) => s + op.cost, 0);
      const prevCap = policy.plans[a.plan].credits + Math.max(0, a.carryover ?? 0);
      const carryover = upgrade ? Math.max(0, prevCap - committed) : 0;
      // Full-price 30-day rolling cycle on upgrade (eliminates end-of-month proration exploit); unused balance stacks cleanly.
      const order: BillingOrder = {
        id: crypto.randomUUID(),
        requestId,
        target,
        from: a.plan,
        amount: upgrade ? policy.plans[target].price : 0,
        currency: 'HKD',
        status: 'pending',
        channel: null,
        createdAt: now.toISOString(),
        period: a.period,
        effectiveAt: upgrade ? now.toISOString() : (a.cycleEnd ?? new Date(now.getTime() + CYCLE_MS).toISOString()),
        credits: policy.plans[target].credits,
        carryover,
        policyVersion: policy.version,
        simulation: true,
      };
      await this.store.db.prepare('INSERT INTO billing_orders VALUES(?,?,?,?,?,?)').run(order.id, userId, requestId, order.status, order.createdAt, JSON.stringify(order)); return order;
    });
  }
  async pay(userId: string, id: string, channel: string) {
    if (!['mock-card', 'mock-alipay', 'mock-fps'].includes(channel)) reject('請選擇模擬付款渠道');
    return this.store.transaction(async () => {
      const a = await this.account(userId), policy = await this.policy(), row = await this.store.db.prepare('SELECT body FROM billing_orders WHERE id=? AND user_id=?' + (this.store.db.kind === 'postgres' ? ' FOR UPDATE' : '')).get(id, userId); if (!row) reject('訂單不存在', 404);
      const o: BillingOrder = JSON.parse(row!.body); if (o.status !== 'pending') return o;
      if (o.period !== a.period || o.from !== a.plan || Date.parse(o.createdAt) < this.now().getTime() - 30 * 60000 || policy.version !== o.policyVersion) reject('訂單已過期或套餐設定已更新，請重新確認', 409, 'STALE_ORDER');
      const upgrade = plans.indexOf(o.target) > plans.indexOf(a.plan); const before = { ...a };
      const now = this.now(), stamp = now.toISOString();
      if (upgrade) {
        const ops = await this.operations(userId, a.period);
        const committed = ops.filter(op => op.status !== 'released' && !op.platform).reduce((s, op) => s + op.cost, 0);
        const prevCap = policy.plans[a.plan].credits + Math.max(0, a.carryover ?? 0);
        const remaining = Math.max(0, prevCap - committed);
        a.plan = o.target;
        a.cycleStart = stamp;
        a.cycleEnd = new Date(now.getTime() + CYCLE_MS).toISOString();
        a.period = stamp;
        a.carryover = remaining;
        a.model = '';
        a.models = purposeModels('');
        a.pendingPlan = null;
        a.renewal = true;
        o.carryover = remaining;
        o.effectiveAt = stamp;
      } else {
        a.pendingPlan = o.target;
        a.renewal = true;
      }
      a.updatedAt = stamp; o.status = upgrade ? 'mock-paid' : 'scheduled'; o.channel = channel; o.paidAt = stamp;
      await this.saveAccount(userId, a); await this.store.db.prepare('UPDATE billing_orders SET status=?,body=? WHERE id=?').run(o.status, JSON.stringify(o), id); await this.audit(userId, 'mock-checkout', before, { account: a, order: o }); return o;
    });
  }
  async reserve(ctx: UsageContext, model: string, snapshot?:Operation): Promise<Operation> {
    return this.store.transaction(async () => {
      if (!isAllowedModel(model)) reject('只可使用抗截斷模型；此模型不可用', 403, 'MODEL_NOT_ALLOWED');
      const a = await this.account(ctx.identity.id); await this.recover(ctx.identity.id); const p = await this.policy(), rule = p.models[model], planRule = p.plans[a.plan];
      const oldRow = await this.store.db.prepare('SELECT body FROM credit_operations WHERE id=?').get(ctx.id), old: Operation | undefined = oldRow ? JSON.parse(oldRow.body) : undefined;
      if (old && old.signature !== ctx.signature) reject('AI 請求 ID 已用於不同內容', 409, 'REQUEST_CONFLICT');
      if (old?.status === 'held') reject('此 AI 操作仍在處理，請稍候', 409, 'AI_IN_PROGRESS');
      if (old?.status === 'charged') reject('此操作已完成，請重新載入學習記錄', 409, 'AI_ALREADY_DELIVERED');
      if (!ctx.platform && (!planRule.models.includes(model) || !rule?.enabled)) reject('此套餐未開放這個模型', 403, 'MODEL_NOT_ALLOWED');
      const cost = ctx.platform ? 0 : snapshot?.cost ?? rule.credits, ops = await this.operations(ctx.identity.id, a.period), committed = ops.filter(o => o.status !== 'released' && !o.platform).reduce((sum, o) => sum + o.cost, 0);
      const totalCap = planRule.credits + Math.max(0, a.carryover ?? 0);
      if (!ctx.platform && committed + cost > totalCap) reject('AI credit 不足；請等待下期重置或選擇其他套餐', 402, 'INSUFFICIENT_CREDITS');
      const weeklyCap = typeof planRule.weeklyCredits === 'number' && planRule.weeklyCredits >= 0 ? planRule.weeklyCredits : null;
      if (!ctx.platform && weeklyCap !== null) {
        const weekCutoff = this.now().getTime() - WEEK_MS;
        const weeklyCommitted = ops.filter(o => o.status !== 'released' && !o.platform && Date.parse(o.createdAt) >= weekCutoff).reduce((sum, o) => sum + o.cost, 0);
        if (weeklyCommitted + cost > weeklyCap) reject('已達本週（7 天）免費額度上限；可稍後再試或升級 Plus 解除週限額', 402, 'WEEKLY_CREDIT_LIMIT');
      }
      const nowMs = this.now().getTime();
      const leaseMs = Math.max(DEFAULT_RESERVATION_TTL_MS, ctx.leaseMs ?? DEFAULT_RESERVATION_TTL_MS);
      const stamp = new Date(nowMs).toISOString();
      const op: Operation = { id: ctx.id, runId: ctx.runId, expiresAt: new Date(nowMs + leaseMs).toISOString(), period: a.period, status: 'held', cost, createdAt: snapshot?.createdAt ?? stamp, updatedAt: stamp, purpose: ctx.source.path, model, plan: ctx.platform ? 'Platform' : snapshot?.plan ?? a.plan, signature: ctx.signature, tokens: emptyTokens(), source: ctx.source, platform: ctx.platform };
      await this.putOperation(op, ctx.identity.id); return op;
    });
  }
  async settle(userId: string, id: string, success: boolean, result: unknown, logs: UsageLog[], reason?: string, runId?: string) {
    await this.store.transaction(async () => {
      await this.account(userId);
      const lock = this.store.db.kind === 'postgres' ? ' FOR UPDATE' : '';
      const row = await this.store.db.prepare('SELECT body FROM credit_operations WHERE id=? AND user_id=?' + lock).get(id, userId);
      if (!row) return;
      const op: Operation = JSON.parse(row.body);
      if (belongsToOtherRun(op, runId) || op.status === 'released' || op.status === 'charged' && (!success || op.result)) return;
      op.status = success ? 'charged' : 'released';
      op.updatedAt = this.now().toISOString();
      op.tokens = combinedTokens(logs);
      op.reason = reason;
      if (success) op.result = this.store.encrypt(JSON.stringify(result));
      await this.putOperation(op, userId);
    });
  }
  async log(row: UsageLog, content: string) {
    await this.store.db.prepare('INSERT INTO ai_usage_logs VALUES(?,?,?,?,?,?,?)').run(row.id, row.userId, row.operationId, row.at, row.status, JSON.stringify(row), this.store.encrypt(content.slice(0, 30000)));
    await this.prune();
  }
  private async prune() {
    await this.store.db.prepare('DELETE FROM ai_usage_logs WHERE started_at<?').run(new Date(this.now().getTime() - 30 * 86400000).toISOString());
    await this.store.db.exec('DELETE FROM ai_usage_logs WHERE id IN (SELECT id FROM ai_usage_logs ORDER BY started_at DESC,id DESC LIMIT 100000000 OFFSET 1000)');
  }
  async logs(query: URLSearchParams, exportContent = false) {
    await this.prune();
    const search = (query.get('q') ?? '').toLowerCase().slice(0, 200), status = query.get('status'), from = query.get('from'), to = query.get('to');
    if ((from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) || (to && !/^\d{4}-\d{2}-\d{2}$/.test(to))) reject('日期格式無效');
    const rows = await this.store.db.prepare(`SELECT l.body,${exportContent?'l.content,':''}o.status AS settlement,o.body AS operation FROM ai_usage_logs l LEFT JOIN credit_operations o ON o.id=l.operation_id ORDER BY l.started_at DESC,l.id DESC LIMIT 1000`).all();
    const all = rows.map(row => { const l: UsageLog = JSON.parse(row.body), op = row.operation ? JSON.parse(row.operation) : null; return { ...l, settlement: row.settlement, credit: op?.cost ?? 0, ...(exportContent ? { response: this.store.decrypt(row.content) } : {}) }; }).filter(l => (!search || `${l.name} ${l.username} ${l.model}`.toLowerCase().includes(search)) && (!status || status === 'all' || l.status === status));
    // Compare instants, so the date controls consistently use Hong Kong time.
    const filtered = all.filter(l => (!from || Date.parse(l.at) >= Date.parse(from + 'T00:00:00+08:00')) && (!to || Date.parse(l.at) < Date.parse(to + 'T00:00:00+08:00') + 86400000));
    const page = Math.max(1, Math.min(100000, Number(query.get('page')) || 1)), size = 20;
    return { total: filtered.length, page, rows: exportContent ? filtered : filtered.slice((page - 1) * size, page * size) };
  }
  async logDetail(id: string, exportContent = false) {
    await this.prune();
    const item = await this.store.db.prepare('SELECT body,content,operation_id FROM ai_usage_logs WHERE id=?').get(id);
    if (!item) reject('日誌不存在或已過保留期', 404);
    const op = await this.store.db.prepare('SELECT status,body FROM credit_operations WHERE id=?').get(item.operation_id);
    return { ...JSON.parse(item.body), settlement: op?.status, credit: op ? JSON.parse(op.body).cost : 0, ...(exportContent ? { response: this.store.decrypt(item.content) } : {}) };
  }
  async retryChat(identity: Identity, operationId: string, signal: AbortSignal, work:()=>Promise<unknown>, leaseMs?: number) {
    const row=await this.store.db.prepare('SELECT body FROM credit_operations WHERE id=? AND user_id=?').get(operationId,identity.id);
    if(!row)reject('找不到原來的聊天操作',404);
    const op:Operation=JSON.parse(row.body);
    if(!/^\/chats\/[^/]+\/messages$/.test(op.source.path)||(op.status==='held' && isReservationActive(op, this.now().getTime())))reject('原操作仍在處理，請稍候',409);
    const previous=await this.store.db.prepare('SELECT body FROM ai_usage_logs WHERE operation_id=? AND user_id=? ORDER BY started_at').all(operationId,identity.id);
    const ctx:UsageContext={billing:this,identity,id:op.id,signature:op.signature,source:op.source,modelPurpose:'chat',platform:op.platform,logs:previous.map(r=>JSON.parse(r.body)),discarded:false,completed:false,signal,leaseMs,runId:crypto.randomUUID(),deferCheckpoint:true,retry:true};
    // Paid partial deliveries remain paid once. A previously refunded operation
    // must acquire its original reservation again before any new provider call.
    ctx.op=op.status==='charged'?op:await this.reserve(ctx,op.model,op);
    await context.run(ctx, async () => {
      try {
        const result = await work();
        await finishUsage(result);
      } catch (error) {
        await this.settle(identity.id, op.id, false, null, ctx.logs, 'Retry did not deliver content', ctx.runId);
        throw error;
      } finally {
        await this.store.transaction(async () => {
          await this.account(identity.id);
          const current = await this.store.db.prepare('SELECT body FROM credit_operations WHERE id=? AND user_id=?').get(op.id, identity.id);
          if (!current) return;
          const value: Operation = JSON.parse(current.body);
          if (belongsToOtherRun(value, ctx.op?.runId)) return;
          const rows = await this.store.db.prepare('SELECT body FROM ai_usage_logs WHERE operation_id=? AND user_id=? ORDER BY started_at').all(op.id, identity.id);
          value.tokens = combinedTokens(rows.map(r => JSON.parse(r.body)));
          await this.putOperation(value, identity.id);
        });
      }
    });
  }
  async run<T = unknown>(
    identity: Identity, path: string, input: unknown, key: string, signal: AbortSignal,
    work: (send: (data: T, status?: number) => void) => Promise<void>,
    deliver: (data: T, status: number) => void, leaseMs?: number,
  ) {
    const ids = input as { requestId?: unknown; previewId?: unknown };
    const requestId = String(ids.requestId ?? ids.previewId ?? key), id = hash(identity.id + ':' + path + ':' + requestId), signature = hash(JSON.stringify(input));
    const previous = await this.store.db.prepare('SELECT body FROM credit_operations WHERE id=? AND user_id=?').get(id, identity.id);
    if (previous) {
      const op: Operation = JSON.parse(previous.body);
      if (op.status === 'held' && isReservationActive(op, this.now().getTime())) reject('此 AI 操作仍在處理，請稍候', 409, 'AI_IN_PROGRESS');
      if (op.signature !== signature) reject('AI 請求 ID 已用於不同內容', 409, 'REQUEST_CONFLICT');
      if (op.status === 'charged' && op.result) {
        const saved = JSON.parse(this.store.decrypt(op.result));
        deliver(saved.data, saved.status);
        return;
      }
    }
    const ctx: UsageContext = { billing: this, identity, id, signature, source: { path, requestId }, modelPurpose: requestModelPurpose(path, input), platform: isPlatformAiRoute(path), logs: [], discarded: false, completed: false, signal, leaseMs, runId: crypto.randomUUID() };
    await context.run(ctx, async () => {
      let response: { data: T; status: number } | undefined;
      try {
        await work((data, status = 200) => { response = { data, status }; });
        if (response) {
          await finishUsage(response, response.status);
          deliver(response.data, response.status);
        }
      } catch (error) {
        if (ctx.op && !ctx.completed) await this.settle(identity.id, id, false, null, ctx.logs, (error as Error).message, ctx.runId);
        throw error;
      }
    });
  }
}
