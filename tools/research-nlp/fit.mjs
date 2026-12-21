/**
 * Offline entry point. Use the corpus auditor's exclusion manifest before opening the train set.
 * Only hashed IDs and partition decisions cross this local pipe; nothing goes to a service.
 */
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { auditCorpus } from '../research-corpus/audit.mjs';

const { values } = parseArgs({ options: {
  csv: { type: 'string' }, output: { type: 'string' }, help: { type: 'boolean' },
} });
if (values.help || !values.csv || !values.output) {
  console.log('node tools/research-nlp/fit.mjs --csv profile/data/train.csv --output profile/research/run01');
  process.exitCode = values.help ? 0 : 2;
} else {
  const { manifest } = auditCorpus(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(values.csv)));
  const child = spawnSync(process.env.SMARK_RESEARCH_PYTHON || 'python', [
    fileURLToPath(new URL('./train_keyword_recurrence.py', import.meta.url)),
    '--csv', values.csv, '--output', values.output,
  ], { input: JSON.stringify(manifest), stdio: ['pipe','inherit','inherit'], shell: false, windowsHide: true });
  if (child.error) console.error('无法启动本地 Python，请配置 SMARK_RESEARCH_PYTHON。');
  process.exitCode = child.status ?? 1;
}
