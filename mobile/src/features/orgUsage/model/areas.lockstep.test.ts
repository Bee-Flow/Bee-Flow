/** The areas follow the server's vocabulary and the web's table; foldAreas runs beside the web's. */

import { loadWebFunctions, loadWebModule, webSourceText } from '@/shared/testing/webModule';

import type { AdoptionArea } from './adoptionTypes';
import { AREA_ORDER, SERIES_AREAS, areaLabel, areaSlot, foldAreas, seriesAreaOf } from './areas';

// agent-hub's copy of server/shared/usageAreas.js (a generated mirror, scripts/shared-mirror.manifest.json).
const server = loadWebModule<{ AREAS: { id: string }[] }>('shared/usageAreas.generated.mjs');
const meta = webSourceText('components/shared/usageAreaMeta.ts');

const web = loadWebFunctions<{ foldAreas: (areas: AdoptionArea[]) => unknown }>(
    'pages/settings/usage/adoption/AreasSection.tsx',
    ['foldAreas'],
    { AREA_ORDER, seriesAreaOf },
);

const t = (_key: string, fallback: string) => fallback;

describe('areas', () => {
    it('keeps the server’s ids in its order', () => {
        expect([...AREA_ORDER]).toEqual(server.AREAS.map((a) => a.id));
    });

    it('names every area, with the same key, label and series flag as the web', () => {
        for (const id of AREA_ORDER) {
            const row = new RegExp(`${id}: \\{ icon: \\w+, labelKey: '(adoption\\.area_${id})', label: '([^']+)', series: (true|false) \\}`).exec(meta);
            expect(row).not.toBeNull();
            expect(areaLabel(id, t)).toBe(row?.[2]);
            expect(SERIES_AREAS.includes(id)).toBe(row?.[3] === 'true');
        }
    });

    it('gives the series areas eight slots in order and reads an unknown id as other', () => {
        expect(SERIES_AREAS.map(areaSlot)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
        expect(areaSlot('knowledge')).toBeNull();
        expect(seriesAreaOf('knowledge')).toBe('other');
        expect(areaLabel('nope', t)).toBe('Other');
    });

    it('folds areas like the web', () => {
        const source = (name: string, cost: number) => ({ source: name, calls: null, cost });
        const areas: AdoptionArea[] = [
            { area: 'knowledge', calls: 4, cost: 1.5, people: 3, sources: [source('kb', 1.5)] },
            { area: 'agents', calls: 10, cost: 5, people: 6, sources: [source('agent', 5)] },
            { area: 'media', calls: null, cost: 0, people: 2, sources: [] },
            { area: 'chat', calls: null, cost: 2, people: 4, sources: [source('direct', 2)] },
            { area: 'system', calls: 1, cost: 0.2, people: 9, sources: [] },
        ];
        expect(foldAreas(areas)).toEqual(web.foldAreas(areas));
    });
});
