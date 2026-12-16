type ModuleId = 'autk-map' | 'autk-db' | 'autk-compute' | 'autk-plot' | 'autk-ui';
type GroupId = 'paper-systems' | 'other-demos';

interface UseCaseEntry {
    id: string;
    title: string;
    description: string;
    path: string;
    modules: ModuleId[];
    group: GroupId;
}

const modules: Record<ModuleId, { label: string; color: string }> = {
    'autk-map': { label: 'autk-map', color: '#0ea5e9' },
    'autk-db': { label: 'autk-db', color: '#f59e0b' },
    'autk-compute': { label: 'autk-compute', color: '#10b981' },
    'autk-plot': { label: 'autk-plot', color: '#8b5cf6' },
    'autk-ui': { label: 'autk-ui', color: '#ec4899' },
};

const useCases: UseCaseEntry[] = [
    {
        id: 'urban-chronicles',
        group: 'paper-systems',
        title: 'Urban Chronicles — NYC tax lot history',
        description: 'Explore changes in New York City land use and assessed values across annual MapPLUTO releases, from neighborhoods to individual tax lots.',
        path: './src/urban-chronicles/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot', 'autk-ui'],
    },
    {
        id: 'taxivis',
        group: 'paper-systems',
        title: 'TaxiVis — New York City taxi trips',
        description: 'Compare taxi trips across neighborhoods, drawn regions, routes, and time windows using linked maps and charts.',
        path: './src/taxivis/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot', 'autk-ui'],
    },
    {
        id: 'urbane',
        group: 'paper-systems',
        title: 'Urbane — Urban Development Explorer',
        description: 'Compare proposed building developments in Manhattan using 3D massing, scenario indicators, and linked parallel coordinates.',
        path: './src/urbane/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot', 'autk-ui'],
    },
    {
        id: 'shadows',
        group: 'paper-systems',
        title: 'Shadow Profiler — Map accumulated shadows',
        description: 'Compute and visualize building shadow accumulation across time directly on the GPU over 3D urban geometry.',
        path: './src/shadows/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot', 'autk-ui'],
    },
    {
        id: 'niteroi',
        group: 'other-demos',
        title: 'Land surface temperature exploration',
        description: 'Combine GeoTIFF heat rasters, 3D terrain rendering, and spatial joins to explore urban heat islands in Niterói.',
        path: './src/niteroi/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot'],
    },
    {
        id: 'provenance',
        group: 'other-demos',
        title: 'Provenance of linked chart selections',
        description: 'Inspect granular feature-to-mark provenance, segregated views, and live custom plot templates in Try It Yourself.',
        path: './src/provenance/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot'],
    },
    {
        id: 'urban-pulse',
        group: 'paper-systems',
        title: 'Urban Pulse — Cross-city rhythm explorer',
        description: 'Compare multi-resolution urban activity pulses across New York City and San Francisco with linked rank, beat, and similarity views.',
        path: './src/urban-pulse/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot', 'autk-ui'],
    },
];

const search = document.querySelector<HTMLInputElement>('#usecase-search')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-filter]')];
const groups = {
    'paper-systems': document.querySelector<HTMLElement>('#paper-systems')!,
    'other-demos': document.querySelector<HTMLElement>('#other-demos')!,
};
const resultCount = document.querySelector<HTMLElement>('#result-count')!;
const emptyState = document.querySelector<HTMLElement>('.empty-state')!;

const parameters = new URLSearchParams(location.search);
let moduleFilter = parameters.get('module') ?? 'all';
if (moduleFilter !== 'all' && !(moduleFilter in modules)) moduleFilter = 'all';
search.value = parameters.get('q') ?? '';

const cards = useCases.map(item => {
    const card = document.createElement('li');
    card.className = 'example-card';
    card.dataset.id = item.id;

    const link = document.createElement('a');
    link.href = item.path;

    const title = document.createElement('h3');
    title.textContent = item.title;

    const description = document.createElement('p');
    description.textContent = item.description;

    const labels = document.createElement('div');
    labels.className = 'module-labels';
    for (const id of item.modules) {
        const label = document.createElement('span');
        label.className = 'module-label';
        label.style.setProperty('--module-color', modules[id].color);
        label.textContent = modules[id].label;
        labels.append(label);
    }

    link.append(title, description, labels);
    card.append(link);
    groups[item.group].querySelector('.example-grid')!.append(card);
    return { item, card };
});

function updateUseCases(): void {
    const terms = search.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    let visible = 0;

    for (const { item, card } of cards) {
        const text = `${item.title} ${item.description} ${item.modules.join(' ')}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const matches = (moduleFilter === 'all' || item.modules.includes(moduleFilter as ModuleId)) && terms.every(term => text.includes(term));
        card.hidden = !matches;
        if (matches) visible++;
    }

    for (const group of Object.values(groups)) {
        const count = group.querySelectorAll('.example-card:not([hidden])').length;
        group.hidden = count === 0;
        group.querySelector('.group-count')!.textContent = String(count);
    }
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.filter === moduleFilter));
    resultCount.textContent = visible === useCases.length ? `${useCases.length} use cases to explore` : `${visible} of ${useCases.length} use cases`;
    emptyState.hidden = visible > 0;

    const url = new URL(location.href);
    if (moduleFilter === 'all') url.searchParams.delete('module'); else url.searchParams.set('module', moduleFilter);
    if (search.value.trim()) url.searchParams.set('q', search.value.trim()); else url.searchParams.delete('q');
    history.replaceState(null, '', url);
}

search.addEventListener('input', updateUseCases);
for (const button of buttons) {
    button.addEventListener('click', () => {
        moduleFilter = button.dataset.filter!;
        updateUseCases();
    });
}
document.querySelector('#reset-filters')!.addEventListener('click', () => {
    search.value = '';
    moduleFilter = 'all';
    updateUseCases();
    search.focus();
});
updateUseCases();
