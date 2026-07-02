/**
 * Evidence-only, non-generative summary: reports strictly what is provable from
 * the returned rows (count, column names, numeric min/max). No statistical or
 * inferential claims.
 */
export function summarize(rows: Record<string, unknown>[], sql: string): string {
  const count = rows.length;
  if (count === 0) return `0 rows returned.\n\nSQL:\n${sql}`;

  const cols = Object.keys(rows[0] || {});
  const preview = rows.slice(0, Math.min(5, count));
  const numericCols = cols.filter((c) => preview.some((r) => typeof r[c] === 'number'));

  const lines = [`${count} rows returned.`, `Columns: ${cols.join(', ')}`];
  for (const c of numericCols.slice(0, 5)) {
    const nums = rows.map((r) => r[c]).filter((v): v is number => typeof v === 'number');
    if (!nums.length) continue;
    lines.push(`Numeric range ${c}: min=${Math.min(...nums)}, max=${Math.max(...nums)}`);
  }
  lines.push('', 'SQL:', sql);
  return lines.join('\n');
}
