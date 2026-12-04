import { describe, it, expect } from 'vitest';
import * as adminUi from './adminUi';
import * as legacy from '@/components/mcpLibrary/ui';
import { FOCUS_RING } from '@/ui/cx';

describe('adminUi class kit', () => {
    it('is still reachable through the old mcpLibrary/ui path', () => {
        expect(Object.keys(legacy).sort()).toEqual(Object.keys(adminUi).sort());
        expect(legacy.CHIP_ERROR).toBe(adminUi.CHIP_ERROR);
    });

    it('builds every recipe from theme tokens: no palette class, no hex, no text-white', () => {
        for (const [name, cls] of Object.entries(adminUi)) {
            expect(typeof cls, name).toBe('string');
            expect(cls, name).not.toMatch(/#[0-9a-f]{3,8}\b|text-white|(?:bg|text|border)-(?:blue|emerald|rose|amber|red|green|gray|slate)-\d/i);
        }
    });

    it('has the chip, alert and dot of every status tone, on the kit soft tone with its ink', () => {
        expect(adminUi.CHIP_ERROR).toContain('bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]');
        expect(adminUi.CHIP_SUCCESS).toContain('bg-[var(--ui-success-soft)] text-[var(--ui-success)]');
        expect(adminUi.CHIP_WARNING).toContain('bg-[var(--ui-warning-soft)] text-[var(--ui-warning)]');
        expect(adminUi.CHIP_INFO).toContain('bg-[var(--ui-info-soft)] text-[var(--ui-info)]');
        expect(adminUi.ALERT_ERROR).toContain('bg-[var(--ui-danger-soft)] text-[var(--ui-danger)]');
        expect(adminUi.DOT_ERROR).toContain('bg-[var(--ui-danger)]');
    });

    it('draws alerts as the Banner does: a soft tone without a border', () => {
        for (const name of ['ALERT_ERROR', 'ALERT_WARNING', 'ALERT_INFO', 'ALERT_SUCCESS'] as const) {
            expect(adminUi[name], name).not.toMatch(/(^|\s)border(\s|-)/);
            expect(adminUi[name], name).toContain('rounded-[var(--ui-radius-md)]');
        }
    });

    it('draws the primary button as the kit primary, the dark fill, at the small control height', () => {
        expect(adminUi.PRIMARY_BTN).toContain('bg-[var(--ui-primary)] text-[var(--ui-on-primary)]');
        for (const name of ['PRIMARY_BTN', 'SECONDARY_BTN', 'QUIET_BTN', 'DANGER_BTN'] as const) {
            expect(adminUi[name], name).toContain('min-h-[var(--ui-height-control-sm)]');
            expect(adminUi[name], name).toContain(FOCUS_RING);
        }
    });

    it('gives inputs the kit field shape and nothing below 12 px, no uppercase eyebrow, no card shadow', () => {
        expect(adminUi.INPUT).toContain('min-h-[var(--ui-height-control)]');
        expect(adminUi.INPUT).toContain('border-[var(--ui-border-strong)]');
        for (const [name, cls] of Object.entries(adminUi)) {
            expect(cls, name).not.toMatch(/text-\[(?:\d|10|11)(?:\.\d+)?px\]|(^|\s)uppercase(\s|$)|tracking-/);
        }
        expect(adminUi.CARD).not.toMatch(/shadow/);
        expect(adminUi.CARD_BUTTON).not.toMatch(/shadow/);
    });
});
