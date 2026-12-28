// Holds a result of recorded.ts to the limits of the port's map: node check.mjs <the runner's output> [out.json]
// The open ground: the mean within 2 minutes a day, 95% of cells within one step. A building within 5 minutes. A caster within 1%.
import { readFileSync, writeFileSync } from 'node:fs';

const text = readFileSync(process.argv[2], 'utf8'), result = JSON.parse(text.slice(text.indexOf('\n{') + 1));
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(result));
const missed = [], hold = (name, fine) => { if (!fine) missed.push(name); return fine ? '' : '  <- MISSED'; };
console.log(JSON.stringify(result.adapter), JSON.stringify(result.limits), `${result.seconds} s`, result.uncaptured.length ? `UNCAPTURED: ${result.uncaptured.join('; ')}` : 'no uncaptured errors');
console.log(JSON.stringify(result.notes));
for (const [name, run] of Object.entries(result.runs)) {
    console.log(`${name}: ${run.directions} directions, ${run.triangles} triangles, ${run.open} open cells, ${run.surfaces} points on walls and roofs, ${run.batches} batches, ${run.ms} ms, minutes added up on the card apart from reduceRuns on ${run.keptOnTheCardApart} points`);
    for (const key of ['gross', 'unbroken']) {
        const { mean, recorded, same, withinOneStep, most, cellsApart, cells } = run[key];
        console.log(`  ${key}: mean ${mean} against ${recorded}, the same on ${same}%, within one step on ${withinOneStep}%, most ${most}, ${cellsApart} cells apart`
            + hold(`${name}, ${key}`, Math.abs(mean - recorded) <= 2 && withinOneStep >= 95));
        if (cellsApart) console.log(`    cell:minutes/recorded ${cells.slice(0, 900)}`);
    }
    console.log(`  buildings, apart from the record: ${run.buildings.map((b) => `${b.id} ${(b.gross - b.was).toFixed(3)} and ${(b.unbroken - b.wasUnbroken).toFixed(3)}`).join(', ')}`
        + hold(`${name}, buildings`, run.buildings.every((b) => Math.abs(b.gross - b.was) <= 5 && Math.abs(b.unbroken - b.wasUnbroken) <= 5)));
}
console.log(`months, each its mean, the recorded one, the same on %, within one step on %, most, cells apart:\n  ${result.months.join('\n  ')}`);
for (const line of result.months) { const [month, mean, recorded, , near] = line.split(' ').map(Number); hold(`month ${month}`, Math.abs(mean - recorded) <= 2 && near >= 95); }
for (const [name, c] of Object.entries(result.casters))
    console.log(`casters, ${name}: ${c.cells} cells (${c.wasCells}), ${c.buildings.map((b) => `${b.id} ${b.squareMeters} (${b.was})`).join(', ')}, union ${c.union} (${c.wasUnion})`
        + hold(`casters, ${name}`, c.cells === c.wasCells && Math.abs(c.union - c.wasUnion) <= 0.01 * c.wasUnion && c.buildings.every((b) => Math.abs(b.squareMeters - b.was) <= 0.01 * b.was)));
if (result.uncaptured.length) missed.push('uncaptured errors');
console.log(missed.length ? `MISSED the limits: ${missed.join('; ')}` : 'Every limit holds.');
process.exit(missed.length ? 1 : 0);
