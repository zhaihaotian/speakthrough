#!/usr/bin/env python3
"""Checks every problem in src/content/problems/*.json with the same harness the browser uses.

Usage:  python3 scripts/verify_problems.py [problem-id ...]
Exit code 0 only when every checked problem is valid.
"""

import importlib.util
import json
import pathlib
import re
import signal
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("harness", ROOT / "src/runner/harness.py")
harness = importlib.util.module_from_spec(spec)
spec.loader.exec_module(harness)

BIG_O = re.compile(r"^O\([a-zA-Z0-9+*^!() ]+\)$")
KEBAB = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
TIERS = ["brute", "better", "optimal"]
FOLLOW_UP_KINDS = {"optimize", "variant", "constraint", "scale", "testing", "edge", "complexity"}
COMPARE = {"exact", "unordered", "unorderedNested", "float"}
BANNED = re.compile(r"leetcode|hackerrank|codeforces", re.I)
# The interviewer never says "wrong" and never reads a line longer than this aloud (src/session/lines.ts).
SPOKEN_MAX = 240
SAFE_INT = 2 ** 53
SLOW_CAP_SEC = 8


def check(problem, path):
    errors = []

    def need(cond, message):
        if not cond:
            errors.append(message)

    for key in ["id", "title", "difficulty", "topics", "source", "statement", "spoken", "examples", "entry",
                "functionName", "starterCode", "compare", "speechPhrases", "hidden"]:
        need(key in problem, f"missing field: {key}")
    if errors:
        return errors
    need(KEBAB.match(problem["id"]) is not None, "id must be kebab-case")
    need(path.stem == problem["id"], f"file name must be {problem['id']}.json")
    need(problem["difficulty"] in ("easy", "medium", "hard"), "bad difficulty")
    need(problem["compare"] in COMPARE, "bad compare mode")
    need(problem["source"] == "bank", "source must be 'bank'")
    need(problem["entry"].startswith(f"def {problem['functionName']}(") and not problem["entry"].rstrip().endswith(":"),
         "entry must be the signature without the trailing colon")
    need(problem["starterCode"].startswith(problem["entry"] + ":"), "starterCode must start with the entry signature")
    need(not BANNED.search(json.dumps(problem)), "third-party site names must not appear")
    need(1 <= len(problem["examples"]) <= 3, "1-3 examples")
    need(len(problem["speechPhrases"]) >= 3, "at least 3 speech phrases")
    need(len(problem["spoken"]) <= 320, "spoken must be short (<= 320 chars)")

    hidden = problem["hidden"]
    for key in ["constraints", "edgeCases", "approaches", "referenceSolution", "slowSolution", "hints", "tests",
                "followUps", "largeInputSpoken"]:
        need(key in hidden, f"missing hidden field: {key}")
    if errors:
        return errors

    approaches = hidden["approaches"]
    need(len(approaches) >= 2, "at least 2 approaches (a simpler one and the optimal one)")
    ids = [a.get("id") for a in approaches]
    need(len(set(ids)) == len(ids), "approach ids must be unique")
    tiers = [a.get("tier") for a in approaches]
    need(all(t in TIERS for t in tiers), "approach tier must be brute | better | optimal")
    need("optimal" in tiers, "one approach must be optimal")
    need(tiers == sorted(tiers, key=lambda t: TIERS.index(t) if t in TIERS else 0), "approaches go from brute to optimal")
    for a in approaches:
        for key in ["id", "name", "summary", "time", "space", "tier", "keywords"]:
            need(key in a, f"approach {a.get('id')}: missing {key}")
        need(BIG_O.match(a.get("time", "")) is not None, f"approach {a.get('id')}: time must look like O(n^2)")
        need(BIG_O.match(a.get("space", "")) is not None, f"approach {a.get('id')}: space must look like O(n)")
        need(len(a.get("keywords", [])) >= 3, f"approach {a.get('id')}: at least 3 keywords")
        need(all(k == k.lower() for k in a.get("keywords", [])), f"approach {a.get('id')}: keywords must be lowercase")
        if a.get("tier") != "optimal":
            need(bool(a.get("nudge")), f"approach {a.get('id')}: non-optimal approaches need a nudge")

    edge_ids = [e.get("id") for e in hidden["edgeCases"]]
    need(len(edge_ids) >= 2, "at least 2 edge cases")
    need(len(set(edge_ids)) == len(edge_ids), "edge case ids must be unique")
    for e in hidden["edgeCases"]:
        need(len(e.get("keywords", [])) >= 2 and all(k == k.lower() for k in e["keywords"]),
             f"edge case {e.get('id')}: at least 2 lowercase keywords")
    need(len(hidden["constraints"]) >= 2, "at least 2 constraints")
    for c in hidden["constraints"]:
        need(bool(c.get("id")) and bool(c.get("fact")) and len(c.get("keywords", [])) >= 1, "constraint needs id, fact, keywords")
    for key in ["leading", "narrower", "technique", "keyStep"]:
        need(bool(hidden["hints"].get(key)), f"hint ladder: missing {key}")
    spoken = [(f"hint {k}", v) for k, v in hidden["hints"].items()]
    spoken += [(f"nudge of {a.get('id')}", a.get("nudge", "")) for a in approaches]
    spoken += [("follow-up", f.get("ask", "")) for f in hidden["followUps"]]
    for where, text in spoken:
        need(len(text) <= SPOKEN_MAX, f"{where}: {len(text)} characters; the interviewer skips lines over {SPOKEN_MAX}")
        need(re.search(r"\bwrong\b", text, re.I) is None, f"{where}: must not contain the word 'wrong'")
        need(re.search(r"\b(code|write|implement)\b.{0,25}\bbrute", text, re.I) is None,
             f"{where}: must not ask the candidate to code the brute force")
    need(len(hidden["followUps"]) >= 3, "at least 3 follow-ups")
    for f in hidden["followUps"]:
        need(f.get("kind") in FOLLOW_UP_KINDS and bool(f.get("ask")) and bool(f.get("goodAnswer")), "bad follow-up")

    tests = hidden["tests"]
    need(10 <= len(tests) <= 15, f"10-15 hidden tests (found {len(tests)})")
    kinds = [t.get("kind") for t in tests]
    need(kinds.count("large") == 1, "exactly one large test")
    need(kinds.count("edge") >= 2, "at least 2 edge tests")
    need(kinds.count("example") == len(problem["examples"]), "one 'example' test per visible example")
    def unsafe_int(value):
        if isinstance(value, bool):
            return False
        if isinstance(value, int):
            return abs(value) >= SAFE_INT
        if isinstance(value, list):
            return any(unsafe_int(v) for v in value)
        if isinstance(value, dict):
            return any(unsafe_int(v) for v in value.values())
        return False

    for i, ex in enumerate(problem["examples"]):
        need(not unsafe_int(ex.get("args")) and not unsafe_int(ex.get("expected")),
             f"example {i}: integers of 2^53 or more lose precision in the browser")
    for i, t in enumerate(tests):
        need(not unsafe_int(t.get("args")) and not unsafe_int(t.get("expected")),
             f"test {i}: integers of 2^53 or more lose precision in the browser; use argsPy")
        need(("args" in t) != ("argsPy" in t), f"test {i}: exactly one of args / argsPy")
        need("argsPy" not in t or "expected" not in t, f"test {i}: argsPy tests take expected from the reference")
        need(t.get("kind") == "large" or "args" not in t or "expected" in t, f"test {i}: needs expected")
        need(t.get("edgeId") is None or t["edgeId"] in edge_ids, f"test {i}: unknown edgeId {t.get('edgeId')}")
    if errors:
        return errors

    name = problem["functionName"]
    loaded = json.loads(harness.prepare(json.dumps({"code": hidden["referenceSolution"], "functionName": name,
                                                    "reference": hidden["referenceSolution"]})))
    if loaded["fatal"]:
        return [f"reference solution: {loaded['fatal']}"]
    starter = json.loads(harness.prepare(json.dumps({"code": problem["starterCode"], "functionName": name})))
    need(starter["fatal"] is None, f"starterCode does not load: {starter['fatal']}")
    json.loads(harness.prepare(json.dumps({"code": hidden["referenceSolution"], "functionName": name,
                                           "reference": hidden["referenceSolution"]})))

    for i, ex in enumerate(problem["examples"]):
        r = json.loads(harness.run_case(json.dumps({"args": ex["args"], "expected": ex["expected"],
                                                    "compare": problem["compare"]})))
        need(r["ok"] is True, f"example {i}: reference returned {r['output']}, expected {r['expected']} ({r['error']})")
    for i, t in enumerate(tests):
        r = json.loads(harness.validate_test(json.dumps({**t, "index": i, "compare": problem["compare"]})))
        need(r["ok"], f"test {i} ({t['kind']}): {r['error']}")
        if t["kind"] == "large":
            need(r["ms"] < 1500, f"large test: reference took {r['ms']:.0f} ms; keep it under 1500 ms in CPython")
            need(r["ms"] >= 2, f"large test: reference took {r['ms']:.2f} ms; the input is too small to time")
    errors.extend(check_slow(problem))
    return errors


class _Timeout(Exception):
    pass


def _alarm(_signum, _frame):
    raise _Timeout()


def check_slow(problem):
    """The slow solution must be correct, and clearly slower than the reference on the large test."""
    errors = []
    hidden = problem["hidden"]
    name = problem["functionName"]
    loaded = json.loads(harness.prepare(json.dumps({"code": hidden["slowSolution"], "functionName": name,
                                                    "reference": hidden["referenceSolution"]})))
    if loaded["fatal"]:
        return [f"slowSolution: {loaded['fatal']}"]
    large = None
    for i, t in enumerate(hidden["tests"]):
        payload = json.dumps({**t, "index": i, "compare": problem["compare"]})
        if t["kind"] == "large":
            large = payload
            continue
        r = json.loads(harness.judge_test(payload))
        if not r["ok"]:
            errors.append(f"slowSolution fails test {i} ({r['label']}): got {r['got']}, expected {r['expected']} {r['error'] or ''}")
    if large is None or errors:
        return errors
    ref_ms = json.loads(harness.reference_for(large))["refMs"]
    # The harness turns any exception inside the solution into an error string, so a timeout
    # shows up as an error that starts with "_Timeout".
    signal.signal(signal.SIGALRM, _alarm)
    signal.alarm(SLOW_CAP_SEC)
    start = time.perf_counter()
    try:
        r = json.loads(harness.judge_test(large))
    except _Timeout:
        r = {"ok": False, "error": "_Timeout", "ms": 0, "got": None}
    finally:
        signal.alarm(0)
    timed_out = (r["error"] or "").startswith("_Timeout")
    slow_ms = (time.perf_counter() - start) * 1000 if timed_out else r["ms"]
    if not r["ok"] and not timed_out:
        errors.append(f"slowSolution is wrong on the large test: {r['error'] or r['got']}")
    if slow_ms < 400 or slow_ms < 10 * max(ref_ms, 0.001):
        errors.append(f"large test does not separate the approaches: slowSolution {slow_ms:.0f} ms vs reference {ref_ms:.1f} ms "
                      "(need at least 10x and at least 400 ms); make the input adversarial for the slow approach")
    return errors


def check_file(path_text):
    path = pathlib.Path(path_text)
    try:
        problem = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return path.name, None, 0, [f"invalid JSON: {exc}"]
    errors = check(problem, path)
    tests = len(problem.get("hidden", {}).get("tests", []))
    return path.name, problem.get("id"), tests, errors


def main():
    from concurrent.futures import ProcessPoolExecutor

    wanted = set(sys.argv[1:])
    files = sorted((ROOT / "src/content/problems").glob("*.json"))
    if wanted:
        files = [f for f in files if f.stem in wanted]
    if not files:
        print("no problems found")
        return 1
    # One process per problem: the slow-solution timing takes up to SLOW_CAP_SEC each.
    with ProcessPoolExecutor(max_workers=min(8, len(files))) as pool:
        results = list(pool.map(check_file, [str(f) for f in files]))
    bad = 0
    seen = set()
    for name, problem_id, tests, errors in results:
        if problem_id in seen:
            errors.append("duplicate id")
        seen.add(problem_id)
        if errors:
            bad += 1
            print(f"FAIL {name}")
            for e in errors:
                print(f"   - {e}")
        else:
            print(f"ok   {name}  ({tests} tests)")
    print(f"\n{len(files) - bad} / {len(files)} problems valid")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
