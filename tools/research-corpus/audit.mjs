/** Local-only, dependency-free document partition for the unlabelled course corpus. */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseCsv } from '../lib/csv.mjs';

export const SPLIT_VERSION = 'smark-ds-v1';
const schema = ['案件A', '案件B', '案件C'];
const hash = s => createHash('sha256').update(s, 'utf8').digest('hex');
// Canonical form identifies duplicate documents; it must NEVER be used for annotation offsets.
export const normalizeDocument = s => s.normalize('NFKC').replace(/[\p{White_Space}\u001c-\u001f]+/gu, ' ').trim();
export const docKey = s => hash(`${SPLIT_VERSION}\0${normalizeDocument(s)}`);
// Conservative *candidate* rule, not a reliable way to identify the same court case.
// Quarantine an entire cross-partition cluster; changing numbers can change a case materially.
export function quarantineKeys(texts) {
  const folded = new Map(), keys = new Set();
  for (const text of texts) {
    const id = docKey(text);
    if (keys.has(id)) continue; keys.add(id);
    const signature = hash(normalizeDocument(text).replace(/[\p{N}\p{P}\p{White_Space}]/gu,''));
    if (!folded.has(signature)) folded.set(signature, []);
    folded.get(signature).push(id);
  }
  const excluded = new Set(); let clusters = 0;
  for (const group of folded.values()) {
    if (group.length > 1 && new Set(group.map(splitForKey)).size > 1) {
      clusters++; for (const key of group) excluded.add(key);
    }
  }
  return {excluded, clusters};
}
export function splitForKey(key) {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid document digest');
  const n = BigInt(`0x${key.slice(0, 16)}`) % 100n;
  return n < 70n ? 'train' : n < 85n ? 'dev' : 'test';
}

export function auditCorpus(csv) {
  const [header, ...rows] = parseCsv(csv.replace(/^\uFEFF/u, ''));
  if (header?.length !== schema.length || header.some((k,i) => k !== schema[i])) throw new Error('Expected three document columns: 案件A, 案件B, 案件C');
  const docs = new Map(), rawKeys = new Map(), triples = new Set();
  const documentSplit = { train: 0, dev: 0, test: 0 }, withinSplitRows = { ...documentSplit };
  let duplicates = 0, repeatedWithinRow = 0, crossSplitRows = 0;
  for (const [i,row] of rows.entries()) {
    if (row.length !== 3 || row.some(s => !normalizeDocument(s))) throw new Error(`Empty document or invalid width in record ${i+1}`);
    const keys = row.map(s => {
      let key = rawKeys.get(s);
      if (!key) { key = docKey(s); rawKeys.set(s, key); }
      if (!docs.has(key)) { const split = splitForKey(key); docs.set(key, split); documentSplit[split]++; }
      return key;
    });
    const triplet = keys.join(':'); if (triples.has(triplet)) duplicates++; triples.add(triplet);
    if (new Set(keys).size < 3) repeatedWithinRow++;
    const parts = new Set(keys.map(k => docs.get(k)));
    if (parts.size === 1) withinSplitRows[parts.values().next().value]++; else crossSplitRows++;
  }
  if (!rows.length) throw new Error('Empty corpus');
  const {excluded, clusters} = quarantineKeys(rawKeys.keys());
  const eligibleDocumentSplit = { ...documentSplit };
  for (const id of excluded) eligibleDocumentSplit[docs.get(id)]--;
  const documents = [...docs.keys()].sort().map(id => ({id, split: docs.get(id), eligible: !excluded.has(id)}));
  return {
    summary: { schemaVersion: 1, splitVersion: SPLIT_VERSION, rows: rows.length, occurrences: rows.length*3,
      uniqueRawDocuments: rawKeys.size, uniqueDocuments: docs.size, duplicateTripletRows: duplicates,
      repeatedWithinRow, documentSplit, withinSplitRows, crossSplitRows, eligibleDocumentSplit,
      quarantinedDocuments: excluded.size, crossSplitTemplateGroups: clusters, hasExplicitGoldColumns: false },
    manifest: { splitVersion: SPLIT_VERSION, unit: 'unique-document', documents },
  };
}

const root = fileURLToPath(new URL('../../', import.meta.url));
export async function run(argv) {
  if (!argv[0] || argv.length > 2 || (argv[1] && argv[1] !== '--write-manifest')) throw new Error('Usage: node tools/research-corpus/audit.mjs <train.csv> [--write-manifest]');
  const bytes = await readFile(resolve(argv[0]));
  const {summary, manifest} = auditCorpus(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
  if (argv[1]) {
    // Fixed location is explicitly ignored by this repository. Do not follow a redirected parent.
    const realRoot = await realpath(root); let dir = realRoot;
    for (const child of ['profile', 'research', 'corpus']) {
      dir = join(dir, child); await mkdir(dir, {recursive:true});
      if (await realpath(dir) !== dir) throw new Error('Refusing redirected private output directory');
    }
    // A fresh run directory avoids overwrite or following a preexisting file/symlink.
    const run = await mkdtemp(join(dir, 'split-'));
    await writeFile(join(run, 'manifest.json'), JSON.stringify(manifest), {flag:'wx',mode:0o600});
    await writeFile(join(run, 'summary.json'), JSON.stringify(summary, null, 2)+'\n', {flag:'wx',mode:0o600});
    process.stderr.write(`Local manifest: profile/research/corpus/${run.slice(dir.length+1)}/manifest.json\n`);
  }
  return summary;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { console.log(JSON.stringify(await run(process.argv.slice(2)), null, 2)); }
  catch (err) { console.error(err.message); process.exitCode=1; }
}
