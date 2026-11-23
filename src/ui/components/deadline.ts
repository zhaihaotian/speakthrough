/**
 * `work`'s answer, or a rejection once `ms` have passed without one. For checks whose result is
 * only shown: a dependency that never answers must not leave a spinner on screen for good. The
 * work itself is not cancelled; its late answer is simply dropped.
 */
export function withDeadline<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not answer`)), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (reason: unknown) => { clearTimeout(timer); reject(reason); },
    );
  });
}
