import { readFile, readdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { expect, it } from 'vitest';

it('includes citywide neighborhood boundaries and details for the populated neighborhoods in Urban Chronicles', async () => {
    const directory = new URL('../../../../public/data/chronicles/', import.meta.url);
    const manifest = JSON.parse(await readFile(new URL('manifest.json', directory), 'utf8'));
    const neighborhoods = JSON.parse(gunzipSync(await readFile(new URL('neighborhoods.json.gz', directory))).toString());
    expect(manifest.schema).toBe(2);
    type Release = { year: number; edition: string; rows: number; sha256: string };
    const pins = JSON.parse(await readFile(new URL('../../../../scripts/urban_chronicles/sources.json', import.meta.url), 'utf8'));
    expect(manifest.releaseDetails.map((release: Release) => release.year)).toEqual(
        Array.from({ length: 15 }, (_, offset) => 2011 + offset),
    );
    expect(manifest.releaseDetails.map(({ year, edition, rows, sha256 }: Release) => ({ year, edition, rows, sha256 }))).toEqual(
        pins.releases.map(({ year, edition, rows, sha256 }: Release) => ({ year, edition, rows, sha256 })),
    );
    expect(manifest.boroughs.map(({ id }: { id: string }) => id)).toEqual(['MN', 'BX', 'BK', 'QN', 'SI']);
    expect(neighborhoods.features).toHaveLength(195);
    const regionsById = new Map<string, { borough: string; detail: boolean }>(
        manifest.regions.map((region: { id: string }) => [region.id, region]),
    );
    for (const { properties } of neighborhoods.features) {
        expect(regionsById.get(properties.id)?.borough).toBe(properties.borough);
    }
    const populated = new Set(manifest.history.map((row: { region: string }) => row.region));
    const observations = new Map<number, number>();
    for (const { year, lots } of manifest.history) {
        observations.set(year, (observations.get(year) ?? 0) + lots);
    }
    expect([...observations].sort(([left], [right]) => left - right)).toEqual(
        manifest.releaseDetails.map(({ year, rows }: Release) => [year, rows]),
    );
    const regions = manifest.regions.filter((region: { detail: boolean }) => region.detail);
    expect(new Set(regions.map((region: { id: string }) => region.id))).toEqual(populated);
    for (const { id } of manifest.boroughs) {
        expect([...populated].some(region => regionsById.get(region)?.borough === id)).toBe(true);
    }
    for (const { id } of regions) {
        const data = await readFile(new URL(`${id}/lots.parquet`, directory));
        expect(data.subarray(0, 4).toString()).toBe('PAR1');
        expect(data.subarray(-4).toString()).toBe('PAR1');
        expect(data.length).toBeGreaterThan(1_000);
        const index = JSON.parse(await readFile(new URL(`${id}/index.json`, directory), 'utf8'));
        const files = await readdir(new URL(`${id}/`, directory));
        expect(files).toContain('blocks.json.gz');
        for (const file of Object.values(index.shapes)) expect(files).toContain(file);
    }
});
