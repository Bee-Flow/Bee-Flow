/**
 * The three licence features the editor offers or locks, as the web does:
 * `pii_tokenize` (the Replace action), `web_search_guard` (web-search
 * protection and holding data back from outside tools) and
 * `advanced_usage_monitoring` (the activity tab). A locked control is shown
 * disabled with the lock hint; while the entitlements have not answered
 * (`pending`) it is disabled without a hint, so nothing flashes "upgrade".
 */

import { lockHint, useGate, type GateResult, type LockReason } from '@/core/access';
import { useTranslation } from '@/core/i18n';

import type { ShieldDoc } from '../model/types';

export interface Lock {
    open: boolean;
    hint: string | null;
}

function toLock(gate: GateResult, t: ReturnType<typeof useTranslation>): Lock {
    if (gate.visible && !gate.locked) return { open: true, hint: null };
    return { open: false, hint: gate.locked && gate.reason ? lockHint(gate.reason as LockReason, t) : null };
}

export function useShieldLicence(doc: ShieldDoc) {
    const t = useTranslation();
    const tokenize = useGate({ license: 'pii_tokenize', lockOn: 'disable' });
    const webGuard = useGate({ license: 'web_search_guard', lockOn: 'disable' });
    const activity = useGate({ license: 'advanced_usage_monitoring', lockOn: 'disable' });
    const capabilities = doc.raw.capabilities;
    const target = (id: string, fallback: GateResult): Lock => {
        if (!('revision' in doc.raw)) return toLock(fallback, t);
        const permitted = typeof capabilities === 'object' && capabilities !== null
            && (capabilities as Record<string, unknown>)[id] === true;
        return permitted ? { open: true, hint: null }
            : { open: false, hint: t('privacy_compliance.not_in_plan', 'Not included in this plan') };
    };
    return {
        tokenize: target('pii_tokenize', tokenize),
        webGuard: target('web_search_guard', webGuard),
        activity: target('advanced_usage_monitoring', activity),
        customTypes: target('custom_data_types', { visible: true, locked: false, reason: null }),
    };
}

export type ShieldLicence = ReturnType<typeof useShieldLicence>;
