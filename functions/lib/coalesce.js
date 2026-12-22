/**
 * Runs an expensive job one at a time in this instance, sharing runs between callers.
 *
 * A call joins the run for its key that is queued but not started yet (that run will read
 * everything written before now), or queues one. So a burst of calls for one key costs at
 * most the run already going plus one more, and runs never overlap, which keeps memory to
 * a single run's worth. Each caller's promise settles with the run it joined; a failed run
 * does not stop the ones queued after it.
 */
function createCoalescedQueue(run) {
  const queued = new Map(); // key -> promise of its not-yet-started run
  let tail = Promise.resolve();
  return (key) => {
    let next = queued.get(key);
    if (!next) {
      next = tail.then(() => {
        queued.delete(key);
        return run(key);
      });
      queued.set(key, next);
      tail = next.catch(() => {});
    }
    return next;
  };
}

module.exports = { createCoalescedQueue };
