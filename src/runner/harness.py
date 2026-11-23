"""Judge harness shared by the browser worker (Pyodide) and scripts/verify_problems.py (CPython).

Standard library only. Every public function takes one JSON string and returns one JSON string,
so the same code runs unchanged in both places and test semantics cannot drift apart.

Call order for the candidate's code:  prepare()  then  run_case() / judge_test()  once per case.
The caller (worker or script) owns wall-clock timeouts: a call that never returns is killed from
outside. Nothing here can preempt a running solution.
"""

import ast
import contextlib
import copy
import inspect
import io
import json
import math
import random
import re
import string
import sys
import time
import traceback

USER_FILE = "solution.py"
REF_FILE = "reference.py"
STDOUT_MAX = 2000
SEED = 20261123

_state = {"fn": None, "ref": None, "name": None}


def _short(value, limit=120):
    try:
        text = repr(value)
    except ValueError:
        # Python refuses to print an integer with more than about 4,300 digits.
        text = "<an integer too large to print>"
    except Exception as exc:  # noqa: BLE001 - a candidate's own __repr__ may raise
        text = f"<unprintable {type(value).__name__}: {type(exc).__name__}>"
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _show(value, limit=40):
    """A string argument is shown with double quotes, as in the problem's examples; the rest as repr."""
    if isinstance(value, str):
        text = json.dumps(value, ensure_ascii=False)
        return text if len(text) <= limit else text[: limit - 2] + "…\""
    return _short(value, limit)


def _format_error(exc, filename=USER_FILE):
    if isinstance(exc, SyntaxError):
        return f"SyntaxError on line {exc.lineno}: {exc.msg}"
    if isinstance(exc, RecursionError):
        head = "RecursionError: maximum recursion depth exceeded"
    else:
        message = str(exc)
        head = f"{type(exc).__name__}: {message}" if message else type(exc).__name__
    frames = [f for f in traceback.extract_tb(exc.__traceback__) if f.filename == filename]
    if not frames:
        return head
    return head + "\n" + "\n".join(f"  line {f.lineno}, in {f.name}" for f in frames[-3:])


def _load(code, function_name, filename):
    """Executes the source and returns (callable, fatal message, captured stdout)."""
    namespace = {"__name__": "solution"}
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            exec(compile(code, filename, "exec"), namespace)
    except BaseException as exc:  # noqa: BLE001 - user code may raise anything, including SystemExit
        return None, _format_error(exc, filename), out.getvalue()[:STDOUT_MAX]
    fn = namespace.get(function_name)
    if not callable(fn):
        holder = namespace.get("Solution")
        if isinstance(holder, type) and callable(getattr(holder, function_name, None)):
            try:
                fn = getattr(holder(), function_name)
            except BaseException as exc:  # noqa: BLE001
                return None, _format_error(exc, filename), out.getvalue()[:STDOUT_MAX]
        else:
            return None, f"The function {function_name} is not defined. Keep the given signature.", out.getvalue()[:STDOUT_MAX]
    return fn, None, out.getvalue()[:STDOUT_MAX]


def _norm(value):
    """JSON-comparable form: tuples and sets become lists, dict keys become strings."""
    if isinstance(value, (list, tuple)):
        return [_norm(v) for v in value]
    if isinstance(value, (set, frozenset)):
        return sorted((_norm(v) for v in value), key=repr)
    if isinstance(value, dict):
        return {str(k): _norm(v) for k, v in value.items()}
    return value


def _same(a, b):
    """Deep equality that does not let True pass for 1 or 1 for '1'."""
    if isinstance(a, bool) or isinstance(b, bool):
        return isinstance(a, bool) and isinstance(b, bool) and a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a == b
    if type(a) is not type(b):
        return False
    if isinstance(a, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
    return a == b


def _close(a, b):
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_close(x, y) for x, y in zip(a, b))
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return math.isclose(a, b, rel_tol=1e-6, abs_tol=1e-6)
    return _same(a, b)


def equal(got, expected, mode):
    g, e = _norm(got), _norm(expected)
    if mode == "unordered":
        if not (isinstance(g, list) and isinstance(e, list)):
            return False
        return _same(sorted(g, key=repr), sorted(e, key=repr))
    if mode == "unorderedNested":
        if not (isinstance(g, list) and isinstance(e, list)):
            return False

        def canon(rows):
            return sorted((sorted(r, key=repr) if isinstance(r, list) else r for r in rows), key=repr)

        return _same(canon(g), canon(e))
    if mode == "float":
        return _close(g, e)
    return _same(g, e)


def _args_of(test, index=0):
    if test.get("argsPy") is not None:
        scope = {"rng": random.Random(SEED + index), "string": string, "math": math}
        value = eval(test["argsPy"], scope)  # noqa: S307 - trusted problem-bank expression
        if not isinstance(value, (list, tuple)):
            raise ValueError("argsPy must evaluate to a list of arguments")
        return list(value)
    return test["args"]


def _label(test, args):
    if test.get("label"):
        return test["label"]
    text = ", ".join(_show(a) for a in args)
    return text if len(text) <= 60 else text[:59] + "…"


def _parse_custom(text):
    """A custom input is the argument list as Python literals: `""`  or  `[1, 2, 3], 5`  or  `s = "ab"`."""
    source = text.strip()
    if not source:
        raise ValueError("Type the arguments as Python values, for example: \"abc\" or [1, 2, 3], 5")
    for candidate in (source, re.sub(r"(^|,)\s*[A-Za-z_]\w*\s*=(?!=)", r"\1", source)):
        try:
            value = ast.literal_eval("(" + candidate + ",)")
            return list(value)
        except (ValueError, SyntaxError):
            continue
    raise ValueError("Could not read that input. Use Python values, for example: \"abc\" or [1, 2, 3], 5")


def _call(fn, args, filename=USER_FILE):
    """Returns (value, error, stdout, ms). Arguments are deep-copied so a solution may mutate them."""
    out = io.StringIO()
    fresh = copy.deepcopy(args)
    start = time.perf_counter()
    try:
        with contextlib.redirect_stdout(out):
            value = fn(*fresh)
        error = None
    except BaseException as exc:  # noqa: BLE001
        value, error = None, _format_error(exc, filename)
    ms = (time.perf_counter() - start) * 1000
    return value, error, out.getvalue()[:STDOUT_MAX], ms


def _check_arity(fn, args):
    try:
        params = [p for p in inspect.signature(fn).parameters.values()
                  if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)]
    except (TypeError, ValueError):
        return None
    required = [p for p in params if p.default is p.empty]
    if len(args) < len(required) or len(args) > len(params):
        want = len(required)
        return f"This function takes {want} argument{'s' if want != 1 else ''}; you gave {len(args)}."
    return None


def prepare(payload_json):
    """payload: {code, functionName, reference?}. Loads the candidate's code (and the reference)."""
    payload = json.loads(payload_json)
    name = payload["functionName"]
    _state.update(fn=None, ref=None, name=name)
    if payload.get("reference"):
        ref, fatal, _ = _load(payload["reference"], name, REF_FILE)
        if fatal:
            return json.dumps({"fatal": "Reference solution failed to load: " + fatal, "stdout": ""})
        _state["ref"] = ref
    if payload.get("code") is None:
        return json.dumps({"fatal": None, "stdout": ""})
    fn, fatal, stdout = _load(payload["code"], name, USER_FILE)
    _state["fn"] = fn
    return json.dumps({"fatal": fatal, "stdout": stdout})


def run_case(case_json):
    """case: {args | argsText, expected?, input?, compare}. One visible case of Run."""
    case = json.loads(case_json)
    fn = _state["fn"]
    custom = case.get("argsText") is not None
    try:
        args = _parse_custom(case["argsText"]) if custom else case["args"]
    except ValueError as exc:
        return json.dumps({"input": case.get("argsText", ""), "output": None, "expected": None, "ok": None,
                           "stdout": "", "error": str(exc), "ms": 0, "custom": True})
    shown = case.get("input") or ", ".join(_short(a, 60) for a in args)
    arity = _check_arity(fn, args)
    if arity:
        return json.dumps({"input": shown, "output": None, "expected": None, "ok": None, "stdout": "",
                           "error": arity, "ms": 0, "custom": custom})
    value, error, stdout, ms = _call(fn, args)
    has_expected = "expected" in case and not custom
    ok = None
    if has_expected:
        ok = error is None and equal(value, case["expected"], case.get("compare", "exact"))
    return json.dumps({
        "input": shown,
        "output": None if error else _short(value),
        "expected": _short(case["expected"]) if has_expected else None,
        "ok": ok, "stdout": stdout, "error": error, "ms": round(ms, 3), "custom": custom,
    })


def reference_for(test_json):
    """test: {index, args | argsPy, compare}. Runs only the reference; returns its output and time.

    The worker calls this before judge_test for the large test, so a candidate that never finishes
    still leaves a reference time behind.
    """
    test = json.loads(test_json)
    args = _args_of(test, test.get("index", 0))
    value, error, _, ms = _call(_state["ref"], args, REF_FILE)
    return json.dumps({"index": test.get("index", 0), "label": _label(test, args), "error": error,
                       "expected": None if error else _short(value), "refMs": round(ms, 3)})


def judge_test(test_json):
    """test: {index, kind, args | argsPy, expected?, label?, edgeId?, compare}. One hidden test.

    Expected comes from the test, or from the reference solution when omitted. For kind 'large'
    the reference is always run and timed on the same input.
    """
    test = json.loads(test_json)
    index = test.get("index", 0)
    mode = test.get("compare", "exact")
    args = _args_of(test, index)
    base = {"index": index, "kind": test["kind"], "label": _label(test, args), "edgeId": test.get("edgeId"),
            "refMs": None, "tooSlow": False}
    ref_ms = None
    if "expected" in test and test["kind"] != "large":
        expected = test["expected"]
    else:
        expected, ref_error, _, ref_ms = _call(_state["ref"], args, REF_FILE)
        if ref_error:
            return json.dumps({**base, "expected": "", "got": None, "ok": False, "ms": 0,
                               "error": "Reference solution failed: " + ref_error})
        if "expected" in test and not equal(expected, test["expected"], mode):
            return json.dumps({**base, "expected": _short(test["expected"]), "got": None, "ok": False, "ms": 0,
                               "error": "Reference solution disagrees with the expected value"})
    value, error, _, ms = _call(_state["fn"], args)
    ok = error is None and equal(value, expected, mode)
    return json.dumps({**base, "expected": _short(expected), "got": None if error else _short(value), "ok": ok,
                       "error": error, "ms": round(ms, 3), "refMs": None if ref_ms is None else round(ref_ms, 3)})


def validate_test(test_json):
    """Runs the reference solution against one of its own tests (problem-bank and generated-problem check)."""
    test = json.loads(test_json)
    index = test.get("index", 0)
    try:
        args = _args_of(test, index)
    except BaseException as exc:  # noqa: BLE001
        return json.dumps({"index": index, "ok": False, "error": f"args: {type(exc).__name__}: {exc}", "ms": 0})
    value, error, _, ms = _call(_state["ref"], args, REF_FILE)
    if error:
        return json.dumps({"index": index, "ok": False, "error": error, "ms": round(ms, 3)})
    if "expected" not in test:
        return json.dumps({"index": index, "ok": True, "error": None, "ms": round(ms, 3), "got": _short(value)})
    ok = equal(value, test["expected"], test.get("compare", "exact"))
    return json.dumps({"index": index, "ok": ok, "ms": round(ms, 3), "got": _short(value),
                       "error": None if ok else f"expected {_short(test['expected'])}, reference returned {_short(value)}"})


if sys.version_info < (3, 10):  # pragma: no cover
    raise RuntimeError("harness.py needs Python 3.10 or newer")
