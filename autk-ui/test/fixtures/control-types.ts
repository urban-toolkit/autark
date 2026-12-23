// Compiled by tsc. Invalid calls must produce the expected type errors.
import { choice, choices, custom, flag, integer, list, numbers, omitDefault } from '../../src/index';
import { segmented, toggles } from '../../src/dom';

const settings = choices({
  level: choice(['town', 'state'], 'town'),
  layers: list(choice(['depth', 'risk'], 'depth')),
  frame: integer({ min: 0, fallback: null }),
  point: numbers(2),
  split: flag(),
  scenario: custom(
    (raw) => ({ name: raw ?? 'coastal' }),
    (value) => value.name,
  ),
});

settings.update({ level: 'town', frame: 1, point: [0, 1], layers: ['risk'], split: true });
settings.set('frame', null);
settings.set('scenario', { name: 'pluvial' });

export const checkControls = () => {
  segmented(settings, 'level', { label: 'Level', text: (value) => ({ town: 'Town', state: 'State' })[value] });
  toggles(settings, 'layers', { label: 'Layers', text: (value) => ({ depth: 'Depth', risk: 'Risk' })[value] });
  // @ts-expect-error unknown level
  settings.set('level', 'other');
  // @ts-expect-error frame is numeric
  settings.update({ frame: '1' });
  // @ts-expect-error toggles needs a list
  toggles(settings, 'level', { label: 'Level', text: String });
  // @ts-expect-error segmented needs a single choice
  segmented(settings, 'layers', { label: 'Layers', text: String });
  // @ts-expect-error numbers cannot be used as choice controls
  segmented(settings, 'point', { label: 'Point', text: String });
};

const quiet = choices({
  mode: omitDefault(choice(['2d', '3d'], '3d')),
  layers: omitDefault(list(choice(['a', 'b'], 'a'))),
});
export const checkOmitDefault = () => {
  segmented(quiet, 'mode', { label: 'Mode', text: String });
  toggles(quiet, 'layers', { label: 'Layers', text: String });
  // @ts-expect-error still a choice of two
  quiet.set('mode', '4d');
};
