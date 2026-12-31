// scripts/run-all.mjs — ejecuta TODA la batería de auditorías y tests.
// Uso: node scripts/run-all.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const SUITE = [
    ['audit-registry',   'AUDIT   registro de módulos (T0.1)'],
    ['audit-modkeys',    'AUDIT   claves de modulación (T0.2/T5.3)'],
    ['audit-layers',     'AUDIT   reglas de capa (T10.4)'],
    ['chemistry-covariance', 'PR-3    química / 6 NT / desensibilización'],
    ['loop-test',        'PR-5    lazo roto: entrada ≠ efector'],
    ['propagation-test', 'PR-6    cadena de propagación'],
    ['modulation-test',  'PR-6    modulación encendida'],
    ['affective-test',   'PR-7    coreAffect / cuerpo / GABA'],
    ['experiential-rpe-test', 'PR-8    experiential / RPE / set points'],
    ['oscillation-wm-test',   'PR-9    oscilación / bump / sueño / language'],
    ['tool-autonomy-test',    'PR-10   autonomía instrumental'],
];

const rows = [];
for (const [file, label] of SUITE) {
    const p = `scripts/${file}.mjs`;
    if (!fs.existsSync(p)) { rows.push([label, 'MISSING', '']); continue; }
    let out = '';
    let ok = true;
    try {
        out = execFileSync(process.execPath, [p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 });
    } catch (e) {
        out = (e.stdout || '') + (e.stderr || '');
        ok = e.status === 0;
    }
    const verdict = out.split('\n').filter(l => /PASS|═══|verde/.test(l)).slice(-1)[0] || (ok ? 'ok' : 'fail');
    rows.push([label, ok ? 'OK' : 'FAIL', verdict.trim().slice(0, 70)]);
}

console.log('\n══════════════════════════════════════════════════════════════');
console.log('  BATERÍA COMPLETA — vb-virtualbrain');
console.log('══════════════════════════════════════════════════════════════');
for (const [label, status, verdict] of rows) {
    console.log(`${status === 'OK' ? '✅' : '❌'} ${label.padEnd(48)} ${verdict}`);
}
const fails = rows.filter(r => r[1] !== 'OK').length;
console.log('──────────────────────────────────────────────────────────────');
console.log(`  ${rows.length - fails}/${rows.length} en verde`);
process.exit(fails === 0 ? 0 : 1);
