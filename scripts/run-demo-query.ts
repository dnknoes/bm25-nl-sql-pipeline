import { buildOfflinePipeline } from '../src/runtime/runPipeline';

/**
 * CLI demo. Runs one natural-language question through the fully offline
 * pipeline (mock LLM + mock DB + synthetic fixtures) and prints every stage.
 *
 *   npm run demo -- "Which support teams resolved the most tickets this month"
 */
async function main(): Promise<void> {
  const question =
    process.argv.slice(2).join(' ').trim() ||
    'Show open high-priority tickets created in the last 7 days';

  const bot = buildOfflinePipeline();
  console.log(`\nQuestion: ${question}\n`);

  try {
    const res = await bot.run({ userRequest: question });
    console.log('--- PLAN ---');
    console.log(JSON.stringify(res.plan, null, 2));
    console.log('\n--- SQL ---');
    console.log(res.sql);
    if (res.explain) console.log(`\n--- EXPLAIN --- estimatedRows=${res.explain.estimatedRows}`);
    console.log('\n--- SUMMARY ---');
    console.log(res.summary);
    console.log('\n--- ROWS ---');
    console.table(res.rows);
    console.log('\n--- CSV ---');
    console.log(res.csv);
  } catch (err) {
    // A rejection (e.g. a write request) is a correct, safe outcome.
    console.error(`\n[REJECTED] ${(err as Error).message}`);
  }
}

main();
