import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { choice, host, report, study } from './study';

study(async (signal) => {
    const engine = new AutkComputeEngine();
    const width = 12,
        height = 8;
    const target = 3 * width + 10;
    return async () => {
        const two = choice('sources') === 'Both clinics';
        const closed = choice('bridge') === 'Closed';
        const sources = two ? [37, 81] : [37];
        const collection = {
            type: 'FeatureCollection' as const,
            features: Array.from({ length: width * height }, (_, i) => ({
                type: 'Feature' as const,
                autkId: i + 1,
                geometry: null,
                properties: { clinic: Number(sources.includes(i)) },
            })),
        };
        const neighbors = new Map<number, { id: number; weight: number }[]>();
        const edges: [number, number][] = [];
        for (let i = 0; i < width * height; i++) neighbors.set(i + 1, []);
        for (let i = 0; i < width * height; i++) {
            const row = Math.floor(i / width);
            for (const j of [i + 1, i + width]) {
                if (j >= width * height || (j === i + 1 && i % width === width - 1)) continue;
                const crossing = j === i + 1 && i % width === 5;
                if (crossing && row !== 6 && (row !== 3 || closed)) continue;
                const weight = crossing ? 4 : 1;
                neighbors.get(i + 1)!.push({ id: j + 1, weight });
                neighbors.get(j + 1)!.push({ id: i + 1, weight });
                edges.push([i, j]);
            }
        }
        // API in focus
        const result = await engine.run({
            algorithm: two ? 'multi-source-shortest-path' : 'shortest-path',
            collection,
            attributes: ['clinic'],
            weights: { neighbors },
            signal,
        });
        const minutes = result.collection.features.map((f) => Number(f.properties!.compute.distance));
        const previous = result.matrices!.predecessor.data;
        const route = [target];
        while (!sources.includes(route[route.length - 1])) {
            const next = previous[route[route.length - 1]];
            if (next >= minutes.length || route.length >= minutes.length) throw new Error('No route to a clinic.');
            route.push(next);
        }
        // Display
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 800;
        canvas.style.cssText = 'width:100%;height:auto;display:block';
        canvas.setAttribute('aria-label', 'Clinic route and minimum travel time in minutes at each intersection');
        const ctx = canvas.getContext('2d')!;
        const x = (i: number) => 50 + 100 * (i % width);
        const y = (i: number) => 50 + 100 * Math.floor(i / width);
        ctx.fillStyle = '#c7e5f1';
        ctx.fillRect(571, 0, 58, 800);
        function edge(a: number, b: number, color: string, thickness: number) {
            ctx.beginPath();
            ctx.moveTo(x(a), y(a));
            ctx.lineTo(x(b), y(b));
            ctx.strokeStyle = color;
            ctx.lineWidth = thickness;
            ctx.stroke();
        }
        for (const [a, b] of edges) edge(a, b, '#b1c7c9', 6);
        route.slice(1).forEach((j, i) => edge(route[i], j, '#cc5725', 13));
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 29px sans-serif';
        minutes.forEach((time, i) => {
            const clinic = sources.includes(i);
            ctx.fillStyle = clinic ? '#09666e' : i === target ? '#ac431f' : time <= 10 ? '#c3e7df' : '#f0ebe2';
            ctx.beginPath();
            ctx.arc(x(i), y(i), 31, 0, 2 * Math.PI);
            ctx.fill();
            ctx.fillStyle = clinic || i === target ? 'white' : '#193e48';
            ctx.fillText(clinic ? '+' : String(time), x(i), y(i));
        });
        host().replaceChildren(canvas);
        report(
            minutes[target] + ' min',
            'Travel time to the selected intersection',
            [
                ['Route edges', String(route.length - 1)],
                ['Within 10 min', minutes.filter((t) => t <= 10).length + ' of ' + minutes.length],
                ['Worst access', Math.max(...minutes) + ' min'],
            ],
            'Orange route · Teal crosses mark clinics · Green circles are within 10 minutes',
        );
    };
});
