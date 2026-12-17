import { Latest, type Current } from '@urban-toolkit/autk-ui';

/** Serialize startup with history changes while either map is still opening. */
export function workspaceNavigation() {
  const requests = new Latest();
  let current = requests.start();
  return {
    get current() { return current; },
    invalidate() { current = requests.start(); },
    dispose() { requests.cancel(); },
    async open(replay: (valid: Current, initial: boolean) => Promise<void>, ready: (unchanged: boolean) => void) {
      const initial = current;
      while (current()) {
        const valid = current;
        try { await replay(valid, valid === initial); }
        catch (error) { if (valid()) throw error; }
        if (valid()) {
          ready(valid === initial);
          return;
        }
      }
    },
  };
}
