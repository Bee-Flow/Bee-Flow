import { api } from '@/core/api/client';
import { uploadFile } from '@/core/api/xhrUpload';

import { deleteVoiceprint, enrolVoiceprint, getAvailability } from './endpoints';

jest.mock('@/core/api/client', () => jest.requireActual('@/shared/testing/screenMocks').apiClient());
jest.mock('@/core/api/xhrUpload', () => ({ uploadFile: jest.fn() }));

beforeEach(() => jest.resetAllMocks());

describe('voice profile endpoints', () => {
    it('reads the availability, defaulting what is missing', async () => {
        (api.get as jest.Mock).mockResolvedValue({
            available: true,
            enrolled: true,
            voiceprint: { status: 'ready', createdAt: '2026-01-02T00:00:00Z' },
            coverage: { enrolled: '2', members: 5 },
        });
        const read = await getAvailability();
        expect(read.available).toBe(true);
        expect(read.voiceprint).toEqual({ status: 'ready', createdAt: '2026-01-02T00:00:00Z', lastMatchedAt: null, errorCode: null });
        expect(read.coverage).toEqual({ enrolled: 2, members: 5 });
        expect(read.limits).toEqual({ minSeconds: 12, targetSeconds: 25, maxSeconds: 28 });
    });

    it('reads a refused or odd answer as not available', async () => {
        (api.get as jest.Mock).mockResolvedValue('nope');
        expect((await getAvailability()).available).toBe(false);
    });

    it('deletes your own profile', async () => {
        await deleteVoiceprint();
        expect(api.delete).toHaveBeenCalledWith('/api/voiceprints/me');
    });

    it('uploads the clip with consent, language and duration', async () => {
        (uploadFile as jest.Mock).mockResolvedValue({});
        await enrolVoiceprint({ uri: 'file:///a.m4a', fileName: 'a.m4a', mimeType: 'audio/mp4', seconds: 25.4, language: 'nl' });
        const [target, file] = (uploadFile as jest.Mock).mock.calls[0];
        expect(target).toMatchObject({
            path: '/api/voiceprints/me',
            field: 'audio',
            extra: { consent: 'true', language: 'nl', duration_seconds: '25' },
        });
        expect(file).toMatchObject({ uri: 'file:///a.m4a', name: 'a.m4a', mimeType: 'audio/mp4' });
    });
});
