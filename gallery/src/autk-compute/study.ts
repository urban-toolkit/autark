import { runExample, onExampleDispose, setExampleState } from '../example';

export const choice = (id: string) => document.querySelector<HTMLSelectElement>('#' + id)!.value;
export const number = (id: string) => parseInt(choice(id), 10);
export const host = () => document.getElementById('chart')!;

export async function data(file: string) {
    const response = await fetch(import.meta.env.BASE_URL + 'data/' + file);
    if (!response.ok) throw new Error('Could not load ' + file);
    return response.text();
}

type Detail = [string, string, string?];

/** Use text nodes for names and values that come from the source data. */
export function report(value: string, label: string, rows: Detail[], message: string) {
    const title = document.createElement('strong');
    title.textContent = value;
    const note = document.createElement('p');
    note.textContent = label;
    const list = document.createElement('dl');
    for (const [key, text, color] of rows) {
        const row = document.createElement('div');
        const name = document.createElement('dt');
        const metric = document.createElement('dd');
        if (color) {
            const dot = document.createElement('i');
            dot.style.background = color;
            name.append(dot);
        }
        name.append(key);
        metric.textContent = text;
        row.append(name, metric);
        list.append(row);
    }
    document.getElementById('results')!.replaceChildren(title, note, list);
    setExampleState('ready', message);
}

// Load each dataset once. Reuse the prepared scene or fitted data across choices.
export function study(prepare: (signal: AbortSignal) => Promise<() => Promise<void>>) {
    void runExample(async () => {
        const controls = document.querySelectorAll<HTMLSelectElement>('.controls select');
        const lifetime = new AbortController();
        const signal = lifetime.signal;
        onExampleDispose(() => lifetime.abort());
        const update = await prepare(signal);
        async function refresh() {
            controls.forEach((control) => (control.disabled = true));
            setExampleState('loading', 'Computing…');
            try {
                await update();
            } catch (error) {
                if (!signal.aborted) setExampleState('error', String(error));
            } finally {
                controls.forEach((control) => (control.disabled = false));
            }
        }
        controls.forEach((control) => control.addEventListener('change', refresh, { signal }));
        await update();
        controls.forEach((control) => (control.disabled = false));
    }, true);
}
