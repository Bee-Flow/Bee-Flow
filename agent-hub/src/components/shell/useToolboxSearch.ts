import { useMemo } from 'react';
import { canSeeApps, canSeeForms } from '@/authedApp/appsAccess';
import { usePublishedForms } from '@/api/queries/automationForms';
import { usePublishedStudioApps } from '@/api/queries/publishedStudioApps';
import type { SearchHit } from '@/api/queries/shellSearch';
import { studioAppsApi } from '../admin/Studio/AppStudio/studioAppsApi';
import { useEntitlements } from '../licensing/EntitlementsContext';
import { useLicenseContext } from '../licensing/LicenseContext';

/**
 * The Toolbox in the search (Tom, 2026-11-29: every item of the Toolbox is found there too). The published apps and
 * forms are read through the same lists the Toolbox shows, behind the same gates (authedApp/appsAccess), and matched
 * by name and description here; webpages come from the server's search (kind `webpages`).
 */
export interface ToolboxSearchAccess { apps: boolean; forms: boolean }

type CanSeeFormsUser = Parameters<typeof canSeeForms>[0]['user'];

/** Who may find which Toolbox kind: the Toolbox's own gates. */
export function useToolboxSearchAccess(user: CanSeeFormsUser, hasPermission: (perm: string) => boolean): ToolboxSearchAccess {
    const { can } = useEntitlements();
    const { hasFeature } = useLicenseContext();
    return { apps: canSeeApps({ can, hasPermission }), forms: canSeeForms({ user, hasLicenseFeature: hasFeature, hasPermission }) };
}

interface Named { id: string; name?: string; title?: string; description?: string | null }

/** The rows whose name or description holds the term: a name that starts with it first. */
function matching(rows: readonly Named[] | null | undefined, term: string): SearchHit[] {
    const needle = term.toLowerCase();
    const hits: Array<SearchHit & { starts: number }> = [];
    for (const row of rows || []) {
        const name = row.name || row.title || '';
        const description = row.description || '';
        if (!name.toLowerCase().includes(needle) && !description.toLowerCase().includes(needle)) continue;
        hits.push({ id: String(row.id), name, snippet: description || null, starts: name.toLowerCase().startsWith(needle) ? 0 : 1 });
    }
    return hits.sort((a, b) => a.starts - b.starts).map(({ starts: _starts, ...hit }) => hit);
}

/**
 * The Toolbox kinds this person may search, each with its matches (an empty list is "searched, nothing"); no entry
 * for a kind they may not see, or while there is no term.
 */
export function useToolboxSearchHits(term: string, access: ToolboxSearchAccess | null | undefined): Record<string, SearchHit[]> {
    const searching = term.length > 0;
    const appsOn = !!access?.apps && searching;
    const formsOn = !!access?.forms && searching;
    const apps = usePublishedStudioApps(studioAppsApi.listAccessible, null, appsOn);
    const forms = usePublishedForms<Named>(formsOn);
    return useMemo(() => {
        const out: Record<string, SearchHit[]> = {};
        if (appsOn && apps.data) out.toolboxApps = matching(apps.data as Named[], term);
        if (formsOn && forms.data) out.forms = matching(forms.data, term);
        return out;
    }, [appsOn, formsOn, apps.data, forms.data, term]);
}
