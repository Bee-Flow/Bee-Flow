import { describe, expect, it } from 'vitest';

import type { TranslateFn } from '../hooks/useTranslation';
import { CLIENT_UPDATE_CODE, clientUpdateText, clientUpdateTextForCode } from './clientUpdate';
import { ApiError } from './client';
import { securityKeyErrorCode } from './queries/securityKeys';
import { securityKeyMessage } from '../components/mfa/securityKeyMessages';

// A translate that shows which key was asked for.
const t = ((key: string) => `[${key}]`) as TranslateFn;

describe('the answer to a build the server no longer accepts', () => {
    it('is worded from the code of the answer body', () => {
        expect(clientUpdateText(t, { error: 'Update required', code: CLIENT_UPDATE_CODE })).toBe('[login.client_update_required]');
        expect(clientUpdateTextForCode(t, CLIENT_UPDATE_CODE)).toBe('[login.client_update_required]');
    });

    it('is null for any other answer, so the caller keeps its own words', () => {
        expect(clientUpdateText(t, { error: 'Invalid credentials', code: 'invalid_credentials' })).toBeNull();
        expect(clientUpdateText(t, { error: 'no code' })).toBeNull();
        expect(clientUpdateText(t, null)).toBeNull();
        expect(clientUpdateText(t, 'client_update_required')).toBeNull();
        expect(clientUpdateTextForCode(t, undefined)).toBeNull();
    });

    it('reads the same from a refused security key call', () => {
        const refused = new ApiError('Update required', { status: 426, body: { code: CLIENT_UPDATE_CODE } });
        expect(securityKeyErrorCode(refused)).toBe(CLIENT_UPDATE_CODE);
        expect(securityKeyMessage(securityKeyErrorCode(refused), t)).toBe('[login.client_update_required]');
    });
});
