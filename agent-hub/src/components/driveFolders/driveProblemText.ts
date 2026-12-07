// The sentence for a refusal from a drive: what happened and what the person can do, in their language. Never the
// server's own text and never "something went wrong": an unknown refusal says the drive could not be opened.

import type { TranslateFn } from '@/hooks/useTranslation';
import { driveProblemOf, type DriveProblem, type DriveProvider } from '@/api/queries/driveFolders';
import { providerName } from './driveLook';

/** Codes whose sentence needs nothing but the provider's name. */
const SIMPLE: Readonly<Record<string, string>> = {
    drive_locked: 'documents_drives.problem.locked',
    drive_no_access: 'documents_drives.problem.gone',
    drive_connection_not_found: 'documents_drives.problem.gone',
    drive_provider_off: 'documents_drives.problem.provider_off',
    drive_own_not_allowed: 'documents_drives.problem.provider_off',
    drive_location_removed: 'documents_drives.problem.provider_off',
    drive_not_in_audience: 'documents_drives.problem.location_unknown',
    drive_location_unknown: 'documents_drives.problem.location_unknown',
    drive_folder_encrypted: 'documents_drives.problem.encrypted',
    drive_shared_location_only: 'documents_drives.problem.shared_only',
    // Only a drive that is down or a connection that failed is "can't be reached": a sign-in that no longer works and
    // an answer Bee Flow refuses each say so, as trying again changes neither.
    drive_unavailable: 'documents_drives.problem.unreachable',
    drive_unreachable: 'documents_drives.problem.account_unreachable',
    drive_unexpected_answer: 'documents_drives.problem.unexpected_answer',
    drive_file_too_large: 'documents_drives.problem.too_large',
    drive_integration_off: 'documents_drives.problem.integration_off',
    drive_scope_denied: 'documents_drives.problem.scope_denied',
    drive_instance_changed: 'documents_drives.problem.instance_changed',
    drive_connection_limit: 'documents_drives.problem.limit',
    drive_page_invalid: 'documents_drives.problem.page_invalid',
    drive_not_a_folder: 'documents_drives.problem.not_a_folder',
};

/** Where the refusal happened: at the top of a connected folder a missing folder means it moved or went away. */
export type ProblemPlace = 'root' | 'other';

function addressRefused(t: TranslateFn, p: DriveProblem, name: string): string {
    if (!p.operator) return t('documents_drives.problem.address_refused_member', { provider: name });
    return p.host
        ? t('documents_drives.problem.address_refused_operator', { provider: name, host: p.host })
        : t('documents_drives.problem.address_refused_operator_any', { provider: name });
}

/** When and where a problem happened: `at` (ms) for the throttled "until" time, `place` for a missing folder. */
export interface ProblemContext { locale: string; at: number; place?: ProblemPlace }

/** The sentence for a problem. */
export function problemSentence(t: TranslateFn, p: DriveProblem, provider: DriveProvider, { locale, at, place = 'other' }: ProblemContext): string {
    const name = providerName(t, provider);
    if (p.code === 'drive_throttled') {
        const seconds = p.retryAfterSeconds ?? 10;
        const time = new Date(at + seconds * 1000).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        return t('documents_drives.problem.throttled', { provider: name, seconds, time });
    }
    if (p.code === 'drive_not_connected') {
        return t(p.reason === 'needs_reauth' ? 'documents_drives.problem.reauth' : 'documents_drives.problem.not_connected', { provider: name });
    }
    if (p.code === 'drive_address_refused') return addressRefused(t, p, name);
    if (p.code === 'drive_no_access' && place === 'root') return t('documents_drives.problem.root_gone', { provider: name });
    if (p.code && Object.hasOwn(SIMPLE, p.code)) return t(SIMPLE[p.code], { provider: name });
    return t('documents_drives.problem.failed', { provider: name });
}

/** The sentence for an error thrown by a drive request. */
export function driveErrorText(t: TranslateFn, err: unknown, provider: DriveProvider, locale: string): string {
    return problemSentence(t, driveProblemOf(err), provider, { locale, at: Date.now() });
}
