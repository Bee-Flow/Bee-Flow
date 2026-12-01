import { describe, expect, it } from 'vitest';
import { canSeeApps } from './appsAccess';

const yes = () => true;
const no = () => false;
const only = (...ids: string[]) => (id: string) => ids.includes(id);

describe('canSeeApps: using an app is not building one', () => {
    it('somebody outside the App Studio group sees the apps when the organisation has App Studio', () => {
        expect(canSeeApps({ can: no, orgHas: only('app_studio'), hasPermission: only('use_apps') })).toBe(true);
    });

    it('a person with the grant sees them too', () => {
        expect(canSeeApps({ can: only('app_studio'), orgHas: no, hasPermission: only('use_apps') })).toBe(true);
    });

    it('an organisation without App Studio has no apps', () => {
        expect(canSeeApps({ can: no, orgHas: no, hasPermission: yes })).toBe(false);
    });

    it('a role without use_apps sees none', () => {
        expect(canSeeApps({ can: yes, orgHas: yes, hasPermission: no })).toBe(false);
    });
});
