import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextcloudSsoTab } from './SsoProviderTabs';
import type { SsoProvidersState } from './useSsoProviders';

function fakeSso(): SsoProvidersState {
    return {
        providers: {
            nextcloud: { enabled: true, url: 'https://cloud.example', clientId: 'abc', clientSecretSet: true },
            google: { enabled: false, clientId: '', clientSecretSet: false },
            microsoft: { enabled: false, clientId: '', clientSecretSet: false },
        },
        secrets: { nextcloud: '', google: '', microsoft: '' },
        setSecrets: vi.fn(), connectionSecrets: {}, setConnectionSecret: vi.fn(), setConnections: vi.fn(),
        loading: false, saving: {}, testing: {}, testReports: {}, message: null, setMessage: vi.fn(),
        redirectBase: 'https://flow.example', handleSaveProvider: vi.fn(async () => {}), handleTestProvider: vi.fn(async () => {}),
        updateProviderField: vi.fn(),
    } as unknown as SsoProvidersState;
}

describe('the SSO provider forms', () => {
    it('tie every visible label to its field', () => {
        const { container } = render(<NextcloudSsoTab sso={fakeSso()} />);
        expect(screen.getByLabelText('Nextcloud URL')).toHaveValue('https://cloud.example');
        const inputs = Array.from(container.querySelectorAll('input'));
        expect(inputs).toHaveLength(3);
        for (const input of inputs) expect(input.labels).toHaveLength(1);
        const secret = container.querySelector('input[type="password"]') as HTMLInputElement;
        expect(secret.id).not.toBe('');
    });
});
