import template from './building-editor.html?raw';
import { createMassingEditor, defaultMassingBlocks, totalMassingHeight, type MassingBlock } from './building-massing';
import './building-editor.css';

type Design =
    | { kind: 'existing'; height: number | null }
    | { kind: 'vacant' }
    | { kind: 'built'; blocks: readonly MassingBlock[] };

/** Both case studies use the same editor. Each app owns its map tools and proposal history. */
export function createBuildingEditor(host: HTMLElement) {
    host.innerHTML = template;
    const get = <T extends HTMLElement = HTMLElement>(id: string) => host.querySelector<T>('#' + id)!;
    const title = get('selectedBuildingId');
    const selected = get('selectedBuildingActions');
    const heightInput = get<HTMLInputElement>('selectedBuildingHeight');
    const replaceSelected = get<HTMLButtonElement>('replaceSelected');
    const card = get('newBuildingCard');
    const blockHost = get('scenarioBlocks');
    const totalHeight = get<HTMLOutputElement>('designTotalHeight');
    const draw = get<HTMLButtonElement>('addVacantLot');
    const actions = get('designActions');
    const apply = get<HTMLButtonElement>('applyDesign');
    const massing = createMassingEditor(
        blockHost, get<HTMLButtonElement>('addScenarioBlock'), defaultMassingBlocks(80), syncDesign, { removableBase: true },
    );
    let currentHeight: number | null = null;
    let applied: readonly MassingBlock[] = [];

    function checkHeight() {
        replaceSelected.disabled = !heightInput.validity.valid || heightInput.valueAsNumber === currentHeight;
    }
    heightInput.addEventListener('input', checkHeight);

    function syncDesign() {
        const blocks = massing.readBlocks();
        const total = totalMassingHeight(blocks);
        totalHeight.value = Number.isFinite(total) ? `Total height · ${total} m` : 'Total height · —';
        apply.disabled = !!card.querySelector('input:invalid') || (
            applied.length === blocks.length && applied.every(({ height, width, depth }, i) =>
                height === blocks[i].height && width === blocks[i].width && depth === blocks[i].depth)
        );
    }
    card.addEventListener('input', syncDesign);

    function readDesign() {
        const invalid = blockHost.querySelector<HTMLInputElement>('input:invalid');
        if (!invalid) return massing.readBlocks();
        invalid.reportValidity();
    }

    function show(id: string, design: Design) {
        host.hidden = false;
        title.textContent = (design.kind === 'vacant' ? 'New building' : 'Building') + ' #' + id;
        selected.hidden = design.kind !== 'existing';
        card.hidden = design.kind === 'existing';
        if (design.kind === 'existing') {
            currentHeight = design.height;
            heightInput.value = String(currentHeight ?? 80);
            checkHeight();
        } else {
            actions.hidden = design.kind === 'vacant';
            draw.hidden = design.kind === 'built';
            applied = design.kind === 'built' ? design.blocks : defaultMassingBlocks(80);
            massing.setBlocks(applied);
            syncDesign();
        }
    }

    return {
        show, readDesign, draw, apply, heightInput, replaceSelected,
        close: get<HTMLButtonElement>('closeBuilding'),
        demolish: get<HTMLButtonElement>('demolishSelected'),
        clear: get<HTMLButtonElement>('clearDesign'),
    };
}
