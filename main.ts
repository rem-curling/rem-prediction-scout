// Sandbox entrypoint for predicted-predictions-week-01.
//
// The make.fun grader runs this file offline (Node 22, no network, no
// secrets). Its only job is to hand the bind receipt to the scorer:
// copy PREDICTED.json from the repository root (/bot) into /output.
// All live trading happens outside the sandbox, in node/bot.mjs.

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const sourceDir = process.env.MAKEFUN_BOT_DIR ?? (here === '/' ? '/bot' : here);
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });

try {
  copyFileSync(join(sourceDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
} catch (error) {
  console.error(`could not copy PREDICTED.json from ${sourceDir}: ${(error as Error).message}`);
  process.exit(1);
}

console.log('PREDICTED.json copied to', join(outputDir, 'PREDICTED.json'));
