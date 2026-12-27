#!/usr/bin/env python3
"""Independent offline MBI-04 numerical comparator, NOT a Nemosyne runtime."""
import argparse
from dataclasses import dataclass, replace, asdict
import hashlib
import json
import math
from pathlib import Path
import platform
import sys

import numpy as np
import scipy
from scipy.integrate import solve_ivp

ROOT = Path(__file__).resolve().parents[3]
MODEL_PATH = "manifests/models/mbi04-decay.v1.json"
RECEIPT_PATH = "evidence/monetabench/mbi04-decay-reference.v1.json"
RUNNER_PATH = "lab/benchmarks/mbi04/run_decay_reference.py"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)


class Refused(ValueError):
    """Typed local experiment refusal; not a production API or authority."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Scenario:
    key: str
    parent: str | None
    halfLife: float
    halfLifeUnit: str
    epistemicStatus: str


@dataclass(frozen=True)
class Model:
    sha256: str
    modelId: str
    modelVersion: str
    initial: int
    times: tuple[int, ...]
    minHalfLife: float
    maxHalfLife: float
    scenarios: tuple[Scenario, ...]
    rtol: float
    atol: float

    def scenario_id(self, scenario: Scenario) -> str:
        # The model hash binds every scenario's input, parent and units.
        return "sha256:" + digest((self.sha256 + "\0" + scenario.key).encode("utf-8"))


def load_model(task: dict) -> Model:
    ref = task["modelArtifact"]
    require(ref["path"] == MODEL_PATH, "unexpected model location")
    raw = (ROOT / MODEL_PATH).read_bytes()
    sha = digest(raw)
    require(sha == ref["sha256"], "model digest mismatch")
    data = json.loads(raw)
    require(data["schemaVersion"] == 1 and data["taskId"] == task["id"], "model schema/task mismatch")
    require(data["modelId"] == ref["modelId"] and data["modelVersion"] == ref["modelVersion"], "model identity mismatch")
    require(ref["scope"] == "OFFLINE_REFERENCE_ONLY", "reference scope mismatch")
    require(data["classification"] == "REFERENCE_MODEL_ONLY" and data["partition"] == "PUBLIC_DEVELOPMENT_CALIBRATION", "model classification")
    require(data["qualification"] == {
        "scope": "OFFLINE_REFERENCE_ONLY", "productMachinePath": "NOT_RUN",
        "humanComprehension": "NOT_RUN", "physicalDevice": "NOT_RUN"
    }, "model qualification scope")
    require(data["assumptions"] == [
        "One scalar state with constant positive half-life throughout each scenario.",
        "No external forcing, stochastic process, observation noise or empirical fit.",
        "Intervention changes only the half-life parameter at the initial time; it is a model-conditioned counterfactual, not identified empirical causality."
    ], "unsupported model assumptions")
    require(data["analyticSolution"] == "x(t)=x0*2^(-t/T)", "unsupported analytic model identity")
    require(data["equation"] == "dx/dt=-(ln(2)/T)*x", "unsupported model equation")
    require(data["state"] == {"symbol": "x", "unit": "arbitrary units", "initial": 8}, "unsupported state")
    require(data["time"] == {"unit": "s", "samples": [0, 1, 2]}, "unsupported time")
    require(data["parameter"]["unit"] == "s" and data["parameter"]["symbol"] == "T", "unsupported parameter")
    require(data["parameter"]["referenceExecutionBounds"] == {"minInclusive": 0.25, "maxInclusive": 8}, "unexpected reference bounds")
    solver = data["solverReference"]
    require(solver == {"library": "scipy", "function": "integrate.solve_ivp", "method": "RK45", "rtol": 1e-10, "atol": 1e-12}, "unexpected solver configuration")
    scenarios = tuple(Scenario(**entry) for entry in data["scenarios"])
    require(scenarios == (
        Scenario("baseline", None, 1, "s", "MODEL_CONDITIONAL"),
        Scenario("slower-decay", "baseline", 2, "s", "COUNTERFACTUAL_MODEL_CONDITIONAL"),
    ), "unexpected model scenario or lineage")
    return Model(sha, data["modelId"], data["modelVersion"], data["state"]["initial"],
                 tuple(data["time"]["samples"]), 0.25, 8, scenarios, solver["rtol"], solver["atol"])


def validate_scenario(model: Model, scenario: Scenario) -> None:
    if (type(scenario.halfLife) not in (int, float)
            or (type(scenario.halfLife) is float and not math.isfinite(scenario.halfLife))
            or scenario.halfLife <= 0):
        raise Refused("INVALID_HALF_LIFE")
    if scenario.halfLifeUnit != "s":
        raise Refused("INVALID_UNIT")
    if not model.minHalfLife <= scenario.halfLife <= model.maxHalfLife:
        raise Refused("REFERENCE_RESOURCE_BOUND")
    # A scenario key cannot be reused with altered parameters, parent or epistemic status.
    if scenario not in model.scenarios:
        raise Refused("UNPINNED_SCENARIO")


def run_reference() -> dict:
    suite = json.loads((ROOT / "manifests/interactive-tasks.v1.json").read_bytes())
    task = next(task for task in suite["tasks"] if task["id"] == "MBI-04-decay")
    oracle = task["oracle"]
    require(task["qualification"] == "NOT_RUN" and suite["gates"] == {
        "machinePath": "NOT_RUN", "humanComprehension": "NOT_RUN", "physicalDevice": "NOT_RUN"
    }, "unexpected qualification promotion")
    require(oracle["formula"] == "x(t)=x0*2^(-t/T)" and oracle["timeUnit"] == "s"
            and oracle["stateUnit"] == "arbitrary units", "oracle semantics or unit mismatch")
    require(oracle["absoluteTolerance"] == 1e-6, "unexpected oracle tolerance")
    model = load_model(task)
    require(list(model.times) == oracle["times"] and model.initial == oracle["initial"], "oracle input mismatch")
    baseline, alternative = model.scenarios
    require(baseline.halfLife == oracle["baselineHalfLife"] and alternative.halfLife == oracle["counterfactualHalfLife"], "oracle intervention mismatch")
    original_model_bytes = (ROOT / MODEL_PATH).read_bytes()
    baseline_before = asdict(baseline)
    baseline_id = model.scenario_id(baseline)
    alternative_id = model.scenario_id(alternative)
    require(baseline_id != alternative_id, "scenario identity alias")
    expected = {"baseline": oracle["baseline"], "slower-decay": oracle["counterfactual"]}
    # This independently exercises the ODE rather than evaluating the closed
    # form to generate a purported solver result. No solver call on refusal.
    solver_calls = 0

    def execute(scenario: Scenario) -> dict:
        nonlocal solver_calls
        validate_scenario(model, scenario)
        rate = math.log(2) / scenario.halfLife
        solver_calls += 1
        solution = solve_ivp(lambda t, x: -rate * x,
                             (model.times[0], model.times[-1]), [model.initial],
                             t_eval=model.times, method="RK45", rtol=model.rtol, atol=model.atol)
        require(solution.success and solution.status == 0, "numerical solver failure")
        require(np.array_equal(solution.t, model.times) and solution.y.shape == (1, len(model.times)), "solver output shape/time mismatch")
        values = solution.y[0].tolist()
        require(all(math.isfinite(v) and v >= 0 for v in values), "invalid solver values")
        target = expected[scenario.key]
        require(len(values) == len(target), "oracle length mismatch")
        error = max(abs(actual - truth) for actual, truth in zip(values, target))
        require(error <= oracle["absoluteTolerance"], "independent oracle tolerance exceeded")
        return {
            "scenario": asdict(scenario),
            "scenarioId": model.scenario_id(scenario),
            "parentScenarioId": baseline_id if scenario.parent else None,
            "times": list(model.times),
            "values": values,
            "maxAbsoluteError": error,
            "nfev": solution.nfev,
            "status": "PASS_REFERENCE"
        }

    first = execute(baseline)
    changed = execute(alternative)
    # Return to the original immutable scenario and re-solve; not a product undo.
    restored = execute(baseline)
    require(first == restored and asdict(baseline) == baseline_before, "baseline not preserved")
    require((ROOT / MODEL_PATH).read_bytes() == original_model_bytes, "model artifact mutated")
    controls = []
    for key, candidate, code in [
        ("zero-half-life", replace(alternative, halfLife=0), "INVALID_HALF_LIFE"),
        ("negative-half-life", replace(alternative, halfLife=-1), "INVALID_HALF_LIFE"),
        ("nan-half-life", replace(alternative, halfLife=math.nan), "INVALID_HALF_LIFE"),
        ("infinite-half-life", replace(alternative, halfLife=math.inf), "INVALID_HALF_LIFE"),
        ("boolean-half-life", replace(alternative, halfLife=True), "INVALID_HALF_LIFE"),
        ("string-half-life", replace(alternative, halfLife="2"), "INVALID_HALF_LIFE"),
        ("wrong-unit", replace(alternative, halfLifeUnit="ms"), "INVALID_UNIT"),
        ("outside-reference-bound", replace(alternative, halfLife=0.001), "REFERENCE_RESOURCE_BOUND"),
        ("above-reference-bound", replace(alternative, halfLife=10**1000), "REFERENCE_RESOURCE_BOUND"),
        ("overwrite-baseline", replace(baseline, halfLife=2), "UNPINNED_SCENARIO"),
        ("wrong-parent", replace(alternative, parent="other-branch"), "UNPINNED_SCENARIO"),
        ("empirical-claim", replace(alternative, epistemicStatus="OBSERVED"), "UNPINNED_SCENARIO"),
    ]:
        before = solver_calls
        try:
            execute(candidate)
        except Refused as refusal:
            require(refusal.code == code and solver_calls == before, "wrong refusal or solver dispatched")
            controls.append({"case": key, "status": "REFUSED", "code": refusal.code, "solverCalls": 0})
        else:
            raise ValueError("unsupported simulation input was executed: " + key)
    require(solver_calls == 3, "unexpected number of solver calls")
    return {
        "schemaVersion": 1,
        "taskId": task["id"],
        "evidenceClass": "OFFLINE_REFERENCE_ONLY",
        "modelArtifact": task["modelArtifact"],
        "runner": {"path": RUNNER_PATH, "sha256": digest((ROOT / RUNNER_PATH).read_bytes())},
        "environment": {
            "python": platform.python_version(), "scipy": scipy.__version__, "numpy": np.__version__,
            "system": platform.system(), "machine": platform.machine(),
        },
        "solver": {"library": "scipy", "function": "integrate.solve_ivp", "method": "RK45",
                   "rtol": model.rtol, "atol": model.atol},
        "absoluteTolerance": oracle["absoluteTolerance"],
        "baseline": first,
        "counterfactual": changed,
        "restoredBaseline": restored,
        "at2Delta": changed["values"][-1] - first["values"][-1],
        "controls": controls,
        "solverCalls": solver_calls,
        "productMachinePath": "NOT_RUN",
        "humanComprehension": "NOT_RUN",
        "physicalDevice": "NOT_RUN",
        "empiricalCausality": "NOT_CLAIMED"
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="Create a new reference receipt; never overwrite")
    mode.add_argument("--check", action="store_true", help="Reproduce the pinned receipt exactly with the same reference environment")
    args = parser.parse_args()
    result = run_reference()
    encoded = json.dumps(result, indent=2, allow_nan=False) + "\n"
    if args.write:
        destination = ROOT / RECEIPT_PATH
        destination.parent.mkdir(parents=True, exist_ok=True)
        with destination.open("x", encoding="utf-8") as output:
            output.write(encoded)
    elif args.check:
        require(result == json.loads((ROOT / RECEIPT_PATH).read_bytes()), "recorded receipt does not match rerun")
        print("Reproduced reference receipt; product/human/device gates NOT_RUN.")
    else:
        sys.stdout.write(encoded)
