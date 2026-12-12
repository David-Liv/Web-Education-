import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
for(const args of [['scripts/check-maths-index.mjs'],['scripts/generate-pilot-openapi.mjs'],['node_modules/typescript/bin/tsc','-b'],['node_modules/typescript/bin/tsc','-p','server/tsconfig.json'],['node_modules/vite/bin/vite.js','build','--outDir','dist-pilot']]){
 const r=spawnSync(process.execPath,args,{stdio:'inherit',env:{...process.env,VITE_API_MODE:'real'},windowsHide:true});if(r.error)throw r.error;if(r.status!==0)process.exit(r.status??1)
}

const forbidden = [
  'q-factor-1', 'c-titration-1', 'seed-evidence-', '這是本地示範回覆',
  'DB_KEY="hokse.study.v1"', 'HOKSE_ADMIN_OPERATIONS_1_1', 'dse.bigexam.hk/en/pathway/progs/jupasProg/',
];
function check(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) check(path);
    else if (name.endsWith('.js')) {
      const text = readFileSync(path, 'utf8');
      if (forbidden.some(marker => text.includes(marker))) {
        throw new Error('Private, mock or programme data found in pilot bundle: ' + name);
      }
    }
  }
}

const html = readFileSync('dist-pilot/index.html', 'utf8');
const entry = html.match(/<script\b[^>]*\bsrc=["']\/(assets\/index-[\w-]+\.js)["']/)?.[1];
if (!entry) throw new Error('Pilot entry script missing from index.html');
const script = readFileSync(join('dist-pilot', entry));
const gzipBytes = gzipSync(script).length;
const kb = bytes => (bytes / 1024).toFixed(2);
console.log(`Pilot entry JS: ${kb(script.length)} KB (${kb(gzipBytes)} KB gzip)`);
if (gzipBytes > 350 * 1024) throw new Error('Pilot entry JS exceeds the 350 KB gzip budget');
check('dist-pilot');
console.log('Pilot bundle check passed: no server question bank, mock seed or programme data.');
