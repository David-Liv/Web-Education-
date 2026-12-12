import { PG_LOCKS } from './locks.ts';
import test from 'node:test';
import ts from 'typescript';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EDITABLE_PROFILE_FIELDS } from '../src/profile-update.ts';
import { parseAiFeedback } from './quiz-contract.ts';

const serverDir = path.resolve('server');
const srcDir = path.resolve('src');
const serverImplFiles = () => fs.readdirSync(serverDir).filter(f => f.endsWith('.ts') && !f.endsWith('.check.ts'));

function walkSrcImplFiles(dir = srcDir, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSrcImplFiles(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      const rel = path.relative(srcDir, full).replace(/\\/g, '/');
      if (!rel.startsWith('api/mock')) acc.push(rel);
    }
  }
  return acc.sort();
}

interface RatchetOptions {
  root?: string;
  name: string;
  files: string[];
  countInFile: (content: string, rel: string) => number;
  baseline: Record<string, number>;
  exempt?: (rel: string) => boolean;
  defaultMax?: number;
  strictTighten?: boolean;
  remediation: string;
}

function assertRatchet({
  root = srcDir,
  name,
  files,
  countInFile,
  baseline,
  exempt,
  defaultMax = 0,
  strictTighten = true,
  remediation,
}: RatchetOptions) {
  const issues: string[] = [];
  const seen = new Set<string>();

  for (const rel of files) {
    seen.add(rel);
    if (exempt?.(rel)) continue;
    const display = path.relative(process.cwd(), path.join(root, rel)).replace(/\\/g, '/');
    const content = fs.readFileSync(path.join(root, rel), 'utf8');
    const actual = countInFile(content, rel);
    const hasLegacyCap = Object.prototype.hasOwnProperty.call(baseline, rel);
    const allowed = hasLegacyCap ? baseline[rel] : defaultMax;

    if (actual > allowed) {
      if (hasLegacyCap) {
        issues.push(
          `[老债膨胀] ${display}: 当前 ${actual} > 基线 ${allowed}。\n  修复指引: ${remediation}\n  严禁调高 ${name} 中的基线数字，请将新增逻辑移入合规适配层。`
        );
      } else {
        issues.push(
          `[新增越界] ${display}: 当前 ${actual} > 新文件上限 ${defaultMax}。\n  修复指引: ${remediation}\n  严禁将新文件塞进 ${name} 豁免表。`
        );
      }
    } else if (strictTighten && hasLegacyCap && actual < allowed) {
      const nextHint = actual <= defaultMax ? `删除 '${rel}' 条目` : `将 '${rel}' 调低为 ${actual}`;
      issues.push(
        `[棘轮可收紧] ${display} 已从基线 ${allowed} 降到 ${actual}！请在 server/architecture.check.ts 的 ${name} 中${nextHint}，永久锁住还债成果。`
      );
    }
  }

  for (const rel of Object.keys(baseline)) {
    if (!seen.has(rel)) {
      issues.push(`[棘轮可清理] ${name} 中的 ${path.relative(process.cwd(), path.join(root, rel))} 已不存在，请移除该旧基线条目。`);
    }
  }

  assert.deepEqual(issues, [], `${name} 架构护栏未通过：\n\n${issues.join('\n\n')}`);
}

test('Harness 护栏 1：studio.attempts 状态读写必须收敛在唯一 State Owner (practice-state.ts / studio-state.ts)', () => {
  const allowedOwners = new Set(['practice-state.ts', 'studio-state.ts']);
  const violations: string[] = [];
  for (const file of serverImplFiles()) {
    if (allowedOwners.has(file)) continue;
    const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
    if (/\b(?:studio\??|s)\.attempts\b/.test(content)) violations.push(file);
  }
  assert.deepEqual(
    violations,
    [],
    `以下模块越界直接操作了 .attempts，请通过 practice-state.ts 或 studio-state.ts 的深模块接口访问: ${violations.join(', ')}`
  );
});

test('Harness 护栏 2：加密 settings 表私有前缀必须由专属 Owner 封装，禁止跨模块硬编码查询', () => {
  const rules = [
    { prefix: 'chat-review:', owner: 'chat-service.ts' },
    { prefix: 'chat-review-operation:', owner: 'chat-service.ts' },
    { prefix: 'tutor-document:', owner: 'tutor-documents.ts' },
    { prefix: 'auth-mail:', owner: 'auth-mail.ts' },
    { prefix: 'forum:', owner: 'forum.ts' },
    { prefix: 'stt-service:', owner: 'stt-service.ts' },
    { prefix: 'billing-policy', owner: 'billing.ts' },
  ];
  const violations: string[] = [];
  for (const file of serverImplFiles()) {
    const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
    for (const rule of rules) {
      if (file !== rule.owner && content.includes(rule.prefix)) {
        violations.push(`${file} 越界硬编码了 ${rule.prefix}（应由 ${rule.owner} 封装）`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('Harness 护栏 3：AI 评分反馈契约 (StudyFeedback) 必须统一通过 quiz-contract.ts 的 parseAiFeedback 校验', () => {
  for (const file of ['studio.ts', 'practice-routes.ts']) {
    const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
    assert.match(content, /\bparseAiFeedback\b/, `${file} 必须调用统一的 parseAiFeedback 契约解析函数`);
  }
  assert.equal(parseAiFeedback({ verdict: 'correct', score: 90, text: 'Good work', reason: 'Matched' })?.source, 'ai');
  assert.equal(parseAiFeedback({ verdict: 'uncertain', score: 90, text: 'Mismatch', reason: 'Bad invariant' }), null);
  assert.equal(parseAiFeedback({ verdict: 'correct', score: null, text: 'Mismatch', reason: 'Bad invariant' }), null);
});

test('Harness 护栏 4：前后端共享 EDITABLE_PROFILE_FIELDS 契约，且纯领域模块不反向依赖服务端或 UI 组件', () => {
  const appContent = fs.readFileSync(path.join(serverDir, 'app.ts'), 'utf8');
  assert.match(appContent, /\bEDITABLE_PROFILE_FIELDS\b/, 'server/app.ts 必须使用共享的 EDITABLE_PROFILE_FIELDS 契约');
  assert.equal(EDITABLE_PROFILE_FIELDS.includes('name'), true);
  assert.equal((EDITABLE_PROFILE_FIELDS as readonly string[]).includes('date'), false);

  const pureDomainFiles = ['domain.ts', 'pilot-rules.ts', 'admissions.ts', 'chat-content.ts', 'chat-math.ts', 'forum-types.ts', 'calculator-types.ts', 'calculator-engine.ts', 'calculator-programs.ts', 'calculator-machine.ts'];
  for (const file of pureDomainFiles) {
    const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
    assert.doesNotMatch(content, /from\s+['"]\.\.?\/server\//, `${file} 严禁反向 import server 模块`);
    assert.doesNotMatch(content, /from\s+['"]\.\/pages\//, `${file} 严禁反向 import UI 页面组件`);
  }

  const pageFiles = fs.readdirSync(path.join(srcDir, 'pages')).filter(f => f.endsWith('.tsx'));
  for (const file of pageFiles) {
    const lines = fs.readFileSync(path.join(srcDir, 'pages', file), 'utf8').trim().split(/\r?\n/);
    const onlyReExports = lines.every(l => /^export\s+\{.*\}\s+from\s+/.test(l.trim()));
    assert.equal(onlyReExports, false, `src/pages/${file} 是纯透传浅模块 (Pass-through)，请直接从真实模块导出`);
  }
});

test('Harness 护栏 5（跨端核心纯净）：src/*.ts 非 UI 模块默认严禁依赖 DOM / React / fetch，确保未来可直接复用到桌面端与手机端', () => {
  const LEGACY_BROWSER_TS_MODULES = new Set([
    'mascot-events.ts',
    'media.ts',
    'useCalendarDrag.ts',
  ]);
  const topLevelTs = fs
    .readdirSync(srcDir)
    .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .sort();
  const browserPattern = /\b(?:window|document|navigator)\s*(?:\.|\[|\?\.)|\btypeof\s+(?:window|document|navigator)\b|\b(?:localStorage|sessionStorage|indexedDB)\b|\bfetch\s*\(|from\s+['"](?:react|react-dom|react-router-dom)\b/;
  const violations: string[] = [];

  for (const file of topLevelTs) {
    const content = fs.readFileSync(path.join(srcDir, file), 'utf8');
    const usesBrowser = browserPattern.test(content);
    if (LEGACY_BROWSER_TS_MODULES.has(file)) {
      if (!usesBrowser) {
        violations.push(
          `[棘轮可收紧] src/${file} 已不再依赖浏览器 API，请将它从 LEGACY_BROWSER_TS_MODULES 中移除！`
        );
      }
      continue;
    }
    if (usesBrowser) {
      violations.push(
        `[跨端纯净破坏] src/${file} 引入了浏览器/React 依赖。纯领域逻辑/状态机/引擎模块必须保持零 DOM、零 React 以便未来复用至桌面端与手机端；浏览器适配代码请放到 src/platform/ 或 .tsx 适配层。`
      );
    }
    if (/from\s+['"]\.\.?\/server\//.test(content) || /from\s+['"]\.\/pages\//.test(content)) {
      violations.push(
        `[依赖方向越界] src/${file} 反向依赖了 server/ 或 src/pages/，请提取纯共享契约模块。`
      );
    }
  }

  for (const file of LEGACY_BROWSER_TS_MODULES) {
    if (!topLevelTs.includes(file)) {
      violations.push(`[棘轮可清理] LEGACY_BROWSER_TS_MODULES 中的 src/${file} 已不存在，请移除。`);
    }
  }

  assert.deepEqual(violations, [], `跨端核心纯净护栏未通过：\n\n${violations.join('\n\n')}`);
});

test('Harness 护栏 6（跨端网络统一入口）：除 src/api/client.ts 外全面禁止裸 fetch() 与硬编码 /api/v1 路径', () => {
  const files = walkSrcImplFiles();
  const isNetworkGateway = (rel: string) => rel === 'api/client.ts';

  assertRatchet({
    name: 'LEGACY_RAW_FETCH_RATCHET',
    files,
    exempt: isNetworkGateway,
    countInFile: content => (content.match(/\bfetch\s*\(/g) ?? []).length,
    baseline: {},
    remediation:
      '桌面/手机打包后前端与后端不同源，且需要统一鉴权头（未来 Bearer Token）与错误拦截。请通过 src/api/client.ts 的 api() / uploadAttachment() / downloadAttachment() / fetchStaticJson() 发起请求，禁止在页面/业务模块直接写 fetch()。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_API_PATH_RATCHET',
    files,
    exempt: isNetworkGateway,
    countInFile: content => (content.match(/['"`]\/api\/v1\b/g) ?? []).length,
    baseline: {},
    remediation:
      '硬编码相对路径 "/api/v1/..." 在 Tauri/Electron/Capacitor 本地静态壳内会直接 404 且丢失凭证。请统一经由 src/api/client.ts 的 apiUrl() 拼接 VITE_API_BASE_URL。',
  });
});

test('Harness 护栏 7（跨端存储棘轮）：除 src/platform/storage.ts 外全面禁止 localStorage / sessionStorage，仅保留 media.ts 的 IndexedDB 离线演示回退', () => {
  const files = walkSrcImplFiles();

  assertRatchet({
    name: 'LEGACY_STORAGE_RATCHET',
    files,
    exempt: rel => rel === 'platform/storage.ts',
    countInFile: content => (content.match(/\b(?:localStorage|sessionStorage|indexedDB)\b/g) ?? []).length,
    baseline: {
      'media.ts': 1,
    },
    remediation:
      '原生桌面端/手机端需接入 Keychain / SecureStore / SQLite 等平台存储，不能直接散落调用浏览器 localStorage/sessionStorage/indexedDB。请改用 src/platform/storage.ts 的 persistentStorage / sessionStore（包括 keys() 前缀枚举）。',
  });
});

test('Harness 护栏 8（防 AI 屎山棘轮）：限制 useEffect 蔓延与 500 行以上巨无霸单文件', () => {
  const files = walkSrcImplFiles();

  assertRatchet({
    name: 'LEGACY_USE_EFFECT_RATCHET',
    files,
    exempt: rel => rel.startsWith('platform/'),
    defaultMax: 2,
    countInFile: content => (content.match(/\buseEffect\s*\(/g) ?? []).length,
    baseline: {
      'App.tsx': 3,
      'MascotPet.tsx': 9,
      'calculator.tsx': 5,
      'components.tsx': 3,
      'pages/Forum.tsx': 5,
      'pages/Learn.tsx': 4,
      'pages/Pilot.tsx': 3,
      'pages/PilotQuiz.tsx': 3,
      'pages/Quiz.tsx': 6,
      'pages/Studio.tsx': 4,
    },
    remediation:
      '过多 useEffect 是 AI 生成竞态 Bug 与死循环的高发区（Lauren Tan 原则：把副作用封装进底层 hook/适配器，业务页面只做声明式渲染）。新组件最多允许 2 个 useEffect，复杂副作用请封装成专用 hook 或纯状态机。',
  });

  assertRatchet({
    name: 'LEGACY_FILE_LINE_CEILING',
    files,
    exempt: rel => rel.startsWith('data/'),
    defaultMax: 500,
    strictTighten: false,
    countInFile: content => content.split(/\r?\n/).length,
    baseline: {
      'MascotPet.tsx': 800,
      'StarBean.tsx': 900,
      'TopicGuidedCourse.tsx': 950,
      'calculator-engine.ts': 1400,
      'calculator-machine.ts': 1850,
      'calculator-programs.ts': 800,
      'calculator.tsx': 1400,
      'factorisation-check.ts': 700,
      'mascot-events.ts': 550,
      'pages/Forum.tsx': 2100,
    },
    remediation:
      '单个前端文件超过 500 行会导致 AI 上下文稀释与职责混杂。请按“纯核心状态机 (.ts) + 平台适配层 (src/platform/) + 视图组件 (.tsx)”拆分为深模块。',
  });
});

test('Harness 护栏 9（跨端文件下载与路由适配护栏）', () => {
  const files = walkSrcImplFiles();

  assertRatchet({
    name: 'LEGACY_RAW_API_MEDIA_RATCHET',
    files, baseline: {}, defaultMax: 0, strictTighten: true,
    exempt: rel => rel === 'ProtectedApiImage.tsx',
    countInFile: (content, rel) => {
      if (!rel.endsWith('.tsx') || !content.includes('apiUrl')) return 0;
      let count = 0;
      walkAst(parseSource(rel, content), node => {
        if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return;
        if (!['img', 'audio', 'video'].includes(node.tagName.getText())) return;
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop) || prop.name.getText() !== 'src' || !prop.initializer) continue;
          walkAst(prop.initializer, child => {
            if (ts.isCallExpression(child) && child.expression.getText() === 'apiUrl') count++;
          });
        }
      });
      return count;
    },
    remediation: '媒体标签无法携带 Bearer 请求头，请使用 ProtectedApiImage 或通过 downloadApiBlob 获取媒体。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_MEDIA_RECORDER_RATCHET',
    files, baseline: {}, defaultMax: 0, strictTighten: true,
    exempt: rel => rel === 'platform/audio-recorder.ts',
    countInFile: content => (content.match(/\bMediaRecorder\b|\bnavigator\s*\??\.\s*mediaDevices\s*\??\.\s*getUserMedia\b/g) ?? []).length,
    remediation: '请通过 platform/audio-recorder.ts 申请麦克风权限及录音。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_WINDOW_OPEN_RATCHET',
    files, baseline: {}, defaultMax: 0, strictTighten: true,
    exempt: rel => rel === 'platform/environment.ts',
    countInFile: content => (content.match(/\bwindow\s*\??\.\s*open\s*(?:\?\.)?\s*\(/g) ?? []).length,
    remediation: '请通过 platform/environment.ts 的 openExternalUrl 打开外链。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_CLIPBOARD_RATCHET',
    files, baseline: {}, defaultMax: 0, strictTighten: true,
    exempt: rel => rel === 'platform/environment.ts',
    countInFile: content => (content.match(/\bnavigator\s*\??\.\s*clipboard\b/g) ?? []).length,
    remediation: '请通过 platform/environment.ts 的 copyText 复制文本。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_ROUTER_RATCHET',
    files,
    exempt: rel => rel === 'platform/router.tsx',
    countInFile: content => (content.match(/\b(?:BrowserRouter|HashRouter)\b/g) ?? []).length,
    baseline: {},
    remediation:
      '直接使用 BrowserRouter / HashRouter 会破坏桌面端和手机端 file:// 打包时的路由适配。请统一使用 src/platform/router.tsx 的 AppRouter。',
  });

  assertRatchet({
    name: 'LEGACY_RAW_ANCHOR_DOWNLOAD_RATCHET',
    files,
    exempt: rel => rel === 'platform/files.ts',
    countInFile: content => (content.match(/document\.createElement\(\s*['"]a['"]\s*\)/g) ?? []).length,
    baseline: {},
    remediation:
      '临时创建下载链接在 Tauri / Capacitor 原生壳中可能无法保存文件。请使用 src/platform/files.ts 的 saveBlob / saveTextFile / downloadApiFile。',
  });

  assertRatchet({
    name: 'LEGACY_DIRECT_API_HREF_RATCHET',
    files,
    countInFile: content => (content.match(/href=\{\s*[^}]*\bapiUrl\(/g) ?? []).length,
    baseline: {},
    remediation:
      '原生壳中的 <a href={apiUrl(...)}> 无法携带 Authorization: Bearer 请求头。请使用 src/platform/files.ts 的 downloadApiFile()。',
  });
});

test('Harness 护栏 10（后端锁号唯一性与论坛正白名单权限护栏）', () => {
  const ids = Object.values(PG_LOCKS);
  assert.ok(ids.every(id => Number.isSafeInteger(id) && id > 0));
  assert.equal(new Set(ids).size, ids.length);
  for (const file of serverImplFiles()) {
    if (file === 'locks.ts') continue;
    assert.doesNotMatch(fs.readFileSync(path.join(serverDir, file), 'utf8'), /\bpg_advisory_xact_lock\b/i, file);
  }
  const forum = fs.readFileSync(path.join(serverDir, 'forum.ts'), 'utf8');
  assert.match(forum, /\bforumPermissions\s*\(user\)/);
  assert.doesNotMatch(forum, /\buser\s*\.\s*role\s*[!=]==?\s*['"]student['"]/);
});

test('Harness 护栏 11（首屏轻量化与目录解耦护栏）', () => {
  assertRatchet({
    name: 'STATIC_CATALOG_IMPORT_RATCHET',
    files: walkSrcImplFiles(),
    exempt: rel => rel.startsWith('data/'),
    countInFile: content => (content.match(/from\s+['"][^'"]*data\/(?:catalog|programmes)(?:\.ts)?['"]/g) ?? []).length,
    baseline: {},
    remediation:
      '静态导入 data/catalog 或 data/programmes 会把 435 条 JUPAS 课程记录（1.37 MB）打进入口包。请导入轻量的 src/data/subjects.ts，或从 useApp() 读取运行时 catalog。',
  });
});

const implementationFiles = () => [
  ...serverImplFiles().map(file => 'server/' + file),
  ...walkSrcImplFiles().map(file => 'src/' + file),
];

function walkAst(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node);
  ts.forEachChild(node, child => walkAst(child, visit));
}

function parseSource(filePath: string, content = fs.readFileSync(filePath, 'utf8')) {
  return ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
}

function countExplicitAny(filePath: string, content?: string) {
  let count = 0;
  walkAst(parseSource(filePath, content), node => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) count++;
  });
  return count;
}

const LEGACY_AST_ANY_RATCHET: Record<string, number> = {
  'server/app.ts': 11,
  'server/auth-mail.ts': 5,
  'server/billing.ts': 3,
  'server/chat-service.ts': 3,
  'server/csv.ts': 3,
  'server/database.ts': 11,
  'server/forum-routes.ts': 1,
  'server/forum.ts': 3,
  'server/learning.ts': 3,
  'server/lesson-pdf.ts': 1,
  'server/partner-routes.ts': 1,
  'server/playbook-compiler.ts': 4,
  'server/playbook-routes.ts': 2,
  'server/practice-routes.ts': 2,
  'server/practice-state.ts': 2,
  'server/quadratic-practice.ts': 1,
  'server/quiz-contract.ts': 5,
  'server/studio.ts': 8,
  'server/tutors.ts': 1,
  'src/api/client.ts': 1,
  'src/pages/Billing.tsx': 2,
  'src/pages/Calendar.tsx': 1,
  'src/pages/Developer.tsx': 5,
  'src/pages/Pilot.tsx': 2,
  'src/pages/PilotQuiz.tsx': 4,
  'src/state.tsx': 1,
  'src/tutors.ts': 2,
};

test('Harness 护栏 12（TypeScript AST 显式 any 棘轮）', () => {
  assertRatchet({
    name: 'LEGACY_AST_ANY_RATCHET',
    root: process.cwd(),
    files: implementationFiles(),
    defaultMax: 0,
    strictTighten: true,
    baseline: LEGACY_AST_ANY_RATCHET,
    countInFile: (content, rel) => countExplicitAny(rel, content),
    remediation: '为输入声明类型，或以 unknown 接收并在使用前缩窄类型。',
  });
});

const LEGACY_LONG_LINE_RATCHET: Record<string, number> = {
  'server/app.ts': 39,
  'server/billing-routes.ts': 2,
  'server/billing.ts': 10,
  'server/chat-review.ts': 1,
  'server/chat-service.ts': 19,
  'server/cloud-data.ts': 3,
  'server/content.ts': 9,
  'server/csv.ts': 2,
  'server/learning.ts': 6,
  'server/lesson-pdf.ts': 13,
  'server/main.ts': 1,
  'server/models.ts': 4,
  'server/planner.ts': 6,
  'server/playbook-compiler.ts': 1,
  'server/practice-routes.ts': 4,
  'server/practice-state.ts': 6,
  'server/quadratic-practice.ts': 6,
  'server/quiz-contract.ts': 2,
  'server/store.ts': 11,
  'server/studio-state.ts': 9,
  'server/studio.ts': 16,
  'server/tutors.ts': 9,
  'src/App.tsx': 8,
  'src/ChatContent.tsx': 2,
  'src/ChatVisual.tsx': 15,
  'src/LearningPractice.tsx': 5,
  'src/Sidebar.tsx': 3,
  'src/TutorControls.tsx': 5,
  'src/api/client.ts': 2,
  'src/billing-types.ts': 2,
  'src/chat-content.ts': 2,
  'src/components.tsx': 10,
  'src/domain.ts': 15,
  'src/i18n-catalog.ts': 3,
  'src/media.ts': 2,
  'src/pages/Billing.tsx': 16,
  'src/pages/Calendar.tsx': 6,
  'src/pages/DailyReview.tsx': 9,
  'src/pages/Developer.tsx': 7,
  'src/pages/GoalSettings.tsx': 6,
  'src/pages/Learn.tsx': 10,
  'src/pages/Library.tsx': 6,
  'src/pages/MathsIndex.tsx': 10,
  'src/pages/ModelService.tsx': 7,
  'src/pages/Pilot.tsx': 11,
  'src/pages/PilotQuiz.tsx': 7,
  'src/pages/Quiz.tsx': 4,
  'src/pages/Studio.tsx': 9,
  'src/pages/StudyWidgets.tsx': 3,
  'src/pages/Subjects.tsx': 3,
  'src/pages/UniversityGoals.tsx': 22,
  'src/pilot-rules.ts': 4,
  'src/state.tsx': 6,
  'src/studio-types.ts': 3,
  'src/tutors.ts': 3,
  'src/types.ts': 8,
};

function checkStudentStateOwner(file: string) {
  const source = parseSource(path.join(serverDir, file));
  const imported = source.statements.some(statement => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== './student-state.ts' || statement.importClause?.isTypeOnly) return false;
    const bindings = statement.importClause?.namedBindings;
    return bindings && ts.isNamedImports(bindings) && bindings.elements.some(specifier =>
      !specifier.isTypeOnly && (specifier.propertyName ?? specifier.name).text === 'mutateStudentState' &&
      specifier.name.text === 'mutateStudentState');
  });
  let used = false;
  walkAst(source, node => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'mutateStudentState') used = true;
  });
  assert.ok(imported && used, file + ' 必须使用 ./student-state.ts 的 mutateStudentState');
}

function checkAppTransactions() {
  const source = parseSource(path.join(serverDir, 'app.ts'));
  let loader: ts.ArrowFunction | undefined;
  let loads = 0;
  walkAst(source, node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'getPacks' &&
        node.initializer && ts.isArrowFunction(node.initializer)) loader = node.initializer;
    if (!ts.isCallExpression(node)) return;
    const callee = node.expression;
    if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression) || callee.expression.text !== 'store') return;
    if (callee.name.text === 'latestPacks') {
      loads++;
      assert.ok(loader && node.pos >= loader.pos && node.end <= loader.end, 'store.latestPacks() 只能在按需加载的 getPacks 内调用');
    }
    if (callee.name.text !== 'contentTransaction') return;
    const callback = node.arguments[0];
    assert.ok(callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)), '内容事务必须使用可检查的内联回调');
    walkAst(callback, child => {
      if (!ts.isCallExpression(child)) return;
      const target = child.expression;
      const send = ts.isIdentifier(target) && target.text === 'send';
      const response = ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression) &&
        target.expression.text === 'res' && ['writeHead', 'write', 'end'].includes(target.name.text);
      assert.ok(!send && !response, '必须等 contentTransaction 提交后再发送 HTTP 响应');
    });
  });
  assert.equal(loads, 1, '发布内容包必须统一通过 getPacks 按需加载');
}

test('Harness 护栏 13（横向超长行棘轮 + 后端事务与状态归属护栏）', () => {
  assertRatchet({
    name: 'LEGACY_LONG_LINE_RATCHET',
    root: process.cwd(),
    files: implementationFiles(),
    exempt: rel => rel.startsWith('src/data/'),
    defaultMax: 0,
    strictTighten: true,
    baseline: LEGACY_LONG_LINE_RATCHET,
    countInFile: content => content.split(/\r?\n/).filter(line => line.length > 300).length,
    remediation: '拆分超过 300 字符的行，保持逻辑清晰可读。',
  });
  for (const file of ['app.ts', 'practice-routes.ts', 'studio.ts']) checkStudentStateOwner(file);
  checkAppTransactions();
});
