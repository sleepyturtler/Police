// Runs every tests/*.test.js in its own process and prints a summary.
//   npm test                 all of them
//   npm test -- warning      only the files whose name contains "warning"
// Each test file prints "N checks passed" when it succeeds and exits non-zero (with the failing check) when it does not.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const filter = process.argv[2];
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js') && (!filter || f.includes(filter))).sort();
if (!files.length) { console.error(`No test files match "${filter}".`); process.exit(1); }

let total = 0, failed = 0; const t0 = Date.now();
console.log(`Running ${files.length} test file${files.length === 1 ? '' : 's'}\n`);
for (const f of files) {
    const start = Date.now();
    const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: 'utf8', timeout: 180_000, env: { ...process.env, DATABASE_URL: '', NODE_ENV: 'test' } });
    const out = `${r.stdout || ''}${r.stderr || ''}`, m = [...out.matchAll(/(\d+) checks passed/g)].pop(), secs = ((Date.now() - start) / 1000).toFixed(1);
    if (r.status === 0 && m) { total += Number(m[1]); console.log(`  PASS  ${f.padEnd(28)} ${m[1].padStart(3)} checks  ${secs}s`); }
    else {
        failed++; console.log(`  FAIL  ${f.padEnd(28)} ${secs}s${r.error ? '  ' + r.error.message : ''}`);
        console.log(out.split('\n').filter(l => l.trim() && !/^\s+ok\s/.test(l)).slice(-12).map(l => '        ' + l).join('\n'));
    }
}
console.log(`\n${failed ? `${failed} of ${files.length} test files FAILED` : `All ${files.length} test files passed`}: ${total} checks in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(failed ? 1 : 0);
