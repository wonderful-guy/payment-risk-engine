// Command line tools:
//   node dist/cli.js simulate [--seed 42] [--size 5000] [--rules path.json]
//   node dist/cli.js dataset  [--seed 42] [--size 5000] > transactions.jsonl
import { defaultRulesFile, loadRulesFile } from './engine/config.js';
import { generateDataset } from './sim/generator.js';
import { simulate } from './sim/simulate.js';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

const pct = (v: number | null) => (v === null ? '   -  ' : `${(v * 100).toFixed(1).padStart(5)}%`);

function main(): void {
  const command = process.argv[2];
  const seed = Number(arg('seed', '42'));
  const size = Number(arg('size', '5000'));
  if (!Number.isInteger(seed) || !Number.isInteger(size) || size < 1) throw new Error('--seed and --size must be integers');
  const dataset = generateDataset({ seed, size });

  if (command === 'dataset') {
    for (const tx of dataset) process.stdout.write(`${JSON.stringify(tx)}\n`);
    return;
  }
  if (command !== 'simulate') throw new Error('Usage: cli.js <simulate|dataset> [--seed N] [--size N] [--rules file]');

  const rulesPath = arg('rules', '');
  const rules = rulesPath ? loadRulesFile(rulesPath) : defaultRulesFile();
  const r = simulate(dataset, rules);
  const out: string[] = [];
  out.push(`Replayed ${r.events} payments (seed ${seed}), ${r.fraud} fraudulent (${pct(r.fraudRate).trim()}).`);
  out.push(`Thresholds: review >= ${r.thresholds.review}, block >= ${r.thresholds.block}. Mean rule latency ${(r.avgLatencyMs * 1000).toFixed(0)} us.`);
  out.push('');
  out.push(`Decisions: ${r.decisions.approve} approve, ${r.decisions.review} review, ${r.decisions.block} block`);
  out.push(`Flagged (review or block): precision ${pct(r.flagged.precision).trim()}, recall ${pct(r.flagged.recall).trim()}`);
  out.push(`Blocked only:              precision ${pct(r.blocked.precision).trim()}, recall ${pct(r.blocked.recall).trim()}`);
  out.push('');
  out.push('Rule                      Hits  Precision  Recall');
  for (const m of r.rules) out.push(`${m.ruleId.padEnd(24)} ${String(m.hits).padStart(5)}  ${pct(m.precision)}    ${pct(m.recall)}`);
  out.push('');
  out.push('Fraud pattern              Caught');
  for (const p of r.byPattern) out.push(`${p.pattern.padEnd(26)} ${String(p.flagged).padStart(3)} / ${String(p.total).padEnd(3)} ${pct(p.recall)}`);
  out.push('');
  out.push('Review threshold  Precision  Recall  Flagged');
  for (const t of [20, 30, 40, 50, 60, 75]) {
    const c = r.curve[t - 1]!;
    out.push(`${String(t).padStart(16)}  ${pct(c.precision)}    ${pct(c.recall)}  ${pct(c.flaggedRate)}`);
  }
  console.log(out.join('\n'));
}

try {
  main();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}
