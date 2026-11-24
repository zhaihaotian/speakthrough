// Environment-free core: given a loaded Pyodide instance, installs harness.py and exposes its
// functions as JSON calls. No DOM, no Node, no worker APIs here, so the browser worker and the
// Node worker run exactly the same code and the judge semantics live in one place (harness.py).

import type { EngineOp, EnginePayload, EngineResult, HarnessOp } from './protocol';

/** The slice of the Pyodide API the engine needs; the real `PyodideInterface` satisfies it. */
export interface PyodideLike {
  runPython(code: string): unknown;
  readonly version?: string;
}

/** Every public harness function takes one JSON string and returns one JSON string. */
type HarnessFunction = (json: string) => string;

const PYTHON_NAMES: Record<HarnessOp, string> = {
  prepare: 'prepare',
  runCase: 'run_case',
  referenceFor: 'reference_for',
  judgeTest: 'judge_test',
  validateTest: 'validate_test',
};

// The harness becomes a real module with its own namespace, so the candidate's globals and the
// harness state (`_state`) never share a dict.
const INSTALL = `
def _speakthrough_install(source):
    import sys
    import types
    module = types.ModuleType("speakthrough_harness")
    module.__file__ = "harness.py"
    exec(compile(source, "harness.py", "exec"), module.__dict__)
    sys.modules["speakthrough_harness"] = module
    return lambda name: getattr(module, name)

_speakthrough_install
`;

// v0.3 syntax check, kept out of harness.py (lead-owned) and out of its module state. Parse, then
// compile the tree: compile also finds what the parser lets through ("'return' outside function")
// and that the harness would report as a SyntaxError when the code loads. Nothing is executed.
// Warnings (an invalid escape sequence) are not errors and have no reader in the worker.
// Everything it uses is bound once, when the engine starts (before any candidate code runs), so code
// that Run or the judge executed in this interpreter cannot change later results by patching
// json.dumps, ast.parse, builtins.compile or a builtin exception class.
const CHECK = `
def _speakthrough_make_check():
    import ast
    import builtins
    import json
    import warnings
    compile_, only_ast, loads, dumps = builtins.compile, ast.PyCF_ONLY_AST, json.loads, json.dumps
    catch_warnings, simplefilter = warnings.catch_warnings, warnings.simplefilter
    syntax_error, isinstance_, int_, type_, str_ = SyntaxError, builtins.isinstance, int, builtins.type, builtins.str
    other_errors = (ValueError, RecursionError, MemoryError)

    def check(payload_json):
        code = loads(payload_json)["code"]
        try:
            with catch_warnings():
                simplefilter("ignore")
                # What ast.parse does, without its call-time lookup of builtins.compile.
                tree = compile_(code, "solution.py", "exec", only_ast)
                compile_(tree, "solution.py", "exec")
        except syntax_error as exc:
            line = exc.lineno if isinstance_(exc.lineno, int_) and exc.lineno > 0 else None
            return dumps({"ok": False, "line": line, "message": exc.msg or type_(exc).__name__})
        except other_errors as exc:
            return dumps({"ok": False, "line": None, "message": str_(exc) or type_(exc).__name__})
        return dumps({"ok": True, "line": None, "message": None})

    return check

_speakthrough_make_check()
`;

export interface Engine {
  /** Loads the candidate's code and/or the reference solution. Must precede the other calls. */
  prepare(payload: EnginePayload<'prepare'>): EngineResult<'prepare'>;
  /** One visible case of Run. */
  runCase(payload: EnginePayload<'runCase'>): EngineResult<'runCase'>;
  /** The reference solution alone on one hidden test: its label, output and time. */
  referenceFor(payload: EnginePayload<'referenceFor'>): EngineResult<'referenceFor'>;
  /** The candidate's code on one hidden test. */
  judgeTest(payload: EnginePayload<'judgeTest'>): EngineResult<'judgeTest'>;
  /** The reference solution against one of its own tests. */
  validateTest(payload: EnginePayload<'validateTest'>): EngineResult<'validateTest'>;
  /** v0.3: Python syntax check of the editor text (parse + compile, never executed). */
  check(payload: EnginePayload<'check'>): EngineResult<'check'>;
  /** The same calls by name, for the worker's message loop. */
  call<K extends EngineOp>(op: K, payload: EnginePayload<K>): EngineResult<K>;
}

/**
 * Synchronous on purpose: a call blocks the worker until Python returns, and only the owner of the
 * worker can stop it (by terminating the worker). A throw from a call is never the candidate's
 * exception (the harness catches those and reports them in the result): it is either the harness
 * rejecting a malformed test (`isPythonError`) or the interpreter dying.
 */
export function createEngine(pyodide: PyodideLike, harnessSource: string): Engine {
  const install = pyodide.runPython(INSTALL) as (source: string) => (name: string) => HarnessFunction;
  const lookup = install(harnessSource);
  const functions = {} as Record<EngineOp, HarnessFunction>;
  for (const op of Object.keys(PYTHON_NAMES) as HarnessOp[]) functions[op] = lookup(PYTHON_NAMES[op]);
  functions.check = pyodide.runPython(CHECK) as HarnessFunction;

  function call<K extends EngineOp>(op: K, payload: EnginePayload<K>): EngineResult<K> {
    const fn = functions[op];
    if (typeof fn !== 'function') throw new Error(`Unknown runner operation: ${String(op)}`);
    return JSON.parse(fn(JSON.stringify(payload))) as EngineResult<K>;
  }

  return {
    prepare: (payload) => call('prepare', payload),
    runCase: (payload) => call('runCase', payload),
    referenceFor: (payload) => call('referenceFor', payload),
    judgeTest: (payload) => call('judgeTest', payload),
    validateTest: (payload) => call('validateTest', payload),
    check: (payload) => call('check', payload),
    call,
  };
}

/** True for an exception raised by Python code (here: by the harness itself), as opposed to a dead interpreter. */
export function isPythonError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'PythonError' || err.constructor.name === 'PythonError');
}

/** The last line of a Python traceback: `ValueError: argsPy must evaluate to a list of arguments`. */
export function lastLine(message: string): string {
  const lines = message.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  const last = lines[lines.length - 1] ?? '';
  return last.length <= 300 ? last : `${last.slice(0, 299)}…`;
}
