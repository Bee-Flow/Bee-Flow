/** Shortest closed tour on a sphere. No geocoder, road data, traffic model or external requests. */
import type { Route } from './options.mts';
import { requireUnique } from './budget.mts';
import { cell, compare, nameOf, numeric, refuse, rounded, type Row } from './values.mts';

type Stop = { label: string; lat: number; lon: number };

function radians(degrees: number, bound: number) {
    if (Math.abs(degrees) > bound) refuse('route_coordinates', 'Use latitudes from −90 to 90 and longitudes from −180 to 180.');
    return degrees * Math.PI / 180;
}

function distance(a: Stop, b: Stop) {
    const h = Math.sin((b.lat - a.lat) / 2) ** 2 + Math.cos(a.lat) * Math.cos(b.lat) * Math.sin((b.lon - a.lon) / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** Held–Karp recurrence. The mask contains the remaining stops, excluding depot 0. */
function tour(km: number[][]): number[] {
    const n = km.length;
    const count = 1 << (n - 1);
    const length = new Float64Array(count * n).fill(Infinity);
    const next = new Uint8Array(count * n);
    for (let i = 0; i < n; i++) length[i] = km[i][0];
    for (let mask = 1; mask < count; mask++) {
        for (let i = 0; i < n; i++) {
            if (i && (mask & (1 << (i - 1)))) continue;
            const key = mask * n + i;
            for (let j = 1; j < n; j++) {
                const bit = 1 << (j - 1);
                if (!(mask & bit)) continue;
                const cost = km[i][j] + length[(mask ^ bit) * n + j];
                if (cost < length[key]) { length[key] = cost; next[key] = j; }
            }
        }
    }
    const order = [0];
    let remaining = count - 1;
    while (remaining) {
        const index = next[remaining * n + order[order.length - 1]];
        order.push(index);
        remaining ^= 1 << (index - 1);
    }
    return [...order, 0];
}

export function route(rows: Row[], opts: Route) {
    if (rows.length < 2 || rows.length > 14) refuse('route_limit', 'Choose 2 to 14 stops including the starting point.');
    const stops = rows.map((row) => ({
        label: nameOf(row, opts.labelField), lat: radians(numeric(cell(row, opts.latitudeField)), 90),
        lon: radians(numeric(cell(row, opts.longitudeField)), 180),
    })).sort((a, b) => compare(a.label, b.label));
    requireUnique(stops.map((s) => s.label));
    const depot = stops.findIndex((s) => s.label === opts.start);
    if (depot < 0) refuse('route_start', 'Enter the exact label of the starting point from the selected rows.');
    stops.unshift(...stops.splice(depot, 1));
    const km = stops.map((a) => stops.map((b) => distance(a, b)));
    const order = tour(km);
    let total = 0;
    const visits = order.map((index, i) => {
        const leg = i ? km[order[i - 1]][index] : 0;
        total += leg;
        return { label: stops[index].label, km: rounded(leg) };
    });
    return { kind: opts.kind, mode: opts.mode, distance: 'great-circle', totalKm: rounded(total), rows: visits };
}
