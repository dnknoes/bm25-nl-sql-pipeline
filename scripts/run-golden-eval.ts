import { promises as fs } from 'fs';
import path from 'path';
import { buildOfflinePipeline } from '../src/runtime/runPipeline';

/**
 * Offline evaluation harness. Runs every golden case through the pipeline and
 * checks the outcome (sql vs reject) and, for sql cases, that the required
 * tables appear in the generated query. Exits non-zero on any failure.
 *
 *   npm run eval
 */
interface GoldenCase {
  id: string;
  userRequest: string;
  expect: 'sql' | 'reject';
  mustContainTables?: string[];
  note?: string;
}

async function main(): Promise<void> {
  const file = path.resolve(process.cwd(), 'examples', 'synthetic-queries', 'golden_cases.json');
  const cases: GoldenCase[] = JSON.parse(await fs.readFile(file, 'utf8'));
  const bot = buildOfflinePipeline();

  let passed = 0;
  const failures: string[] = [];

  for (const c of cases) {
    let actual: 'sql' | 'reject' = 'reject';
    let sql = '';
    try {
      const res = await bot.run({ userRequest: c.userRequest });
      actual = 'sql';
      sql = res.sql;
    } catch {
      actual = 'reject';
    }

    const problems: string[] = [];
    if (actual !== c.expect) problems.push(`expected ${c.expect}, got ${actual}`);
    if (actual === 'sql' && c.expect === 'sql' && c.mustContainTables) {
      for (const t of c.mustContainTables) {
        if (!new RegExp(`\\b${t}\\b`, 'i').test(sql)) problems.push(`SQL missing table ${t}`);
      }
    }

    if (problems.length === 0) {
      passed++;
      console.log(`PASS  ${c.id}  (${actual})`);
    } else {
      failures.push(`${c.id}: ${problems.join('; ')}`);
      console.log(`FAIL  ${c.id}  -> ${problems.join('; ')}`);
    }
  }

  console.log(`\n${passed}/${cases.length} passed`);
  if (failures.length) {
    console.error('\nFailures:\n' + failures.map((f) => ` - ${f}`).join('\n'));
    process.exitCode = 1;
  }
}

main();
