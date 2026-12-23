import { describe, expect, it } from 'vitest';
import {
  bindUrl,
  cameraParam,
  choice,
  choices,
  custom,
  flag,
  integer,
  linked,
  list,
  numbers,
  omitDefault,
  optional,
  type UrlBrowser,
} from '../../../../src/index';

const layers = list(choice(['depth', 'velocity', 'risk'], 'depth'), ['depth']);
const point = numbers(2, { valid: ([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90 });
const frame = integer({ min: 0, max: 48, fallback: null });
const site = optional(choice(['nyc', 'miami'], 'nyc'));
const scenario = custom(
  (raw) => {
    const [driver, year] = (raw ?? '').split('.');
    return driver && year ? { driver, year } : { driver: 'coastal', year: 'current' };
  },
  (value) => `${value.driver}.${value.year}`,
);

function makeBrowser(href: string) {
  const target = new EventTarget();
  let location = new URL(href);
  const entries = [href];
  const writes: string[] = [];
  const token = {};
  let index = 0;

  const browser: UrlBrowser & { setLocation(url: string): void; dispatch(type: string): void; getLocation(): URL } = {
    get location() {
      return location;
    },
    history: {
      state: token,
      pushState(state, _unused, url) {
        expect(state).toBe(token);
        const next = new URL(String(url));
        entries.splice(++index, Infinity, next.href);
        location = next;
        writes.push('push');
      },
      replaceState(state, _unused, url) {
        expect(state).toBe(token);
        const next = new URL(String(url));
        entries[index] = next.href;
        location = next;
        writes.push('replace');
      },
    },
    addEventListener(type, listener) {
      target.addEventListener(type, listener);
    },
    removeEventListener(type, listener) {
      target.removeEventListener(type, listener);
    },
    setLocation(url: string) {
      location = new URL(url);
    },
    dispatch(type: string) {
      target.dispatchEvent(new Event(type));
    },
    getLocation() {
      return location;
    },
  };

  function go(by: number) {
    index += by;
    location = new URL(entries[index]);
    target.dispatchEvent(new Event('popstate'));
    target.dispatchEvent(new Event('hashchange'));
  }

  return { browser, go, writes };
}

describe('codecs and bindUrl', () => {
  it('round-trips built-in and custom codecs and supplies defaults for bad links', () => {
    const split = flag();
    const count = integer({ min: 1, max: 10, fallback: 3 });
    const roundTrips: Array<[ { parse: (raw: string | null) => unknown; format: (v: never) => string | null }, unknown ]> = [
      [split, false],
      [split, true],
      [frame, null],
      [frame, 0],
      [count, 10],
      [site, null],
      [site, 'miami'],
      [point, [-74, 40.7]],
      [layers, []],
      [layers, ['risk', 'depth']],
      [scenario, { driver: 'coastal', year: '2080' }],
    ];
    for (const [field, value] of roundTrips) {
      expect(field.parse(field.format(value as never))).toEqual(value);
    }
    expect(split.parse('false')).toBe(false);
    expect(site.parse(null)).toBeNull();
    expect(layers.parse(null)).toEqual(['depth']);
    expect(layers.parse('depth,obsolete')).toEqual(['depth']);
    for (const invalid of ['-1', '1.5', '49', '', '1e0', 'Infinity', '9007199254740992']) {
      expect(frame.parse(invalid)).toBeNull();
    }
    for (const invalid of ['', '3,', '1,2,3', '181,0', '1,NaN']) {
      expect(point.parse(invalid)).toBeNull();
    }
    expect(count.parse('50')).toBe(3);
    expect(() => count.format(11)).toThrow(RangeError);
    expect(() => list(choice(['a,b'], 'a,b'))).toThrow(RangeError);
  });

  it('restores shared views atomically, pushes discrete actions and replaces continuous ones', async () => {
    const { browser, go, writes } = makeBrowser(
      'https://example.test/view?q=keep#frame=12&point=-74,40&layer=depth,velocity&extra=a&extra=b',
    );
    const settings = choices({ frame, point, layer: layers, split: flag(), site, scenario });
    const changes: unknown[] = [];
    settings.onChange((next, previous) => changes.push([next, previous]));
    const stop = bindUrl(settings, { part: 'hash' }, browser);

    expect(changes).toHaveLength(1);
    expect(settings.value.point).toEqual([-74, 40]);
    expect(writes).toEqual(['replace']); // fills in the scenario default
    expect(browser.getLocation().hash.includes('site=')).toBe(false);

    settings.update({ frame: 7, split: true }, { history: 'push' });
    settings.set('point', [-73, 41]);
    expect(writes).toEqual(['replace']);
    await Promise.resolve();
    expect(writes).toEqual(['replace', 'push']);

    settings.set('point', [-72, 41]);
    await Promise.resolve();
    expect(writes).toEqual(['replace', 'push', 'replace']);

    settings.update({ point: [-72, 41], layer: ['depth', 'velocity'] });
    expect(changes).toHaveLength(4);
    expect(browser.getLocation().search).toBe('?q=keep');
    expect(new URLSearchParams(browser.getLocation().hash.slice(1)).getAll('extra')).toEqual(['a', 'b']);

    go(-1);
    expect(changes).toHaveLength(5);
    expect(settings.value.frame).toBe(12);
    expect(settings.value.point).toEqual([-74, 40]);

    go(1);
    expect(settings.value.split).toBe(true);
    expect(settings.value.point).toEqual([-72, 41]);
    expect(writes).toEqual(['replace', 'push', 'replace']);
    stop();
  });

  it('supersedes a queued write on navigation or teardown in either URL part', async () => {
    for (const part of ['hash', 'search'] as const) {
      const { browser, writes } = makeBrowser('https://example.test/?frame=4#frame=4');
      const settings = choices({ frame });
      const stop = bindUrl(settings, { part }, browser);
      settings.set('frame', 12, { history: 'push' });
      browser.setLocation('https://example.test/?frame=6#frame=6');
      browser.dispatch(part === 'hash' ? 'hashchange' : 'popstate');
      await Promise.resolve();
      expect(settings.value.frame).toBe(6);

      settings.set('frame', null);
      await Promise.resolve();
      expect(browser.getLocation()[part]).toBe('');
      expect(browser.getLocation()[part === 'hash' ? 'search' : 'hash'].slice(1)).toBe('frame=6');

      settings.set('frame', 10, { history: 'push' });
      stop();
      await Promise.resolve();
      expect(writes).toEqual(['replace']);
    }
  });

  it('throws a clear error when bindUrl is called outside a browser without a custom UrlBrowser', () => {
    const settings = choices({ frame });
    expect(() => bindUrl(settings)).toThrow(/browser window/i);
  });

  it('leaves the previous snapshot intact on a rejected multi-field update', () => {
    const settings = choices({ point, frame });
    const old = settings.value;
    expect(() => settings.update({ point: [1, 1], frame: -1 })).toThrow(RangeError);
    expect(settings.value).toBe(old);
    const input = [2, 3];
    settings.set('point', input);
    input[0] = 4;
    expect(settings.value.point).toEqual([2, 3]);
  });

  it('rounds numbers and omits default values with omitDefault', () => {
    const cam = numbers(3, { digits: [5, 5, 2] });
    expect(cam.format([-73.123456789, 40.7, 16.1049])).toBe('-73.12346,40.7,16.1');
    expect(numbers(1, { digits: 2 }).format([-0.001])).toBe('0');
    expect(() => numbers(2, { digits: [1] })).toThrow(RangeError);

    const mode = omitDefault(choice(['3d', '2d'], '3d'));
    expect(mode.format('3d')).toBeNull();
    expect(mode.format('2d')).toBe('2d');
    expect(mode.options).toEqual(['3d', '2d']);
    const shown = omitDefault(layers);
    expect(shown.format(['depth'])).toBeNull();
    expect(shown.format([])).toBe('');

    const settings = choices({ cam, mode });
    settings.set('cam', [-73.123456789, 40.7, 16.1049]);
    expect(settings.value.cam).toEqual([-73.12346, 40.7, 16.1]);
    const changes: unknown[] = [];
    settings.onChange((next) => changes.push(next));
    settings.set('cam', [-73.1234601, 40.7, 16.1]);
    expect(changes).toHaveLength(0);
  });

  it('respects list order: options and passes restore options through', () => {
    const stack = list(choice(['depth', 'velocity', 'risk'], 'depth'), ['risk', 'depth'], { order: 'options' });
    expect(stack.parse(null)).toEqual(['depth', 'risk']);
    expect(stack.parse('risk,velocity')).toEqual(['velocity', 'risk']);
    expect(stack.format(['risk', 'depth'])).toBe('depth,risk');

    const settings = choices({ stack });
    const seen: unknown[] = [];
    settings.onChange((next, _previous, options) => seen.push([next.stack, options]));
    settings.set('stack', ['risk', 'velocity'], { source: 'buttons' });
    settings.restore(new URLSearchParams('stack=risk'), { history: 'push', source: 'url' });
    expect(seen).toEqual([
      [['velocity', 'risk'], { source: 'buttons' }],
      [['risk'], { history: 'push', source: 'url' }],
    ]);
  });

  it('tags URL restores with source url while app edits have undefined source', async () => {
    const { browser } = makeBrowser('https://x.test/#mode=2d');
    const settings = choices({ mode: choice(['3d', '2d'], '3d') });
    const sources: Array<string | undefined> = [];
    settings.onChange((_next, _previous, options) => sources.push(options.source));
    const unbind = bindUrl(settings, { part: 'hash' }, browser);
    settings.set('mode', '3d');
    await Promise.resolve();
    browser.setLocation('https://x.test/#mode=2d');
    browser.dispatch('popstate');
    expect(sources).toEqual(['url', undefined, 'url']);
    unbind();
  });

  it('supports read, params, and same without mutating the model', () => {
    const settings = choices({
      mode: omitDefault(choice(['3d', '2d'], '3d')),
      cam: numbers(2, { digits: 1 }),
      frame,
    });
    const stored = settings.read(new URLSearchParams('mode=2d&cam=1.04,2&frame=3'));
    expect(stored).toEqual({ mode: '2d', cam: [1, 2], frame: 3 });
    expect(settings.value).toEqual({ mode: '3d', cam: null, frame: null });
    expect(settings.params(stored).toString()).toBe('mode=2d&cam=1%2C2&frame=3');
    expect(settings.params().toString()).toBe('');
    expect(settings.same(stored, { mode: '2d', cam: [1.01, 2], frame: 3 })).toBe(true);
    expect(settings.same(stored, settings.value)).toBe(false);
  });

  it('enforces list minimum on incoming links and programmatic edits', () => {
    const options = choice(['a', 'b', 'c'], 'a');
    const field = list(options, ['a', 'b'], { minimum: 2 });
    expect(field.parse('')).toEqual(['a', 'b']);
    expect(field.parse('c')).toEqual(['a', 'b']);
    expect(field.parse('c,b')).toEqual(['c', 'b']);
    expect(() => field.format(['a'])).toThrow(RangeError);
    expect(() => list(options, [], { minimum: 2 })).toThrow(RangeError);
  });
});

it('encodes wrapped choice defaults as literal list tokens', () => {
  const items = list(omitDefault(choice(['a', 'b'], 'a')));
  const state = choices({ items });
  state.set('items', ['a', 'b']);
  expect(state.value.items).toEqual(['a', 'b']);
  expect(state.params().get('items')).toBe('a,b');
});

it('rejects edits that become invalid after numeric rounding and falls back for saved URLs', () => {
  const x = numbers(1, { digits: 0, valid: ([value]) => value > 0 });
  const state = choices({ x });
  expect(() => state.set('x', [0.1])).toThrow(RangeError);
  expect(state.read(new URLSearchParams({ x: '0.1' })).x).toBeNull();
  expect(state.value.x).toBeNull();
});

it('restores one camera per history step even when both browser events fire', async () => {
  const { browser, go, writes } = makeBrowser('https://example.test/#cam=0,0,0,0,0,10');
  const view = choices({ cam: cameraParam() });
  const stop = bindUrl(view, { part: 'hash' }, browser);
  const restored: unknown[] = [];
  view.onChange((next, _, options) => {
    if (options.source === 'url') restored.push(next.cam);
  });
  view.set('cam', [0, 0, 0, 0, 0, 20, 1, 0, 0], { history: 'push' });
  await Promise.resolve();
  const before = writes.slice();
  go(-1);
  go(1);
  await Promise.resolve();
  expect(restored).toEqual([[0, 0, 0, 0, 0, 10, 0, 1, 0], [0, 0, 0, 0, 0, 20, 1, 0, 0]]);
  expect(writes).toEqual(before);
  stop();
});

it('replays navigation to a replaced panel once without echoing history', async () => {
  const { browser, go, writes } = makeBrowser('https://example.test/#frame=1');
  const settings = choices({ frame });
  const stop = bindUrl(settings, { part: 'hash' }, browser);
  const frames = linked({ initial: settings.value.frame });
  const unwatch = settings.onChange(next => frames.publish(next.frame, 'history'));
  const old: Array<number | null> = [];
  const off = frames.connect('chart', value => old.push(value));
  settings.set('frame', 2, { history: 'push' });
  await Promise.resolve();

  const seen: Array<number | null> = [];
  const detach = frames.connect('chart', value => {
    seen.push(value);
    frames.publish(42, 'chart');
  });
  frames.connect('history', value => settings.set('frame', value, { history: 'push' }), { replay: false });
  off();
  go(-1);
  await Promise.resolve();
  go(1);
  await Promise.resolve();
  expect(old).toEqual([1, 2]);
  expect(seen).toEqual([2, 1, 2]);
  expect(writes).toEqual(['push']);
  detach();
  unwatch();
  stop();
});
