#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { BROWSER_RUNTIME_MODULES, PHASES, REPO_ROOT } = require('./lib/harness.js');

const args = process.argv.slice(2);
const tiers = ['1', '2', '3', '4', '5'];
let tier = 'all';
let phase = process.env.FF_E2E_PHASE || 'all';
let listOnly = false;

for (const arg of args) {
  if (arg.startsWith('--tier=')) {
    tier = arg.slice('--tier='.length);
  } else if (arg.startsWith('--phase=')) {
    phase = arg.slice('--phase='.length);
  } else if (arg === '--list') {
    listOnly = true;
  } else {
    console.error(`Unknown argument: ${arg}`);
    console.error('Usage: node test/e2e/run.js [--tier=' + tiers.join('|') + '|all] [--phase=baseline|A|B|C|D|all] [--list]');
    process.exit(2);
  }
}

if (tier !== 'all' && !tiers.includes(tier)) {
  console.error(`Invalid --tier="${tier}". Expected ${tiers.join(', ')}, or all.`);
  process.exit(2);
}
if (!Object.hasOwn(PHASES, phase)) {
  console.error(`Invalid --phase="${phase}". Expected baseline, A, B, C, D, or all.`);
  process.exit(2);
}

const tier5Active = PHASES[phase] >= PHASES.D;
if (tier === '5' && !tier5Active) {
  console.error(`Tier 5 requires --phase=D or --phase=all (got --phase=${phase}).`);
  process.exit(2);
}

const tiersToRun = tier === 'all' ? tiers.filter(t => t !== '5' || tier5Active) : [tier];
const testFiles = [];
for (const t of tiersToRun) {
  const dir = path.join(__dirname, `tier${t}`);
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.test.js'))
    .sort()
    .map(f => path.join(dir, f));
  testFiles.push(...files);
}

if (!testFiles.length) {
  console.error('No E2E test files found.');
  process.exit(1);
}

if (listOnly) {
  console.log(`tier=${tier} phase=${phase}`);
  for (const f of testFiles) console.log(path.relative(REPO_ROOT, f));
  process.exit(0);
}

const nodePathParts = [BROWSER_RUNTIME_MODULES];
if (process.env.NODE_PATH) nodePathParts.push(process.env.NODE_PATH);

const res = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=3', ...testFiles],
  {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      FF_E2E_PHASE: phase,
      NODE_PATH: nodePathParts.join(path.delimiter)
    }
  }
);

process.exit(res.status ?? 1);
