// Turns pilot/pilot-sheet.csv (filled by hand after real checks) into the numbers the assignment asks for.
//   node scripts/pilot-report.mjs [monthly_tool_spend_usd]
import fs from 'node:fs';
const spend = Number(process.argv[2] || 0);
const [head, ...lines] = fs.readFileSync('pilot/pilot-sheet.csv', 'utf8').trim().split('\n');
const rows = lines.map((l) => l.split(',')).filter((r) => r[3]);
const col = (n) => head.split(',').indexOf(n);
const done = rows.filter((r) => r[col('smtp_result')] || r[col('mx_ok')]);
const valid = rows.filter((r) => /^(valid|250|accept)/i.test(r[col('smtp_result')] || ''));
const bounced = rows.filter((r) => /^y/i.test(r[col('test_bounce(y/n)')] || ''));
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : 'n/a');
console.log(`rows ${rows.length} · checked ${done.length} · valid ${valid.length} (${pct(valid.length, done.length)}) · bounced in test ${bounced.length}`);
if (spend && valid.length) console.log(`cost per valid address: $${(spend / valid.length).toFixed(2)} → per 1,000: $${((spend / valid.length) * 1000).toFixed(0)}`);
