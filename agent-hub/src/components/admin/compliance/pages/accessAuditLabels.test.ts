import { describe, expect, it } from 'vitest';
import { actionLabel, metaFor } from './accessAuditLabels';
import EN from '@/i18n/en-defaults';

const english = (_name: string, en: string) => en;
const catalogue = (name: string, en: string) => (EN as Record<string, string>)[name] ?? `missing:${name}:${en}`;

describe('the access log names the actions of connected drive folders', () => {
    const rows: Array<[string, string]> = [
        ['drive.policy.update', 'Folder settings changed'],
        ['drive.policy.disconnect_all', 'All folders disconnected'],
        ['drive.connection.connect', 'Folder connected'],
        ['drive.connection.update', 'Connected folder changed'],
        ['drive.connection.disconnect', 'Folder disconnected'],
    ];
    it.each(rows)('%s reads as "%s", with an entry in the dictionary', (action, words) => {
        expect(actionLabel(action, english)).toBe(words);
        const meta = metaFor(action);
        expect(String(meta['key'])).toMatch(/^compliance\.aa_action_drive_/);
        expect(actionLabel(action, catalogue)).toBe(words);
    });
});
