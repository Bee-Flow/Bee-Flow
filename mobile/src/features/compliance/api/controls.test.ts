import { readControls } from './controls';

const settings = {
    organizationId: 'oak',
    revision: 'ab'.repeat(32),
    enabled: false,
    canManage: true,
    frameworks: [
        { id: 'gdpr', locked: null, enabled: false, active: false, savedEnabled: true, draftEnabled: false },
        { id: 'iso27001', locked: 'ceiling', enabled: false, active: false },
    ],
};

it('reads a paused organisation, a draft and a framework outside the licence independently', () => {
    const controls = readControls(settings, 'oak');
    expect(controls.enabled).toBe(false);
    expect(controls.frameworks[0]).toMatchObject({ saved: true, draft: false, locked: null });
    expect(controls.frameworks[1]?.locked).toBe('ceiling');
    expect(readControls({ ...settings, canManage: 'true' }, 'oak').canManage).toBe(false);
});

it('refuses another organisation, a missing version and unrecognised switches', () => {
    expect(() => readControls(settings, 'pine')).toThrow();
    expect(() => readControls({ ...settings, revision: '' }, 'oak')).toThrow();
    expect(() => readControls({ ...settings, enabled: 'true' }, 'oak')).toThrow();
    expect(() => readControls({ ...settings, frameworks: [{ enabled: false }] }, 'oak')).toThrow();
});

it('requires explicit permission to publish the shared host’s security.txt', () => {
    expect(readControls(settings, 'oak').canPublishSecurityTxt).toBe(false);
    expect(readControls({ ...settings, canPublishSecurityTxt: 'true' }, 'oak').canPublishSecurityTxt).toBe(false);
    expect(readControls({ ...settings, canPublishSecurityTxt: true }, 'oak').canPublishSecurityTxt).toBe(true);
});
