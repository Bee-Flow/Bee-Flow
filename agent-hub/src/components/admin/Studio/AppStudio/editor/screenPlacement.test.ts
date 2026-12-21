import { describe, expect, it } from 'vitest';
import { singleCodeNode } from '@shared/appDefinition/codeOps.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import type { AppDefinition } from '../inspector/appDefinition';
import { limits } from '../runtime/catalogSnapshot.generated.json';
import { BLANK_APP } from '../state/sampleDefinitions';
import { MAX_SCREENS } from '../state/structureOps';
import { blankScreen, visualScreen } from './screenPlacement';

const t: TranslateFn = (_key, fallback) => String(fallback);
const name = 'MySummary';
const declaration = { label: 'Summary', visual: true };
const draft: AppDefinition = { ...BLANK_APP, codeComponents: { [name]: declaration } };
const placement = { name, targetId: draft.homeScreenId! };

describe('Full screen placement', () => {
    it('never promotes a missing, legacy, ambiguous or disabled component', () => {
        for (const def of [
            BLANK_APP,
            { ...draft, code: { off: 'Off' } },
            { ...draft, codeComponents: { [name]: { label: 'Summary' } } },
            { ...draft, codeComponents: { [name]: { visual: 'true' } } },
            { ...draft, codeComponents: Object.create(draft.codeComponents!) },
        ]) expect(visualScreen(def, placement, t)).toBeNull();
    });

    it('refuses to insert into a public, populated or missing target, or to discard another section', () => {
        const id = placement.targetId;
        const section = { id: 'sec_available', children: [] };
        for (const def of [
            { ...draft, publicAccess: { entryScreenId: id } },
            { ...draft, publicAccess: { screenIds: [id] } },
            { ...draft, screens: [] },
            { ...draft, screens: [{ id, sections: [section, { ...section, id: 'sec_two' }] }] },
            { ...draft, screens: [{ id, sections: [{ ...section, children: [{ id: 'cmp_keep', type: 'text' }] }] }] },
            { ...draft, screens: [{ id, kind: 'dashboard', sections: [] }] },
        ]) expect(visualScreen(def, placement, t)).toBeNull();
        expect(BLANK_APP.screens![0].sections![0].children).toEqual([]);
    });

    it('adds a section if needed without changing a screen trigger or its identity', () => {
        const page = { id: placement.targetId, name: 'Activity', onOpen: 'act_open', sections: [] };
        const target = visualScreen({ ...draft, screens: [page] }, placement, t)!;
        expect(target.screenId).toBe(page.id);
        const inserted = target.def.screens![0];
        expect(inserted).toMatchObject({ name: page.name, onOpen: page.onOpen, kind: 'code' });
        expect(singleCodeNode(inserted)?.props).toMatchObject({ component: name });
    });

    it('never creates a partial or duplicate component on a build response mismatch', () => {
        const created = { name, declaration, pin: { tree: 'tree', build: 'build', schema: 'schema' } };
        expect(visualScreen(draft, { ...placement, created }, t)).toBeNull();
        for (const response of [
            { ...created, name: 'Another' },
            { ...created, declaration: { visual: false } },
            { ...created, pin: { ...created.pin, build: '' } },
        ]) expect(visualScreen(BLANK_APP, { ...placement, created: response }, t)).toBeNull();
        expect(BLANK_APP.codeComponents).toBeUndefined();
        expect(BLANK_APP.code).toBeUndefined();
    });

    it('honours the same limit for blank and full screens while allowing an existing empty page to be filled', () => {
        const screens = Array.from({ length: MAX_SCREENS }, (_, i) => ({ id: 'scr_' + i, name: 'View ' + i }));
        const app = { ...draft, screens, homeScreenId: screens[0].id };
        expect(blankScreen(app, t)).toBeNull();
        expect(visualScreen(app, { name, targetId: null }, t)).toBeNull();
        const result = visualScreen(app, { name, targetId: screens[1].id }, t)!;
        expect(result.def.screens).toHaveLength(MAX_SCREENS);
        expect(result.def.screens![1].kind).toBe('code');
        expect(result.def.screens![0]).toBe(screens[0]);
    });

    it('deduplicates long titles inside the schema limit without splitting a Unicode character', () => {
        const prefix = 'T'.repeat(limits.MAX_NAME_LEN - 3);
        const label = prefix + '📆x';
        const source = blankScreen(BLANK_APP, t, label)!.def;
        const copy = blankScreen(source, t, label)!.def;
        const last = copy.screens!.at(-1)!;
        expect(last.name).toBe(prefix + ' 2');
        expect(last.name!.length).toBeLessThanOrEqual(limits.MAX_NAME_LEN);
    });
});
