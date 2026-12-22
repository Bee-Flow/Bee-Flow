/**
 * The world outline and the country pins, loaded when the map first renders.
 *
 * Both are committed files (scripts/build-world-atlas.mjs) and dynamically
 * imported, so the map data stays out of the main bundle and nothing is
 * fetched from a CDN. On the one screen whose subject is that data does not
 * leave the building, the screen itself must not phone out.
 */

import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { useEffect, useState } from 'react';

export interface Atlas {
    world: FeatureCollection<Polygon | MultiPolygon, { code: string | null }>;
    pins: Record<string, number[]>;
}

type PackedCountry = { code: string | null; multi: boolean; polygons: string[][] };

/** Recover the GeoJSON positions once, in the same precision as the source atlas. */
function decodeRing(ring: string) {
    let i = 0;
    const delta = () => {
        let bits = 0;
        let chunk;
        let shift = 0;
        do {
            chunk = ring.charCodeAt(i++) - 63;
            bits |= (chunk & 31) << shift;
            shift += 5;
        } while (chunk >= 32);
        return (bits & 1) ? ~(bits >> 1) : bits >> 1;
    };
    const positions = [];
    let x = 0;
    let y = 0;
    while (i < ring.length) {
        x += delta();
        y += delta();
        positions.push([x / 10, y / 10]);
    }
    return positions;
}

export function decodeWorld(countries: PackedCountry[]): Atlas['world'] {
    return {
        type: 'FeatureCollection',
        features: countries.map(({ code, multi, polygons }) => {
            const coordinates = polygons.map(polygon => polygon.map(decodeRing));
            return {
                type: 'Feature',
                properties: { code },
                geometry: multi ? { type: 'MultiPolygon', coordinates } : { type: 'Polygon', coordinates: coordinates[0] },
            };
        }),
    };
}

let cached: Promise<Atlas> | null = null;

function load(): Promise<Atlas> {
    if (!cached) {
        cached = Promise.all([import('./worldAtlas.json'), import('./countryPins.json')])
            .then(([world, pins]) => ({
                world: decodeWorld(world.default),
                pins: ((pins as { default?: unknown }).default || pins) as Atlas['pins'],
            }))
            .catch((e) => { cached = null; throw e; });
    }
    return cached;
}

/** null while loading, and if loading failed: the list beside the map still shows everything. */
export function useWorldAtlas(): Atlas | null {
    const [atlas, setAtlas] = useState<Atlas | null>(null);
    useEffect(() => {
        let live = true;
        load().then(a => { if (live) setAtlas(a); }).catch(() => { /* the list stands in for the map */ });
        return () => { live = false; };
    }, []);
    return atlas;
}
