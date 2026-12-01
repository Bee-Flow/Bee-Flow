// What of More a person has (useMoreAccess): the rights, and for what colleagues publish also that there is
// something to open. The network is the seam.
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import EntitlementsContext from '@/components/licensing/EntitlementsContext';
import LicenseContext from '@/components/licensing/LicenseContext';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch, type RecordedCall } from '@/test/recordingFetch';
import scopedStorage from '@/utils/scopedStorage';
import { useMoreAccess } from './useMoreAccess';

type LicenseValue = React.ComponentProps<typeof LicenseContext.Provider>['value'];
type EntitlementsValue = React.ComponentProps<typeof EntitlementsContext.Provider>['value'];

let answers: Record<string, unknown>;
let calls: RecordedCall[];
const asked = (path: string) => calls.some((c) => c.url.includes(path));

function open({ licensed = true, isMobile = false, permissions = ['use_apps', 'use_forms', 'use_meeting_notes'] } = {}) {
    const Query = queryWrapper();
    const license = { hasFeature: () => licensed } as unknown as LicenseValue;
    const entitlements = { can: () => licensed, orgHas: () => licensed } as unknown as EntitlementsValue;
    return renderHook(() => useMoreAccess({
        user: { id: 'u1', organizationId: 'o1', canUseFeature: { automations: true, meeting_notes: true } },
        hasPermission: (p) => permissions.includes(p), isMobile,
    }), {
        wrapper: ({ children }: { children: React.ReactNode }) => (
            <Query><LicenseContext.Provider value={license}><EntitlementsContext.Provider value={entitlements}>{children}</EntitlementsContext.Provider></LicenseContext.Provider></Query>
        ),
    });
}

beforeEach(() => {
    localStorage.clear();
    scopedStorage.setCurrentUser('u1');
    answers = {};
    calls = stubRecordingFetch(({ url }) => {
        const hit = Object.keys(answers).find((path) => url.split('?')[0].endsWith(path));
        return hit ? jsonResponse(answers[hit]) : jsonResponse({});
    });
    return () => vi.unstubAllGlobals();
});

describe('useMoreAccess', () => {
    it('counts a form only when this person can fill it in', async () => {
        answers['/api/automation/forms'] = { forms: [{ id: 'f1', title: 'For others', canOpen: false, live: true }, { id: 'f2', title: 'Paused', canOpen: true, live: false }] };
        const { result, unmount } = open();
        await waitFor(() => expect(asked('/api/automation/forms')).toBe(true));
        await waitFor(() => expect(scopedStorage.getItem('sidebar_has_forms')).toBe('0'));
        expect(result.current.access.forms).toBe(false);
        unmount();
        answers['/api/automation/forms'] = { forms: [{ id: 'f3', title: 'Mine to fill in', canOpen: true, live: true }] };
        const again = open();
        await waitFor(() => expect(again.result.current.access.forms).toBe(true));
    });

    it('offers webpages only when there is one to open, not for the right to make them', async () => {
        answers['/api/webpages'] = { webpages: [] };
        const { result, unmount } = open({ permissions: ['use_webpages'] });
        await waitFor(() => expect(scopedStorage.getItem('sidebar_has_webpages')).toBe('0'));
        expect(result.current.access.webpages).toBe(false);
        unmount();
        answers['/api/webpages'] = { webpages: [{ id: 'w1', name: 'Quote status' }] };
        const again = open({ permissions: [] });
        await waitFor(() => expect(again.result.current.access.webpages).toBe(true));
    });

    it('trusts what it saw last time until the first answer', () => {
        scopedStorage.setItem('sidebar_has_forms', '1');
        expect(open().result.current.access.forms).toBe(true);
    });

    it('asks nothing without the licence, and no webpages on a phone', () => {
        open({ licensed: false });
        expect(calls).toEqual([]);
        open({ isMobile: true });
        expect(asked('/api/webpages')).toBe(false);
    });
});
