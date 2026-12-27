import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const MODEL = 'manifests/models/mbi04-decay.v1.json';
const RECEIPT = 'evidence/monetabench/mbi04-decay-reference.v1.json';
const RUNNER = 'lab/benchmarks/mbi04/run_decay_reference.py';
const SCOPE = 'OFFLINE_REFERENCE_ONLY';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readBytes = (path) => readFileSync(new URL('../' + path, import.meta.url));
const solver = {
  library: 'scipy', function: 'integrate.solve_ivp', method: 'RK45', rtol: 1e-10, atol: 1e-12
};
const controls = [
  ['zero-half-life', 'INVALID_HALF_LIFE'],
  ['negative-half-life', 'INVALID_HALF_LIFE'],
  ['nan-half-life', 'INVALID_HALF_LIFE'],
  ['infinite-half-life', 'INVALID_HALF_LIFE'],
  ['boolean-half-life', 'INVALID_HALF_LIFE'],
  ['string-half-life', 'INVALID_HALF_LIFE'],
  ['wrong-unit', 'INVALID_UNIT'],
  ['outside-reference-bound', 'REFERENCE_RESOURCE_BOUND'],
  ['above-reference-bound', 'REFERENCE_RESOURCE_BOUND'],
  ['overwrite-baseline', 'UNPINNED_SCENARIO'],
  ['wrong-parent', 'UNPINNED_SCENARIO'],
  ['empirical-claim', 'UNPINNED_SCENARIO'],
].map(([key, code]) => ({ case: key, status: 'REFUSED', code, solverCalls: 0 }));

function verifySemantics(task, model, receipt) {
  const oracle = task.oracle;
  // This is an independent analytic oracle, not execution of the numerical solver.
  assert.equal(oracle.formula, 'x(t)=x0*2^(-t/T)');
  assert.equal(oracle.initial, 8);
  assert.equal(oracle.baselineHalfLife, 1);
  assert.equal(oracle.counterfactualHalfLife, 2);
  assert.equal(oracle.timeUnit, 's');
  assert.equal(oracle.stateUnit, 'arbitrary units');
  assert.equal(oracle.absoluteTolerance, 1e-6);
  assert.deepEqual(oracle.times, [0, 1, 2]);
  assert.deepEqual(oracle.baseline, [8, 4, 2]);
  assert.deepEqual(oracle.counterfactual, [8, 5.656854249492381, 4]);
  assert.equal(oracle.counterfactualAt2, 4);
  assert.equal(oracle.invalidParameter, 'REFUSED');
  for (const [halfLife, values] of [[1, oracle.baseline], [2, oracle.counterfactual]]) {
    for (const [index, time] of oracle.times.entries()) {
      assert.ok(Math.abs(values[index] - oracle.initial * 2 ** (-time / halfLife)) <= 1e-12);
    }
  }
  const ref = task.modelArtifact;
  assert.equal(ref.modelId, 'monetabench.analytic-decay');
  assert.equal(ref.modelVersion, '1.0.0');
  assert.equal(model.schemaVersion, 1);
  assert.equal(model.modelId, ref.modelId);
  assert.equal(model.modelVersion, ref.modelVersion);
  assert.equal(model.taskId, task.id);
  assert.equal(model.partition, 'PUBLIC_DEVELOPMENT_CALIBRATION');
  assert.equal(model.classification, 'REFERENCE_MODEL_ONLY');
  assert.equal(model.equation, 'dx/dt=-(ln(2)/T)*x');
  assert.equal(model.analyticSolution, oracle.formula);
  assert.deepEqual(model.assumptions, [
    'One scalar state with constant positive half-life throughout each scenario.',
    'No external forcing, stochastic process, observation noise or empirical fit.',
    'Intervention changes only the half-life parameter at the initial time; it is a model-conditioned counterfactual, not identified empirical causality.',
  ]);
  assert.deepEqual(model.state, { symbol: 'x', unit: oracle.stateUnit, initial: oracle.initial });
  assert.deepEqual(model.time, { unit: oracle.timeUnit, samples: oracle.times });
  assert.deepEqual(model.parameter, {
    symbol: 'T', name: 'half-life', unit: 's', mathematicalDomain: 'finite and strictly positive',
    referenceExecutionBounds: { minInclusive: 0.25, maxInclusive: 8 },
  });
  assert.deepEqual(model.scenarios, [
    { key: 'baseline', parent: null, halfLife: 1, halfLifeUnit: 's', epistemicStatus: 'MODEL_CONDITIONAL' },
    { key: 'slower-decay', parent: 'baseline', halfLife: 2, halfLifeUnit: 's', epistemicStatus: 'COUNTERFACTUAL_MODEL_CONDITIONAL' },
  ]);
  assert.deepEqual(model.solverReference, solver);
  assert.deepEqual(model.qualification, {
    scope: SCOPE, productMachinePath: 'NOT_RUN', humanComprehension: 'NOT_RUN', physicalDevice: 'NOT_RUN'
  });

  assert.equal(receipt.schemaVersion, 1);
  assert.equal(receipt.taskId, task.id);
  assert.equal(receipt.evidenceClass, SCOPE);
  assert.deepEqual(receipt.modelArtifact, ref);
  assert.deepEqual(receipt.solver, solver);
  assert.equal(receipt.absoluteTolerance, oracle.absoluteTolerance);
  for (const key of ['python', 'scipy', 'numpy', 'system', 'machine']) {
    assert.equal(typeof receipt.environment[key], 'string');
    assert.ok(receipt.environment[key].length > 0);
  }
  const scenarioId = (key) => 'sha256:' + sha(ref.sha256 + '\0' + key);
  const baselineId = scenarioId('baseline');
  const counterfactualId = scenarioId('slower-decay');
  assert.notEqual(baselineId, counterfactualId);
  for (const [result, scenario, values, parent] of [
    [receipt.baseline, model.scenarios[0], oracle.baseline, null],
    [receipt.counterfactual, model.scenarios[1], oracle.counterfactual, baselineId],
    [receipt.restoredBaseline, model.scenarios[0], oracle.baseline, null],
  ]) {
    assert.deepEqual(result.scenario, scenario);
    assert.equal(result.scenarioId, scenarioId(scenario.key));
    assert.equal(result.parentScenarioId, parent);
    assert.deepEqual(result.times, oracle.times);
    assert.equal(result.status, 'PASS_REFERENCE');
    assert.equal(result.values.length, values.length);
    assert.ok(result.values.every((value) => Number.isFinite(value) && value >= 0));
    const maxError = Math.max(...result.values.map((value, index) => Math.abs(value - values[index])));
    assert.equal(result.maxAbsoluteError, maxError);
    assert.ok(maxError <= oracle.absoluteTolerance);
    assert.ok(Number.isSafeInteger(result.nfev) && result.nfev > 0);
  }
  assert.deepEqual(receipt.restoredBaseline, receipt.baseline);
  assert.equal(receipt.at2Delta, receipt.counterfactual.values.at(-1) - receipt.baseline.values.at(-1));
  assert.ok(Math.abs(receipt.at2Delta - 2) <= oracle.absoluteTolerance);
  assert.deepEqual(receipt.controls, controls);
  assert.equal(receipt.solverCalls, 3);
  assert.equal(receipt.productMachinePath, 'NOT_RUN');
  assert.equal(receipt.humanComprehension, 'NOT_RUN');
  assert.equal(receipt.physicalDevice, 'NOT_RUN');
  assert.equal(receipt.empiricalCausality, 'NOT_CLAIMED');
}

/** CI validates the recorded reference's identity and independent oracle, not a claim of a fresh SciPy run. */
export function validateDecayControl(task) {
  const ref = task.modelArtifact;
  const evidence = task.referenceEvidence;
  assert.equal(ref.path, MODEL);
  assert.equal(ref.scope, SCOPE);
  assert.equal(evidence.path, RECEIPT);
  assert.equal(evidence.scope, SCOPE);
  const modelBytes = readBytes(MODEL);
  const receiptBytes = readBytes(RECEIPT);
  assert.equal(ref.sha256, sha(modelBytes));
  assert.equal(evidence.sha256, sha(receiptBytes));
  const model = JSON.parse(modelBytes);
  const receipt = JSON.parse(receiptBytes);
  assert.equal(receipt.runner.path, RUNNER);
  assert.equal(receipt.runner.sha256, sha(readBytes(RUNNER)));
  verifySemantics(task, model, receipt);
  return { model, receipt };
}

export function testDecayReferenceRejections(task) {
  const { model, receipt } = validateDecayControl(task);
  const mutations = [
    (m, r) => { m.scenarios[0].halfLife = 0; },
    (m, r) => { m.scenarios[1].halfLifeUnit = 'ms'; },
    (m, r) => { m.equation = 'dx/dt=+(ln(2)/T)*x'; },
    (m, r) => { delete m.assumptions; },
    (m, r) => { m.assumptions[2] = 'empirical causality proved'; },
    (m, r) => { m.qualification.productMachinePath = 'PASS'; },
    (m, r) => { r.counterfactual.values[2] = 2; },
    (m, r) => { r.baseline.maxAbsoluteError = 0; },
    (m, r) => { r.counterfactual.parentScenarioId = null; },
    (m, r) => { r.counterfactual.scenarioId = r.baseline.scenarioId; },
    (m, r) => { r.restoredBaseline.values[2] += 1e-9; },
    (m, r) => { r.controls[0].solverCalls = 1; },
    (m, r) => { r.controls.pop(); },
    (m, r) => { r.absoluteTolerance = 10; },
    (m, r) => { r.empiricalCausality = 'PROVED'; },
    (m, r) => { r.physicalDevice = 'PASS'; },
  ];
  for (const mutate of mutations) {
    const m = structuredClone(model), r = structuredClone(receipt);
    mutate(m, r);
    assert.throws(() => verifySemantics(task, m, r));
  }
  return mutations.length;
}
