# MBI-04 · Controlled dynamic substrate reference

**Status:** offline reference executed and independently checkable; no product,
human or physical-device qualification. Work claim:
[nemosyne#1113](https://github.com/TsatsuAmable/nemosyne/issues/1113).
The Nemosyne roadmap remains the execution/sequencing authority.

## Reference experiment

The [interactive task specification](../manifests/interactive-tasks.v1.json)
preregistered an analytic exponential decay control. The new
[model artifact](../manifests/models/mbi04-decay.v1.json) defines a one-state
ODE, parameter units, initial condition, scope, model identity and two named
immutable scenarios. Its byte hash is pinned by the task. It is a **synthetic
model specification**, not an observational dataset or a fitted/validated
physical process. The dataset catalogue and corpus identities are unchanged.

The model is dx/dt = −ln(2) x / T, with initial state x(0) = 8 arbitrary units,
T > 0 seconds, and no external forcing or stochastic term. The task oracle
is the independent closed form x(t) = 8 × 2^(−t/T). The bounded reference
samples t = 0, 1, 2 seconds. The intervention changes T from 1 to 2 seconds at
initial time; it does not alter the baseline or any L0 observation.

| Scenario | t=0 s | t=1 s | t=2 s | Epistemic meaning |
|---|---:|---:|---:|---|
| Baseline (T=1 s) | 8 | 4 | 2 | Model-conditional |
| Intervention (T=2 s) | 8 | 5.656854249492381 | 4 | Model-conditional counterfactual |
| Re-selected original baseline | 8 | 4 | 2 | Same baseline identity; independent re-solve |

The [actual numerical receipt](../evidence/monetabench/mbi04-decay-reference.v1.json)
records SciPy 1.17.0 / NumPy 2.3.5 / Python 3.12.16 on Linux x86-64. We used
[SciPy solve_ivp RK45](https://docs.scipy.org/doc/scipy-1.17.0/reference/generated/scipy.integrate.solve_ivp.html)
on the ODE, not the exact solution to manufacture solver outputs.
Its relative and absolute solver tolerances are 1e-10 and 1e-12; the distinct
preregistered answer tolerance is absolute 1e-6.

Observed maximum absolute sampled error: 5.775113720574154e-11 (baseline),
5.7343463311099185e-11 (intervention). The two-second delta is approximately
2 arbitrary units. Re-selecting and re-solving reproduced the original
baseline receipt exactly in this environment. Twelve attempted invalid inputs
were refused before solver dispatch, including nonpositive/nonfinite half-life,
wrong units, wrong lineage, attempted overwrite, and an empirical claim.
The runner only executes the two pinned model scenarios; the model's mathematical
domain is positive finite T, while the reference execution guard is bounded to
0.25–8 s and does not establish production support anywhere in that range.

This establishes numerical agreement with an independently specified model,
not correctness of any actual Nemosyne simulation or proof that doubling a
real-world half-life causes any observed effect. A reference re-solve is not
the Nemosyne undo interaction.

### Reproduction

Use an existing local Python 3 environment with SciPy (tested versions above);
no Python dependency added to the mandatory Node corpus workflow.

```bash
npm run validate
python lab/benchmarks/mbi04/run_decay_reference.py --check
```

The exact check compares the recorded bytes' interpreted values, model and runner
hashes, scenario identities, solver settings and local runtime provenance; a
different solver/platform version can legitimately yield different floating-point
values and must not silently overwrite the pinned reference. To inspect a fresh
run, omit the flag. `--write` creates a new receipt only when the destination
does not already exist. Any successor experiment requires an attributable
version/revision and review. CI validates artifact/runner hashes, the independent
analytic oracle, receipt identity, values/lineage, negative-control declarations
and unpromoted gates; it does **not** run SciPy or prove solver execution.

## Build versus adopt / extend

| Component | Decision for now | Boundary |
|---|---|---|
| One-state exact solution | Retain as the independent oracle | No production-path claim |
| SciPy RK45 | Adopt only as optional offline reference | Mature numerical integration; no new production dependency or Python runtime on Quest |
| General ODE solver, agent/discrete-event/physics model | Defer selection; extend a mature solver only when actual model families justify it | Compare candidate solver accuracy, convergence/stiffness, resource bounds, reproducibility, licensing, portability and measured integration cost through existing IEG |
| Scenario identity and branch semantics | Extend existing InvestigationAggregate / Atlas / governed evidence and representation contracts, subject to approved detailed design | No parallel graph, session, analytical or simulation authority |
| Time scrubbing and rendering | Extend existing presentation/embodiment adapters after model result admission | A scrub is a view operation over materialized samples, not a new scientific result |

## Product adoption preflight (not scheduled by this reference)

1. **Preserve the existing minimum architecture.** Define the smallest
   typed *internal* model request and result receipt through the existing
   analytical execution boundary. Model identity/version/digest, explicit
   assumptions, parameter schema and units, initial state, time/sample domain,
   solver library/version/configuration, tolerances, execution/resource bounds,
   provenance, input dependency revisions, status/refusal and epistemic scope
   must travel with a result. No executable model code from a proposer; admit
   only approved model contracts. The solver backend is selected separately
   from transport, compute placement and rendering/embodiment.
2. **Dependency and authority checks.** Complete the relevant T01–T04
   investigation integrity work, including T02 stale-result publication
   rejection, before trusting scenario branches, undo/replay or neural
   downstream adoption. Review the precise scenario/solver ABI and ownership
   with the established RFC/ADR and integration economics gates before
   implementing a claim-bearing production path. Rust/WASM remains canonical
   analytical authority; optional host numerical adapters are candidates
   requiring qualification, not automatic new authoritative services.
3. **Bounded product vertical slice.** Use this pinned model and known-answer
   fixture for baseline → inspect t=0,1,2 → explicitly commit T=2 in a
   separate linked branch → compare at t=2 → return to baseline. Reject invalid
   half-life/units, unsupported model and stale replies before publication.
   A model/branch adoption must never overwrite the original L0 inputs,
   baseline materialized trajectory or the current selected investigation.
   A refusal must leave the last admitted coherent state intact.
4. **Product qualification.** Test the actual solver/port, branch commits,
   evidence/replay identity and stale-response/cancellation path, then the real
   embodiment's time scrub, parameter control, compare and restore. Trace
   provenance to the typed model rather than an empirical source. Compare
   with the independent baseline/intervention values and tolerance. Include
   invalid parameters, unit mismatch, out-of-order/concurrent replies, wrong
   branch binding and re-open/recovery. Qualify physical and held-out human
   understanding separately, including that model predictions are conditional.
5. **Layered synthesis.** Only admitted, versioned L3 outputs with explicit
   dependencies may feed neural conjectural world generation. They enrich
   L0–L2 rather than overwrite observation or analytical truths. Distinguish
   model states, counterfactual and uncertainty on all projections; reject
   unsupported causality, fabricated data or stale snapshots. A deterministic
   reference is not a learned world generator.

No compute purchases, remote services, product runtime changes, accelerated
delivery-order changes or promoted gates result from this experiment.
