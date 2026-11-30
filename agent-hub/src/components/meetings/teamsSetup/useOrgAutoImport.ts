import { useState } from 'react';
import { orgFormFromAnswer } from '@/components/settings/shared/orgSettingFields';
import { useSaveTeamsNotesOrgSettings, useTeamsNotesOrgSettings, type TeamsNotesSettings } from '@/api/queries/teamsMeetingNotes';

const INHERITABLE = ['source', 'autoImport', 'autoRecordConfig', 'language', 'lookbackHours'] as const;
const EMPTY: TeamsNotesSettings = { source: null, autoImport: null, autoRecordConfig: null, language: null, lookbackHours: null };

/**
 * The organisation's "Import automatically" choice, on the Teams setup page
 * next to organisation-wide import: reaching the meetings and importing them
 * by itself are two settings, and the second one used to live on another page
 * while everything here showed green. `value` is what the switch shows (a
 * draft first), `save()` writes the whole organisation form back with only
 * this field changed (the server rebuilds the document from the body).
 */
export function useOrgAutoImport(orgId: string | null | undefined) {
    const query = useTeamsNotesOrgSettings(orgId);
    const save = useSaveTeamsNotesOrgSettings(orgId);
    const [draft, setDraft] = useState<boolean | null>(null);
    const stored = query.data?.autoImport === true;
    const value = draft ?? stored;
    return {
        /** Known only once the organisation's settings have been read. */
        available: !!orgId && query.isSuccess,
        stored,
        value,
        dirty: draft !== null && draft !== stored,
        set: setDraft,
        saving: save.isPending,
        save: async () => {
            if (draft === null || draft === stored) return;
            // Off hands the choice back to the members, unless the organisation had it off for everyone.
            const autoImport = draft ? true : (query.data?.autoImport === false ? false : null);
            const form: TeamsNotesSettings = { ...EMPTY, ...orgFormFromAnswer(query.data, INHERITABLE), autoImport };
            await save.mutateAsync(form);
            setDraft(null);
        },
    };
}
