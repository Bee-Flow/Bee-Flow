import { describe, expect, it } from 'vitest';
import type { ActivityItem } from '@/api/studioWarehouseActivity';
import { countsText } from '../activity/activityText';
import { heldFate, modelRunPill } from './ModelTablePanel';

const t = (_key: string, fallback: string, values: Record<string, string | number> = {}) => fallback.replace(/\{(\w+)\}/g, (_m, k: string) => String(values[k] ?? ''));
const held = { status: 'failed', errorCode: 'check_held' } as Parameters<typeof modelRunPill>[0];

describe('a held run', () => {
    it('says what became of it', () => {
        expect(modelRunPill(held, t, heldFate([{ trigger: 'manual' }], 0, true)).label).toBe('Waits for you');
        expect(modelRunPill(held, t, heldFate([{ trigger: 'manual' }], 0, false)).label).toBe('Turned down');
        expect(modelRunPill(held, t, heldFate([{ trigger: 'approved' }, { trigger: 'manual' }], 1, false)).label).toBe('Let through');
        expect(modelRunPill(held, t, heldFate([{ trigger: 'schedule' }, { trigger: 'manual' }], 1, false)).label).toBe('Held');
    });

    it('shows what a let-through run changed', () => {
        const item = { kind: 'refresh', trigger: 'approved', rows: 5, inserted: 2, updated: 1, deleted: 3, rejected: 0 } as ActivityItem;
        expect(countsText(item, t)).toBe('5 rows · 2 new · 1 changed · 3 gone');
        expect(countsText({ ...item, trigger: 'schedule' }, t)).toBe('5 rows');
    });
});
