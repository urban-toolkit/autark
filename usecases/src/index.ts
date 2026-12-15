type ModuleId = 'autk-map' | 'autk-db' | 'autk-compute' | 'autk-plot';

interface UseCaseEntry {
    id: string;
    title: string;
    description: string;
    path: string;
    modules: ModuleId[];
}

const modules: Record<ModuleId, { label: string; color: string }> = {
    'autk-map': { label: 'autk-map', color: '#0ea5e9' },
    'autk-db': { label: 'autk-db', color: '#f59e0b' },
    'autk-compute': { label: 'autk-compute', color: '#10b981' },
    'autk-plot': { label: 'autk-plot', color: '#8b5cf6' },
};

const useCases: UseCaseEntry[] = [
    {
        id: 'taxivis',
        title: 'TaxiVis — New York City taxi trips',
        description: 'Compare taxi trips across neighborhoods, drawn regions, routes, and time windows using linked maps and charts.',
        path: './src/taxivis/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot'],
    },
    {
        id: 'urbane',
        title: 'Urbane — Urban Development Explorer',
        description: 'Compare proposed building developments in Manhattan using 3D massing, scenario indicators, and linked parallel coordinates.',
        path: './src/urbane/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot'],
    },
    {
        id: 'shadows',
        title: 'Street-level shadow analysis',
        description: 'Compute and visualize building shadow accumulation across time directly on the GPU over 3D urban geometry.',
        path: './src/shadows/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot'],
    },
    {
        id: 'niteroi',
        title: 'Land surface temperature exploration',
        description: 'Combine GeoTIFF heat rasters, 3D terrain rendering, and spatial joins to explore urban heat islands in Niterói.',
        path: './src/niteroi/main.html',
        modules: ['autk-map', 'autk-db', 'autk-compute', 'autk-plot'],
    },
    {
        id: 'provenance',
        title: 'Provenance of linked chart selections',
        description: 'Inspect granular feature-to-mark provenance, segregated views, and live custom plot templates in Try It Yourself.',
        path: './src/provenance/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot'],
    },
    {
        id: 'urban-pulse',
        title: 'Urban Pulse — Cross-city rhythm explorer',
        description: 'Compare multi-resolution urban activity pulses across New York City and San Francisco with linked rank, beat, and similarity views.',
        path: './src/urban-pulse/main.html',
        modules: ['autk-map', 'autk-db', 'autk-plot'],
    },
];

const search = document.querySelector<HTMLInputElement>('#usecase-search')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-filter]')];
const grid = document.querySelector<HTMLUListElement>('#usecase-grid')!;
const group = document.querySelector<HTMLElement>('#case-studies')!;
const groupCount = document.querySelector<HTMLElement>('#case-studies .group-count')!;
const resultCount = document.querySelector<HTMLElement>('#result-count')!;
const emptyState = document.querySelector<HTMLElement>('.empty-state')!;

const parameters = new URLSearchParams(location.search);
let moduleFilter = parameters.get('module') ?? 'all';
if (moduleFilter !== 'all' && !(moduleFilter in modules)) moduleFilter = 'all';
search.value = parameters.get('q') ?? '';

for (const item of useCases) {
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
    grid.append(card);
}

function updateUseCases(): void {
    const terms = search.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    let visible = 0;

    for (const item of useCases) {
        const text = `${item.title} ${item.description} ${item.modules.join(' ')}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const matches = (moduleFilter === 'all' || item.modules.includes(moduleFilter as ModuleId)) && terms.every(term => text.includes(term));
        grid.querySelector<HTMLElement>(`[data-id="${item.id}"]`)!.hidden = !matches;
        if (matches) visible++;
    }

    group.hidden = visible === 0;
    groupCount.textContent = String(visible);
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
