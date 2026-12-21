/**
 * Compare the actual manual draft with the web's pure initializer. The
 * navigation and network entry points depend on browser modules, so only
 * their wiring is checked as text.
 */

import fs from 'node:fs';
import path from 'node:path';

import { newFlowSeed } from './seed';
import { defaultFormDeclaration } from '../model/formDefaults';

const AGENT_HUB = path.resolve(__dirname, '../../../../../agent-hub/src');
const read = (rel: string) => fs.readFileSync(path.join(AGENT_HUB, rel), 'utf8');
/* eslint-disable-next-line @typescript-eslint/no-require-imports */
const { emptyAutomationDefinition } = require(path.join(AGENT_HUB, 'api/queries/automation/emptyDefinition.ts'));
const CREATE_DRAFT = read('api/queries/automation/createDraft.ts');
const GATES = read('components/admin/Studio/studioGates.ts');
const BARREL = read('components/admin/Studio/studioApps.tsx');

describe('the new-automation seed', () => {
    it('is the web draft body: schemaVersion 1, a manual trigger, empty steps, edges and vars', () => {
        expect(CREATE_DRAFT).toContain('export async function createAutomationDraft');
        expect(CREATE_DRAFT).toContain('definition: { ...emptyAutomationDefinition(), ...(trigger ? { trigger } : {}) }');
        expect(newFlowSeed()).toEqual(emptyAutomationDefinition());
        expect(newFlowSeed()).toEqual({
            schemaVersion: 1,
            trigger: { id: 'trg', type: 'trigger', kind: 'manual', output: {} },
            steps: [],
            edges: [],
            vars: {},
        });
    });

    it('a form is the same body with the web form trigger', () => {
        expect(GATES).toContain('export async function createFormAutomation');
        const body = GATES.slice(GATES.indexOf('export async function createFormAutomation'));
        // The form goes through the same createAutomationDraft as the manual seed.
        expect(body).toContain("await import('@/api/queries/automation/createDraft')");
        expect(body).toContain('return createAutomationDraft(ctx, {');
        expect(body).toContain(
            "trigger: { id: 'trg', type: 'trigger', kind: 'form', form: { ...form, title: title || form.title, ...(collect ? { collect: true } : {}) }, output: {} },",
        );
        const seeded = newFlowSeed('form', { title: 'Intake', collect: true });
        expect(seeded.trigger).toEqual({
            id: 'trg',
            type: 'trigger',
            kind: 'form',
            form: { ...defaultFormDeclaration(), title: 'Intake', collect: true },
            output: {},
        });
        expect(newFlowSeed('form').trigger?.form?.title).toBe(defaultFormDeclaration().title);
    });

    it('studioApps.jsx still hands out both helpers', () => {
        expect(BARREL).toMatch(/export \{[^}]*\bcreateFormAutomation\b[^}]*\} from '\.\/studioGates';/);
        expect(BARREL).toMatch(/export async function createAutomationDraft\(ctx[^,]*, options[^)]*\) \{/);
        expect(BARREL).toContain("await import('@/api/queries/automation/createDraft')");
    });
});
