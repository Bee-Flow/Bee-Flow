// Which providers the member interface may name (useAvailableProviders). The network is the seam:
// the settings read every app picker makes, answered per test.
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type React from 'react';
import { SessionProvider } from '@/authedApp/SessionContext';
import type { AuthedUser } from '@/AuthedApp.types';
import { queryWrapper } from '@/test/queryWrapper';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import { availableProvidersFrom } from '@/utils/availableProviders';
import { useAvailableProviders } from './useAvailableProviders';

let settings: { status: number; body: unknown };

function open(user: object | null = { id: 'u1' }) {
    const Query = queryWrapper();
    return renderHook(() => useAvailableProviders(), {
        wrapper: ({ children }: { children: React.ReactNode }) => (
            <Query><SessionProvider user={user as AuthedUser | null}>{children}</SessionProvider></Query>
        ),
    });
}

beforeEach(() => {
    settings = { status: 200, body: {} };
    stubRecordingFetch(({ url }) => (url.includes('/ai/user-settings') ? jsonResponse(settings.body, settings.status) : jsonResponse({})));
});

afterEach(() => { vi.unstubAllGlobals(); });

describe('useAvailableProviders', () => {
    it('names only Microsoft for a person signed in with Microsoft in an organisation that allows everything', async () => {
        settings.body = { isMicrosoftUser: true, isGoogleUser: false, orgEnabledIntegrations: null };
        const { result } = open();
        await waitFor(() => expect(result.current.known).toBe(true));
        expect(result.current.inUse).toEqual(['microsoft']);
        expect(result.current.uses('google')).toBe(false);
        expect(result.current.uses('nextcloud')).toBe(false);
    });

    it('names only Google for a Google sign-in, the other way round', async () => {
        settings.body = { isGoogleUser: true, isMicrosoftUser: false, orgEnabledIntegrations: null };
        const { result } = open();
        await waitFor(() => expect(result.current.known).toBe(true));
        expect(result.current.inUse).toEqual(['google']);
        expect(result.current.uses('microsoft')).toBe(false);
    });

    it('names Nextcloud for a person whose organisation is bound to one', async () => {
        settings.body = { orgEnabledIntegrations: ['outlook'] };
        const { result } = open({ id: 'u1', ncOrg: { instanceId: 'nc-1' } });
        await waitFor(() => expect(result.current.known).toBe(true));
        expect(result.current.inUse).toEqual(['nextcloud']);
    });

    it('names nothing before the read answers, and nothing when it fails', async () => {
        settings = { status: 500, body: {} };
        const { result } = open();
        expect(result.current.known).toBe(false);
        expect(result.current.inUse).toEqual([]);
        await waitFor(() => expect(result.current.offers('google')).toBe(true));
        expect(result.current.inUse).toEqual([]);
    });
});

describe('availableProvidersFrom', () => {
    it('lets the organisation list close a provider the person signed in with', () => {
        const answer = availableProvidersFrom({ isGoogleUser: true, orgEnabledIntegrations: ['outlook', 'onedrive'] });
        expect(answer.inUse).toEqual([]);
        expect(answer.offered).toEqual(['microsoft']);
    });

    it('counts a Microsoft connection next to another sign-in as Microsoft in use', () => {
        const answer = availableProvidersFrom({ isGoogleUser: true, hasMicrosoftConnection: true, orgEnabledIntegrations: null });
        expect(answer.inUse).toEqual(['microsoft', 'google']);
    });

    it('names Fireflies only with a key the organisation allows', () => {
        expect(availableProvidersFrom({ hasFirefliesKey: true, orgEnabledIntegrations: ['fireflies'] }).inUse).toEqual(['fireflies']);
        expect(availableProvidersFrom({ hasFirefliesKey: true, orgEnabledIntegrations: ['gmail'] }).inUse).toEqual([]);
        expect(availableProvidersFrom({ hasFirefliesKey: false, orgEnabledIntegrations: null }).inUse).toEqual([]);
    });

    it('offers what the list names, and everything without a list', () => {
        expect(availableProvidersFrom({ orgEnabledIntegrations: ['gmail'] }).offered).toEqual(['google']);
        expect(availableProvidersFrom({ orgEnabledIntegrations: null }).offered).toEqual(['microsoft', 'google', 'nextcloud', 'fireflies']);
    });
});
