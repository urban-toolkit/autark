import { button } from '../components/actions';
import { bindDismissal } from '../interaction/dismissal';
import { controlRow, node, row, stack, type LayoutChild } from '../layout/composition';

export interface EditSummaryOptions {
  label: string;
  summary(): string;
  editor: LayoutChild;
  /** Load the committed values into the application's draft. */
  begin(): void;
  /** Return false to keep the editor open for correction. */
  apply(): boolean | void;
  cancel?(): void;
  initialFocus?: HTMLElement;
  labels?: { edit?: string; cancel?: string; apply?: string };
}

/** An inline editor. The application owns the draft and the commit operation. */
export function editSummary(options: EditSummaryOptions) {
  const editor = node(options.editor);
  const title = document.createElement('span');
  title.className = 'autk-note';
  title.textContent = options.label;
  const value = document.createElement('strong');
  const edit = button({ label: options.labels?.edit ?? 'Edit', onClick: open });
  edit.element.setAttribute('aria-label', edit.element.textContent + ' ' + options.label);
  edit.element.dataset.size = 'compact';
  const summary = row([stack([title, value]), edit], { align: 'between' });
  const cancelButton = button({ label: options.labels?.cancel ?? 'Cancel', onClick: cancel });
  const applyButton = button({ label: options.labels?.apply ?? 'Apply', variant: 'primary', onClick: apply });
  const actions = row([cancelButton, applyButton]);
  actions.element.classList.add('autk-edit-actions');
  const form = stack([editor, actions]);
  form.element.setAttribute('role', 'group');
  form.element.setAttribute('aria-label', options.label);
  const { element } = stack([summary, form]);
  element.classList.add('autk-edit-summary');
  form.element.hidden = true;
  const refresh = () => {
    value.textContent = options.summary();
  };
  refresh();

  function open() {
    if (form.element.hidden) {
      options.begin();
      summary.element.hidden = true;
      form.element.hidden = false;
    }
    const target =
      options.initialFocus ??
      editor.querySelector<HTMLElement>(
        'input:not(:disabled, [type=hidden]), select:enabled, textarea:enabled, button:enabled',
      );
    (target ?? (editor.tabIndex >= 0 ? editor : cancelButton.element)).focus();
  }
  function close() {
    form.element.hidden = true;
    summary.element.hidden = false;
    refresh();
    edit.element.focus({ preventScroll: true });
  }
  function cancel() {
    if (form.element.hidden) return;
    options.cancel?.();
    close();
  }
  function apply() {
    if (!form.element.hidden && options.apply() !== false) close();
  }
  const release = bindDismissal(form.element, { scoped: true, dismiss: cancel });
  return {
    element,
    open,
    apply,
    cancel,
    refresh,
    isEditing: () => !form.element.hidden,
    dispose() {
      release();
      edit.dispose();
      cancelButton.dispose();
      applyButton.dispose();
    },
  };
}

let propertyId = 0;

/** Independent controls. Supplied inputs keep their bindings, values and lifetimes. */
export function editProperties(
  items: readonly {
    label: string;
    input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  }[],
) {
  const rows = items.map(({ label, input }) => {
    input.id ||= 'autk-property-' + ++propertyId;
    const caption = document.createElement('label');
    caption.htmlFor = input.id;
    caption.textContent = label;
    return controlRow({ leading: caption, content: input });
  });
  const { element } = stack(rows);
  element.classList.add('autk-properties');
  return { element };
}
