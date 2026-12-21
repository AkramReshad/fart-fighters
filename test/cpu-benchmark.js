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
const rexCases = [1, 2].flatMap(level => [
  { control: 'kick-30', interval: 30 },
  { control: 'kick-12', interval: 12 },
  { control: 'jab', interval: 18 },
  { control: 'sweep', interval: 36 },
  { control: 'guard' },
  { control: 'mixed' },
].map(policy => ({ fighter: 'rex', level, ...policy })));

const fixedRexCases = [30, 12].map(interval => ({ level: 1, interval }));
const titanCadenceCases = [12, 18, 24, 30, 36, 40].map(interval => ({ fighter: 'tit', level: 1, interval }));

function playerInput(sim, state, tick, { control, interval }) {
  const { B } = sim;
  if (control === 'jab') return tick % interval < 4 ? B.P : 0;
  if (control === 'sweep') return B.D | (tick % interval < 4 ? B.K : 0);
  if (control === 'guard' || control === 'mixed') {
    const toward = state.f[0].f > 0 ? B.R : B.L;
    const away = toward === B.R ? B.L : B.R;
    if (control === 'guard') return away;

    const beat = tick % 240;
    if (beat < 40) return toward;
    if (beat < 44 || (beat >= 54 && beat < 58)) return B.P;
    if (beat >= 66 && beat < 70) return B.K;
    if (beat >= 96 && beat < 100) return B.D | B.K;
    if (beat >= 132 && beat < 136) return B.S;
    if (beat >= 150 && beat < 186) return away | B.D;
    if (beat >= 190 && beat < 218) return toward;
    if (beat >= 220 && beat < 224) return B.K;
    return 0;
  }
  return tick % interval < 4 ? B.K : 0;
}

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
    const input = playerInput(sim, state, tick, config);
    const cpuInput = decide(state, 1);
    if (replay) replay.inputs.push([input, cpuInput]);
    step(sim, state, input, cpuInput, rounds);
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
  for (const [player, cpu] of inputs) {
    assert.notEqual(initial.phase, 'over', 'Replay has inputs after the match ended');
    step(sim, initial, player, cpu, observedRounds);
  }
  assert.ok(initial.phase === 'over' || inputs.length === tickLimit, 'Replay ends before the match is complete');
  assert.deepEqual(observedRounds, rounds, 'Replay round outcomes diverged');
  assert.deepEqual(sim.snapshot(initial), final, 'Replay final state diverged');
  console.log(`Verified Rex replay (seed ${config.seed}, ${outcome(initial)}, ${inputs.length} ticks).`);
}

function recordMatch(sim, create, selector) {
  const [control, level, opponentId, trial, extra] = selector.split(':');
  const policy = rexCases.find(entry => entry.control === control && String(entry.level) === level);
  const opponent = sim.CH.findIndex(fighter => fighter.id === opponentId);
  assert.ok(policy && opponent >= 0 && /^\d+$/.test(trial) && Number(trial) < trials && extra === undefined,
    '--record expects CONTROL:LEVEL:OPPONENT:TRIAL (trial 0–19)');
  const seed = Number(trial) * 1000 + opponent + 1;
  const { replay } = playMatch(sim, create, { ...policy, opponent, seed }, true);
  console.log(JSON.stringify(replay));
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

function runBenchmark(sim, create, { checkBaseline, fixedRex, policies, saveLoss }) {
  const shouldSaveLoss = saveLoss !== undefined;
  const roster = checkBaseline ? baselineOpponents : sim.CH.map(fighter => fighter.id);
  const rexIndex = sim.CH.findIndex(fighter => fighter.id === 'rex');
  if (fixedRex) assert.notEqual(rexIndex, -1, 'Fixed Rex sweep requires Rex');
  let rexLoss;
  const report = policies.map(({ expectedWins, ...policy }) => {
    const totals = { win: 0, loss: 0, draw: 0, tickLimit: 0, timedRounds: 0, ticks: 0 };
    const matchups = roster.map((id, index) => {
      const fighter = fixedRex ? id : policy.fighter;
      const opponent = fixedRex ? rexIndex : sim.CH.findIndex(fighter => fighter.id === id);
      // All players in the fixed-Rex sweep face the same seeded CPU.
      const seedOffset = fixedRex ? rexIndex : index;
      assert.notEqual(opponent, -1, `Unknown opponent: ${id}`);
      const matches = [];
      for (let trial = 0; trial < trials; trial++) {
        const config = { ...policy, fighter, opponent, seed: trial * 1000 + seedOffset + 1 };
        const { result } = playMatch(sim, create, config);
        matches.push(result);
        totals[result.outcome]++;
        totals.timedRounds += result.timedRounds;
        totals.ticks += result.ticks;
        if (shouldSaveLoss && !rexLoss && fighter === 'rex' && result.outcome === 'loss') {
          const recorded = playMatch(sim, create, config, true);
          assert.deepEqual(recorded.result, result, 'Recording changed the match result');
          rexLoss = recorded.replay;
        }
      }
      return { id, matches };
    });
    if (fixedRex) return { ...policy, opponent: 'rex', totals, players: matchups };
    return { ...policy, expectedWins, totals, opponents: matchups };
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
    'rex-controls': { type: 'boolean' },
    'fixed-rex': { type: 'boolean' },
    'titan-cadences': { type: 'boolean' },
    'save-loss': { type: 'string' },
    'source-dir': { type: 'string' },
    record: { type: 'string' },
    replay: { type: 'string' },
  },
});
const sourceDir = path.resolve(values['source-dir'] ?? path.join(__dirname, '../src'));
require(path.join(sourceDir, 'sim.js'));
const sim = globalThis.FF.sim;
const suites = {
  'check-baseline': cases,
  'rex-controls': rexCases,
  'fixed-rex': fixedRexCases,
  'titan-cadences': titanCadenceCases,
};
const selectedSuites = Object.keys(suites).filter(name => values[name]);
assert.ok(selectedSuites.length <= 1, 'Choose one benchmark suite');
const benchmarkOptions = selectedSuites.length > 0 || values['save-loss'] !== undefined;
if (values.replay !== undefined) {
  assert.ok(!benchmarkOptions && values.record === undefined, '--replay runs by itself');
  verifyReplay(sim, values.replay);
} else {
  const { create } = require(path.join(sourceDir, 'cpu.js'));
  if (values.record !== undefined) {
    assert.ok(!benchmarkOptions, '--record runs by itself');
    recordMatch(sim, create, values.record);
  } else {
    runBenchmark(sim, create, {
      checkBaseline: values['check-baseline'],
      fixedRex: values['fixed-rex'],
      policies: suites[selectedSuites[0]] ?? cases,
      saveLoss: values['save-loss'],
    });
  }
}
