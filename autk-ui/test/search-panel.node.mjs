import assert from 'node:assert/strict';
import { Latest, linked } from '@urban-toolkit/autk-ui';

// One owner per independent search panel. Queries are immutable strings.
function searchPanel(lookup, showError, setBusy) {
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

// This backend ignores cancellation. A response can still arrive after abort.
const requests = [];
const busy = [],
  errors = [],
  painted = [];
function lookup(term, signal) {
  const request = Promise.withResolvers();
  requests.push({ term, signal, ...request });
  return request.promise;
}
const panel = searchPanel(
  lookup,
  (error) => errors.push(error),
  (value) => busy.push(value),
);
const disconnect = panel.results.connect('list', (ids) => painted.push(ids), { replay: false });

const first = panel.refresh('A');
const middle = panel.refresh('B');
const latest = panel.refresh('A');
assert.deepEqual(
  requests.map((r) => r.term),
  ['A', 'B', 'A'],
);
assert.deepEqual(
  requests.map((r) => r.signal.aborted),
  [true, true, false],
);
requests[1].reject(new Error('Obsolete failure'));
await middle;
assert.deepEqual(busy, [true]);
requests[2].resolve(['C']);
await latest;
requests[0].resolve(['A', 'F']);
await first;
assert.deepEqual(painted, [['C']]);
assert.deepEqual(busy, [true, false]);

const latePanel = [];
const off = panel.results.connect('summary', (ids) => latePanel.push(ids));
assert.deepEqual(latePanel, [['C']]);

const canceled = panel.refresh('cancel');
panel.cancel();
requests[3].resolve(['obsolete']);
await canceled;
const failed = panel.refresh('retry');
const failure = new Error('Current failure');
requests[4].reject(failure);
await failed;
const pending = panel.refresh('close');
disconnect();
off();
panel.dispose();
panel.dispose();
requests[5].reject(new Error('Closed panel'));
await pending;
await panel.refresh('ignored');
assert.equal(requests.length, 6);
assert.equal(requests[5].signal.aborted, true);
assert.deepEqual(errors, [failure]);
assert.deepEqual(busy, [true, false, true, false, true, false, true, false]);
assert.deepEqual(panel.results.value, ['C']);

// A subscriber starts another read while the first result is being delivered.
const transitions = [];
const followUp = searchPanel(
  async (term) => [term],
  assert.fail,
  (value) => transitions.push(value),
);
let next;
const detach = followUp.results.connect('details', ([term]) => {
  if (term === 'first') next = followUp.refresh('second');
});
await followUp.refresh('first');
await next;
assert.deepEqual(followUp.results.value, ['second']);
assert.deepEqual(transitions, [true, false]);
detach();
followUp.dispose();
