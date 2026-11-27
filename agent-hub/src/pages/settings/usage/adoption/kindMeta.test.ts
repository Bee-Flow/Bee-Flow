// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { FolderKanban, Users } from 'lucide-react';
import { kindMeta } from './kindMeta';

const t = (_key: string, fallback: string) => fallback;

describe('kindMeta', () => {
    it('names projects as their own kind, with the projects glyph', () => {
        const meta = kindMeta('project', t);
        expect(meta.label).toBe('Projects');
        expect(meta.icon).toBe(FolderKanban);
    });

    it('keeps cowork on its own glyph and an unknown kind on its raw id', () => {
        expect(kindMeta('cowork', t).icon).toBe(Users);
        expect(kindMeta('nope', t).label).toBe('nope');
    });
});
