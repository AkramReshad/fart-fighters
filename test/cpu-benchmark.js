const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');

const stage = 0;
const trials = 20;
const tickLimit = 100_000;
const baselineOpponents = [
  'rex', 'gas', 'vip', 'kir', 'tit', 'wiz', 'hip', 'bee', 'bot', 'pep', 'pin', 'bri', 'sku', 'hon', 'mag',
];
const cases = [
  { fighter: 'rex', level: 1, interval: 30, expectedWins: 295 },
  { fighter: 'tit', level: 1, interval: 30, expectedWins: 300 },
  { fighter: 'rex', level: 2, interval: 30, expectedWins: 109 },
  { fighter: 'tit', level: 2, interval: 30, expectedWins: 269 },
  { fighter: 'rex', level: 2, interval: 12, expectedWins: 232 },
  { fighter: 'tit', level: 2, interval: 12, expectedWins: 300 },
];

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

function step(sim, state, player, cpu, rounds) {
  sim.step(state, player, cpu);
  for (const event of state.ev) {
    if (event.k === 'ko') {
      rounds.push({ round: state.round, tick: state.frame, winner: event.w, end: event.how });
    }
  }
  state.ev.length = 0;
}

function outcome(state) {
  if (state.phase !== 'over') return 'tickLimit';
  if (state.win === 0) return 'win';
  if (state.win === 1) return 'loss';
  return 'draw';
}

function playMatch(sim, create, config, capture = false) {
  const player = sim.CH.findIndex(fighter => fighter.id === config.fighter);
  assert.notEqual(player, -1, `Unknown fighter: ${config.fighter}`);
  const state = sim.newMatch(player, config.opponent, stage);
  const decide = create(config.level, seededRandom(config.seed));
  const rounds = [];
  const replay = capture ? { config, initial: sim.snapshot(state), inputs: [], rounds } : null;
  for (let tick = 0; tick < tickLimit && state.phase !== 'over'; tick++) {
    const playerInput = tick % config.interval < 4 ? sim.B.K : 0;
    const cpuInput = decide(state, 1);
    if (replay) replay.inputs.push([playerInput, cpuInput]);
    step(sim, state, playerInput, cpuInput, rounds);
  }
  const result = {
    seed: config.seed,
    outcome: outcome(state),
    ticks: state.frame,
    timedRounds: rounds.filter(round => round.end === 'time').length,
  };
  if (replay) replay.final = sim.snapshot(state);
  return { result, replay };
}

function verifyReplay(sim, replayPath) {
  const { config, initial, inputs, rounds, final } = JSON.parse(fs.readFileSync(replayPath, 'utf8'));
  assert.equal(config.fighter, 'rex');
  assert.equal(sim.CH[initial.f[0].ch].id, 'rex');
  assert.ok(Array.isArray(inputs) && inputs.length <= tickLimit, 'Invalid replay input count');
  const observedRounds = [];
  for (const [player, cpu] of inputs) step(sim, initial, player, cpu, observedRounds);
  assert.equal(outcome(initial), 'loss');
  assert.deepEqual(observedRounds, rounds, 'Replay round outcomes diverged');
  assert.deepEqual(sim.snapshot(initial), final, 'Replay final state diverged');
  console.log(`Verified Rex loss replay (seed ${config.seed}, ${inputs.length} ticks).`);
}

function saveReplay(replayPath, replay) {
  const destination = path.resolve(replayPath);
  const tempDir = fs.mkdtempSync(path.join(path.dirname(destination), '.cpu-replay-'));
  try {
    const temporary = path.join(tempDir, 'replay.json');
    fs.writeFileSync(temporary, JSON.stringify(replay) + '\n');
    fs.linkSync(temporary, destination);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function runBenchmark(sim, create, { checkBaseline, saveLoss }) {
  const shouldSaveLoss = saveLoss !== undefined;
  const opponentIds = checkBaseline ? baselineOpponents : sim.CH.map(fighter => fighter.id);
  let rexLoss;
  const report = cases.map(({ expectedWins, ...policy }) => {
    const totals = { win: 0, loss: 0, draw: 0, tickLimit: 0, timedRounds: 0, ticks: 0 };
    const opponents = opponentIds.map((id, index) => {
      const opponent = sim.CH.findIndex(fighter => fighter.id === id);
      assert.notEqual(opponent, -1, `Unknown opponent: ${id}`);
      const matches = [];
      for (let trial = 0; trial < trials; trial++) {
        const config = { ...policy, opponent, seed: trial * 1000 + index + 1 };
        const { result } = playMatch(sim, create, config);
        matches.push(result);
        totals[result.outcome]++;
        totals.timedRounds += result.timedRounds;
        totals.ticks += result.ticks;
        if (shouldSaveLoss && !rexLoss && policy.fighter === 'rex' && result.outcome === 'loss') {
          const recorded = playMatch(sim, create, config, true);
          assert.deepEqual(recorded.result, result, 'Recording changed the match result');
          rexLoss = recorded.replay;
        }
      }
      return { id, matches };
    });
    return { ...policy, expectedWins, totals, opponents };
  });
  console.log(JSON.stringify(report));

  if (checkBaseline) {
    for (const { fighter, level, interval, expectedWins, totals } of report) {
      const label = `${fighter}, CPU level ${level}, kick every ${interval} ticks`;
      assert.deepEqual(
        [totals.win, totals.loss, totals.draw, totals.tickLimit, totals.timedRounds],
        [expectedWins, trials * baselineOpponents.length - expectedWins, 0, 0, 0],
        label,
      );
    }
  }
  if (shouldSaveLoss) {
    assert.ok(rexLoss, 'No Rex loss available to save');
    saveReplay(saveLoss, rexLoss);
  }
}

const { values } = parseArgs({
  options: {
    'check-baseline': { type: 'boolean' },
    'save-loss': { type: 'string' },
    'source-dir': { type: 'string' },
    replay: { type: 'string' },
  },
});
const sourceDir = path.resolve(values['source-dir'] ?? path.join(__dirname, '../src'));
require(path.join(sourceDir, 'sim.js'));
const sim = globalThis.FF.sim;
if (values.replay !== undefined) {
  assert.ok(!values['check-baseline'] && values['save-loss'] === undefined,
    '--replay cannot be combined with benchmark options');
  verifyReplay(sim, values.replay);
} else {
  const { create } = require(path.join(sourceDir, 'cpu.js'));
  runBenchmark(sim, create, { checkBaseline: values['check-baseline'], saveLoss: values['save-loss'] });
}
