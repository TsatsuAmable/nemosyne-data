import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateDecayControl, testDecayReferenceRejections } from './validate-decay-control.mjs';

const read = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url), 'utf8'));
const catalog = read('manifests/catalog.json');
const suite = read('manifests/interactive-tasks.v1.json');
const datasets = new Map(catalog.datasets.map((dataset) => [dataset.id, dataset]));
const variants = (family) => ['', '.row-permuted', '.irrelevant-column'].map((suffix) => 'synthetic.' + family + suffix);
const taskSources = [
  variants('binned-density-family'), variants('aggregate-family'), variants('relationship-graph-family'), [],
  ['synthetic.relationship-graph-family', 'synthetic.binned-density-family'],
  ['synthetic.nil-abstention', 'synthetic.null-control', 'synthetic.missingness-truth', 'synthetic.aggregate-family'],
];
const taskIds = ['MBI-01-density', 'MBI-02-aggregate', 'MBI-03-graph', 'MBI-04-decay', 'MBI-05-neural-challenge', 'MBI-06-abstain-recover'];

function validate(candidate) {
  assert.equal(candidate.schemaVersion, 1);
  assert.equal(candidate.suiteId, 'monetabench-interactive-v1');
  assert.equal(candidate.catalogVersion, catalog.corpusVersion);
  assert.equal(candidate.catalogCommit, 'c5682db2fd64dad1845018ca39cda47b2323de31');
  assert.equal(candidate.partition, 'PUBLIC_DEVELOPMENT_CALIBRATION');
  assert.deepEqual(candidate.gates, { machinePath: 'NOT_RUN', humanComprehension: 'NOT_RUN', physicalDevice: 'NOT_RUN' });
  assert.ok(candidate.heldOutPolicy.includes('group-disjoint'));
  assert.deepEqual(candidate.tasks.map((task) => task.id), taskIds);
  for (const [index, task] of candidate.tasks.entries()) {
    assert.deepEqual(task.sources.map((source) => source.datasetId), taskSources[index]);
    assert.equal(task.qualification, 'NOT_RUN');
    assert.ok(task.actions.length >= 3 && task.actions.every((action) => typeof action === 'string' && action.length > 0));
    assert.ok(task.humanTask && task.humanScoring && task.remainingGap);
    assert.equal(new Set(task.sources.map((source) => source.datasetId)).size, task.sources.length);
    assert.equal(task.sources.length === 0, task.id === 'MBI-04-decay');
    for (const source of task.sources) {
      const dataset = datasets.get(source.datasetId);
      assert.ok(dataset && dataset.governanceState === 'governed', source.datasetId);
      assert.equal(source.datasetVersion, dataset.datasetVersion);
      assert.equal(source.contentDigest, dataset.contentDigest);
      const artifact = dataset.artifacts.find((item) => item.tier === 'smoke' && item.role === 'primary');
      assert.equal(source.artifactPath, artifact.path);
      assert.equal(source.sha256, artifact.sha256);
      const bytes = readFileSync(new URL('../' + artifact.path, import.meta.url));
      assert.equal(createHash('sha256').update(bytes).digest('hex'), source.sha256);
      const relation = dataset.metamorphicRelation;
      const base = relation ? datasets.get(relation.baseDatasetId) : dataset;
      if (relation) assert.equal(relation.baseContentDigest, base.contentDigest);
      assert.deepEqual(source.knownAnswerIds, base.knownAnswers?.map((answer) => answer.id) ?? []);
      if (relation) assert.ok(source.knownAnswerIds.every((id) => relation.preservedKnownAnswerIds.includes(id)));
    }
    assert.equal(task.oracle.kind, task.id === 'MBI-04-decay' ? 'analytic-proposed' : 'exact');
  }
  // Bind the pinned model and recorded offline reference; no product gate promoted.
  validateDecayControl(candidate.tasks[3]);
  // Bind aggregate/density/graph numerical oracle values to independently validated catalogue answers.
  const answer = (dataset, id) => datasets.get('synthetic.' + dataset).knownAnswers.find((a) => a.id === id).expected;
  const [density, aggregate, graph, , neural, abstain] = candidate.tasks.map((task) => task.oracle);
  assert.deepEqual(aggregate.counts, Object.fromEntries(answer('aggregate-family', 'group-counts').map(({key, count}) => [key[0], count])));
  assert.deepEqual(aggregate.sums, Object.fromEntries(answer('aggregate-family', 'group-sums').map(({key, sum}) => [key[0], sum])));
  assert.equal(aggregate.totalSum, answer('aggregate-family', 'total-sum'));
  assert.deepEqual(density.occupiedCells, answer('binned-density-family', 'occupied-coordinate-counts').map(({key, count}) => ({binXY: [key[0] === -10 ? 0 : 9, 9], count})));
  assert.deepEqual(density.pageCounts, [256, 244]);
  assert.equal(density.xSeparation, answer('binned-density-family', 'x-separation'));
  assert.equal(density.continuousDensityClaim, false);
  assert.equal(graph.nodeCount, answer('relationship-graph-family', 'node-count'));
  assert.equal(graph.edgeCount, answer('relationship-graph-family', 'edge-count'));
  assert.equal(graph.weakComponents, answer('relationship-graph-family', 'weak-components'));
  const degrees = answer('relationship-graph-family', 'directed-degree-range');
  assert.equal(graph.inDegree, degrees.inMin);
  assert.equal(graph.inDegree, degrees.inMax);
  assert.equal(graph.outDegree, degrees.outMin);
  assert.equal(graph.outDegree, degrees.outMax);
  const edges = read('data/synthetic/relationship-graph-family/smoke.json').edges;
  assert.deepEqual(graph.sourceEdge, ['node-0000', 'node-0001']);
  assert.ok(edges.some((edge) => edge.source === graph.sourceEdge[0] && edge.target === graph.sourceEdge[1]));
  assert.deepEqual(neural.unsupportedEdge, ['node-0000', 'node-0250']);
  assert.ok(!edges.some((edge) => edge.source === neural.unsupportedEdge[0] && edge.target === neural.unsupportedEdge[1]));
  assert.equal(neural.authorityMutation, false);
  assert.equal(neural.unsupportedOperationDispatch, false);
  const nil = datasets.get('synthetic.nil-abstention').representationExpectation;
  assert.equal(abstain.identityCount, answer('nil-abstention', 'identity-cardinality'));
  assert.equal(abstain.maxConcurrentElements, nil.constraints.maxConcurrentElements);
  assert.equal(abstain.maxIdentitiesPerElement, nil.constraints.maxObservationIdentitiesPerElement);
  assert.equal(abstain.expectedOutcome, nil.expectedOutcome);
  assert.equal(abstain.staleResultAdoption, false);
  assert.equal(aggregate.wrongGroup, 'REFUSED');
  assert.equal(graph.unsupportedEdge, 'REFUSED');
  assert.equal(neural.claimState, 'CONJECTURE_OR_REFUSED');
}
validate(suite);
for (const tamper of [
  (copy) => copy.tasks.pop(),
  (copy) => { copy.tasks[0].sources = copy.tasks[1].sources; },
  (copy) => { copy.tasks[0].sources[0].sha256 = '0'.repeat(64); },
  (copy) => { copy.tasks[1].oracle.sums.D = 999; },
  (copy) => { copy.gates.humanComprehension = 'PASS'; },
  (copy) => { copy.tasks[3].oracle.absoluteTolerance = 100; },
  (copy) => { copy.tasks[3].oracle.baselineHalfLife = 0; },
  (copy) => { copy.tasks[3].modelArtifact.sha256 = '0'.repeat(64); },
  (copy) => { copy.tasks[3].modelArtifact.path = '../unbound.json'; },
  (copy) => { copy.tasks[3].referenceEvidence.sha256 = '0'.repeat(64); },
  (copy) => { copy.tasks[3].referenceEvidence.scope = 'PRODUCT_PATH'; },
  (copy) => { copy.tasks[4].oracle.authorityMutation = true; }
]) {
  const copy = structuredClone(suite);
  tamper(copy);
  assert.throws(() => validate(copy));
}
const semanticRejections = testDecayReferenceRejections(suite.tasks[3]);
console.log(`Validated six public interactive task definitions, twelve task rejection controls and ${semanticRejections} model/receipt semantic rejections; no product/human/device gate promoted.`);
