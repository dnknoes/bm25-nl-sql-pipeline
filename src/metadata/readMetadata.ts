import { promises as fs } from 'fs';
import path from 'path';
import type { DataDictionary } from '../types';

/**
 * Load a data dictionary from three JSON files (tables/columns/relationships)
 * in a directory. In a real deployment these are generated from an
 * INFORMATION_SCHEMA sync; here they are synthetic fixtures.
 */
export async function readMetadata(metadataDir: string): Promise<DataDictionary> {
  const rd = async <T>(file: string): Promise<T> =>
    JSON.parse(await fs.readFile(path.join(metadataDir, file), 'utf8')) as T;
  const [tables, columns, relationships] = await Promise.all([
    rd<DataDictionary['tables']>('tables.json'),
    rd<DataDictionary['columns']>('columns.json'),
    rd<DataDictionary['relationships']>('relationships.json'),
  ]);
  return { tables, columns, relationships };
}
