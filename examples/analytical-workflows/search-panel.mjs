import { Latest, linked } from '@urban-toolkit/autk-ui';

// One owner per independent search panel. Queries are immutable strings.
export function searchPanel(lookup, showError, setBusy) {
  const results = linked({ initial: [] });
  const reads = new Latest();
  let active;
  let disposed = false;

  async function refresh(term) {
    if (disposed) return;
    const current = reads.start();
    if (!current()) return; // An abort listener may have started another read.
    const wasIdle = !active;
    active = current;
    try {
      if (wasIdle) setBusy(true);
      if (!current()) return;
      const matches = await lookup(term, current.signal);
      if (current()) results.publish(matches, 'search');
    } catch (error) {
      if (current()) showError(error);
    } finally {
      if (current()) {
        active = undefined;
        setBusy(false);
      }
    }
  }

  function cancel() {
    const previous = active;
    reads.cancel();
    if (previous && active === previous) {
      active = undefined;
      setBusy(false);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancel();
  }

  return { results, refresh, cancel, dispose };
}
