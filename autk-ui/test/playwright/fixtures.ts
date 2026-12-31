import '@urban-toolkit/autk-ui/styles.css';
import { choice, choices, date, flag, integer, interval, list, text } from '@urban-toolkit/autk-ui';
import * as components from '@urban-toolkit/autk-ui/dom';

// Record successful factory calls during fixture construction, including controls
// mounted by helpers. A source reference alone does not exercise a component.
const created = new Set<string>();
const ui = new Proxy({ ...components }, {
  get(target, name, receiver) {
    const factory = Reflect.get(target, name, receiver);
    if (typeof factory !== 'function') return factory;
    return new Proxy(factory, {
      apply(fn, self, args) {
        const control = Reflect.apply(fn, self, args);
        created.add(String(name));
        return control;
      },
    });
  },
});

const root = document.querySelector<HTMLElement>('#example')!;
const view = choices({
  mode: choice(['Existing', 'Proposed'], 'Existing'),
  active: flag(),
  layers: list(choice(['Roads', 'Parks'], 'Roads'), ['Roads']),
  title: text({ fallback: 'District' }),
  color: text({ fallback: '#006655' }),
  // Native macOS date fields can render either MM/DD or DD/MM in Chromium screenshots.
  day: date({ fallback: '2026-07-07' }),
  weight: integer({ fallback: 50, min: 0, max: 100 }),
  hours: interval({ fallback: [8, 17], min: 0, max: 24 }),
});
const noop = () => {};
const scenario = { label: 'Scenario', text: (value: string) => value };
const actions = ['North', 'South', 'East'].map((label) => ({
  label,
  disabled: label === 'South',
  onClick: () => view.set('title', label),
}));
const mount = (child: components.LayoutChild) => root.append('element' in child ? child.element : child);

function fields() {
  const title = ui.textInput(view, 'title', { label: 'District', commit: 'input' });
  const day = ui.dateInput(view, 'day', { label: 'Survey date' });
  const color = ui.colorInput(view, 'color', { label: 'Fill' });
  const weight = ui.numberInput(view, 'weight', { label: 'Weight', min: 0, max: 100 });
  const selection = ui.select(view, 'mode', scenario);
  const layers = ui.multiSelect(view, 'layers', { label: 'Layers' });
  const controls = ui.fieldGroup({
    label: 'Layer settings',
    fields: [
      ui.field({ label: 'District', input: title.input, help: 'Type a short name' }),
      ui.field({ label: 'Survey date', input: day.input }),
      ui.field({ label: 'Fill', input: color.input }),
      ui.row([ui.switch(view, 'active', { label: 'Visible' }), ui.checkbox(view, 'active', { label: 'Enabled' })]),
      ui.rangeSlider(view, 'weight', { label: 'Weight slider', min: 0, max: 100 }),
      ui.controlRow({ leading: ui.checkbox(view, 'active', { label: 'Apply' }), content: weight }),
    ],
  });
  const filters = ui.fieldGroup({
    label: 'Filters',
    fields: [
      ui.radioGroup(view, 'mode', scenario),
      ui.segmented(view, 'mode', scenario),
      ui.field({ label: 'Scenario', input: selection.element }),
      ui.toggles(view, 'layers', { ...scenario, label: 'Visible layers' }),
      ui.field({ label: 'Layers', input: layers.element }),
      ui.rangeInterval(view, 'hours', { label: 'Hours', min: 0, max: 24 }),
    ],
  });
  mount(ui.split({ children: [controls, filters], collapseBelow: 600 }));
}

function catalog() {
  const tools = ui.toolbar({
    label: 'Tools',
    items: [
      ui.button({ label: 'Apply', variant: 'primary', onClick: noop }),
      ui.iconButton({ label: 'Home', icon: 'home', onClick: noop }),
      ui.buttonGroup({ label: 'Regions', buttons: actions }),
      ui.dropdownButton({ label: 'Choose', items: actions }),
    ],
  });
  const tabs = ui.tabs(view, 'mode', scenario);
  tabs.panels.Existing.append(ui.stat({ label: 'Current', value: '24' }).element);
  tabs.panels.Proposed.append(ui.stat({ label: 'Future', value: '32' }).element);
  const info = ui.stack([
    ui.kpiGrid([ui.stat({ label: 'Residents', value: '320' }), { label: 'New parks', value: '+3', tone: 'gain' }]),
    ui.keyValue([{ label: 'Area', value: '18 ha' }]),
    ui.table({
      caption: 'District scores',
      columns: ['District', 'Score'],
      rows: [
        ['North', 70],
        ['East', 75],
      ],
    }),
    ui.list([ui.rowAction({ label: 'Open North', detail: '70', onClick: noop })]),
    ui.alert({ message: 'Settings saved', tone: 'success' }),
    ui.emptyState({ title: 'No selections', hint: 'Choose a district.' }),
  ]);
  const navigation = ui.stack([
    ui.breadcrumb([{ label: 'Home', href: '#example' }, { label: 'Districts' }]),
    tabs,
    ui.accordion([{ title: 'Other districts', open: true, content: ui.menu({ label: 'More', items: actions }) }]),
  ]);
  const panel = ui.panel({
    title: 'Districts', footer: 'Choose a district to compare scores.', minHeight: 120, maxHeight: 540, overflow: 'auto',
  });
  panel.body.append(navigation.element);
  const layout = ui.gridLayout({
    areas: ['summary filters'],
    columns: ['1fr', '1fr'],
    rows: ['auto'],
    responsive: [{ below: 620, areas: ['filters', 'summary'], rows: ['auto', 'auto'] }],
  });
  layout.element.style.height = 'auto';
  layout.slots.summary.append(ui.section({ title: 'Summary', headingLevel: 2, content: info }).element);
  layout.slots.filters.append(panel.element);
  mount(ui.stack([tools, layout]));
}

function layers() {
  root.style.cssText = 'position:relative;height:520px;overflow:hidden';
  const launch = ui.button({ label: 'Inspector', onClick: noop });
  const drawer = ui.drawer({ title: 'Inspector', trigger: launch.element, escape: true });
  const modal = ui.modal({ title: 'Settings' });
  const open = ui.button({ label: 'Settings', onClick: () => modal.setOpen(true) });
  const choose = ui.dropdownButton({ label: 'Region', items: actions });
  const tip = ui.tooltip({ anchor: choose.menu.buttons[0], text: 'North district', placement: 'right-start' });
  modal.body.append(choose.element);
  drawer.body.append(open.element);
  const anchor = ui.button({ label: 'Details', onClick: noop });
  const pop = ui.popover({
    title: 'Details',
    anchor: anchor.element,
    toggleOnClick: true,
    topLayer: true,
    placement: 'bottom-start',
  });
  pop.body.textContent = 'District details';
  root.append(launch.element, anchor.element, drawer.element, modal.element, pop.element);
  return { drawer, modal, choose, tip, pop, anchor };
}

function floating() {
  root.style.height = '560px';
  const stage = document.createElement('div');
  stage.setAttribute('aria-label', 'Preview');
  stage.setAttribute('role', 'img');
  const legend = ui.keyValue([{ label: 'Scale', value: '1 km' }]);
  const inspector = ui.drawer({ title: 'Filters', open: true, escape: true, adaptive: true, resizable: true });
  inspector.body.textContent = 'Inspector body';
  const layout = ui.floatingLayout({
    stage,
    compactHeader: true,
    regions: {
      topLeft: ui.bar({ brand: { title: 'Explorer' } }),
      topCenter: ui.toolbar({ label: 'Navigation', items: [ui.button({ label: 'Settings', onClick: noop })] }),
      banner: ui.guideBar({ defaultText: 'Choose a district' }),
      right: inspector,
      bottomRight: legend,
      bottomCenter: ui.segmented(view, 'mode', { ...scenario, adaptive: true }),
    },
  });
  mount(layout);
  return { layout, legend, inspector };
}

function feedback() {
  root.style.cssText = 'position:relative;height:380px';
  const spinner = ui.loadingOverlay({ title: 'Loading districts' });
  const banner = ui.progressBanner({ onCancel: () => banner.hide() });
  const toast = ui.errorToast();
  banner.show('Computing');
  toast.show('Unable to save');
  spinner.hide();
  root.append(banner.element, toast.element, spinner.element);
  return { spinner, banner, toast };
}

function workspace() {
  root.style.height = '590px';
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Search districts');
  const chart = ui.grid({ columns: 1, children: [input] });
  const map = ui.overlay({ content: document.createElement('canvas') });
  const key = ui.button({ label: 'Map legend', onClick: noop });
  const inspector = ui.panel({ title: 'Statistics' });
  inspector.body.textContent = '42 districts';
  const preferences = ui.contentSizes({ sizeKey: 'fixture.districts' });
  const layout = ui.workspaceLayout({
    title: 'District explorer',
    panels: {
      map: { content: map, desktop: 'background', movable: false },
      chart: { content: chart, label: 'Chart', desktop: 'right', mobile: 'inspector', movable: true },
      stats: { content: inspector, desktop: 'right', mobile: 'inspector' },
      key: { content: key, desktop: 'bottom', mobile: 'pinned' },
    },
    desktop: {
      right: {
        width: 320, minSize: 200, resizable: true, collapsible: true,
        initialSize: preferences.width(), onSizeChange: preferences.saveWidth,
      },
      bottom: { behavior: 'overlay' },
    },
    mobile: { below: 750, inspector: { behavior: 'dock', snapPoints: [0.4, 0.8] } },
  });
  mount(layout);
  return { layout, input, map, key };
}

function compositions() {
  let height = '45';
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.required = true;
  const editor = ui.editSummary({
    label: 'Height',
    summary: () => height + ' m',
    editor: ui.field({ label: 'Proposed height', input }),
    begin() {
      input.value = height;
    },
    apply() {
      if (!input.reportValidity()) return false;
      height = input.value;
    },
  });
  const check = document.createElement('input');
  check.type = 'checkbox';
  const properties = ui.editProperties([{ label: 'Visible', input: check }]);
  const result = ui.resultSummary({
    label: 'Coverage',
    value: '32%',
    fraction: 0.32,
    supporting: [{ label: 'Area', value: '10 ha' }],
  });
  const comparison = ui.resultComparison({
    baseline: { label: 'April', value: '24%' },
    proposed: { label: 'May', value: '30%' },
    change: { label: 'Difference', value: '+6 pp' },
  });
  const detail = ui.navDetail({ label: 'Building', detail: '1428', title: 'Building 1428', content: editor });
  const commands = ui.actionList({
    label: 'Selection',
    items: [
      {
        label: 'Show buildings',
        onClick: () => navigation.push({ title: 'Buildings', content: detail }, commands.actions[0].element),
      },
      { label: 'Export', detail: 'CSV', disabled: true, onClick: noop },
    ],
  });
  const navigation = ui.navStack({ title: 'Districts', content: ui.stack([properties, commands]) });
  const drawer = ui.drawer({ title: 'Inspector', open: true, fitContent: true, resizable: true });
  drawer.body.append(navigation.element, result.element, comparison.element);
  mount(drawer);
  return { navigation, editor, drawer };
}

const fixtures = { compositions, workspace, fields, catalog, layers, floating, feedback };
const name = location.hash.slice(1) as keyof typeof fixtures;
if (!Object.hasOwn(fixtures, name)) throw new Error('Unknown UI fixture ' + name);
const mounted = fixtures[name]();
Object.assign(window, { ui: components, view, mounted, created: [...created] });
root.dataset.ready = 'true';
