#!/usr/bin/env node
/**
 * Fetches a compact sample of 2015 NYC Yellow Taxi GPS trips inside Manhattan
 * from NYC Open Data (dataset 2yzn-sicd) and writes gallery/public/data/manhattan-taxi-trips.csv.
 *
 * Usage: node gallery/scripts/prepare-manhattan-taxi.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, '../public/data');
const neighPath = path.join(dataDir, 'mnt_neighs.geojson');
const outPath = path.join(dataDir, 'manhattan-taxi-trips.csv');

const neighs = JSON.parse(fs.readFileSync(neighPath, 'utf8'));

function pointInRing(x, y, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function inManhattan(lon, lat) {
    for (const f of neighs.features) {
        const geom = f.geometry;
        if (geom.type === 'Polygon') {
            if (pointInRing(lon, lat, geom.coordinates[0])) return true;
        } else if (geom.type === 'MultiPolygon') {
            for (const poly of geom.coordinates) {
                if (pointInRing(lon, lat, poly[0])) return true;
            }
        }
    }
    return false;
}

const select = [
    'pickup_longitude',
    'pickup_latitude',
    'dropoff_longitude',
    'dropoff_latitude',
    'pickup_datetime',
    'dropoff_datetime',
    'fare_amount',
].join(',');

const url = `https://data.cityofnewyork.us/resource/2yzn-sicd.csv?$select=${encodeURIComponent(select)}&$limit=30000`;

const inputPath = process.argv[2];
let text;
if (inputPath) {
    console.log(`Reading raw trips from ${inputPath}...`);
    text = fs.readFileSync(inputPath, 'utf8');
} else {
    console.log('Fetching 2015 NYC Yellow Taxi trips...');
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }
    text = await response.text();
}
const lines = text.trim().split('\n');
const rows = ['pickup_lon,pickup_lat,dropoff_lon,dropoff_lat,hour,duration_sec,fare_usd'];

for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',').map(s => s.replace(/^"|"$/g, ''));
    if (parts.length < 7) continue;
    const pLon = Number(parts[0]);
    const pLat = Number(parts[1]);
    const dLon = Number(parts[2]);
    const dLat = Number(parts[3]);
    const fare = Number(parts[6]);
    const t0 = Date.parse(parts[4]);
    const t1 = Date.parse(parts[5]);
    const duration = Math.round((t1 - t0) / 1000);
    if (!Number.isFinite(pLon) || !Number.isFinite(pLat) || !Number.isFinite(dLon) || !Number.isFinite(dLat)) continue;
    if (!Number.isFinite(fare) || !Number.isFinite(duration) || duration < 60 || duration > 7200) continue;
    if (!inManhattan(pLon, pLat) || !inManhattan(dLon, dLat)) continue;
    const hour = Number(parts[4].slice(11, 13));
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) continue;
    rows.push(`${pLon.toFixed(5)},${pLat.toFixed(5)},${dLon.toFixed(5)},${dLat.toFixed(5)},${hour},${duration},${fare.toFixed(2)}`);
    if (rows.length > 15000) break;
}

fs.writeFileSync(outPath, `${rows.join('\n')}\n`, 'utf8');
const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(`Wrote ${rows.length - 1} Manhattan trips to ${outPath} (${kb} KB)`);
