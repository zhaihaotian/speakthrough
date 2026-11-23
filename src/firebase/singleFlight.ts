/**
 * Wraps an async job so that overlapping calls share one run, and the next call after it settles
 * starts a fresh one. The job starts on a microtask, never inside the call itself, so even a job
 * that finishes (or throws) without awaiting anything cannot leave a stale "in flight" marker.
 */
export function singleFlight(job: () => Promise<void>): () => Promise<void> {
  let inFlight: Promise<void> | null = null;
  return () => {
    if (inFlight) return inFlight;
    const attempt: Promise<void> = Promise.resolve().then(job).finally(() => {
      if (inFlight === attempt) inFlight = null;
    });
    inFlight = attempt;
    return attempt;
  };
}
