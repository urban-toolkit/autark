import { rowAction, type ActionOptions } from '../components/actions';
import { list } from '../components/information';

/** A labeled list of commands with native button behavior and optional trailing text. */
export function actionList(options: { label: string; items: readonly (ActionOptions & { detail?: string })[] }) {
  const actions = options.items.map((item) => rowAction({ ...item, detail: item.detail ?? '' }));
  const { element } = list(actions, { label: options.label });
  element.classList.add('autk-commands');
  return {
    element,
    actions,
    dispose() {
      for (const action of actions) action.dispose();
    },
  };
}
