// The "Allow automations" switch of one encryption scope (api/queries/scopeEncryption.ts). Shown only where it can
// be switched: on zero-knowledge encryption. On every other tier the server always keeps access, so there is
// nothing to choose and the row stays away.

import type { ReactNode } from 'react';
import Toggle from '@/components/shared/Toggle';
import useTranslation from '@/hooks/useTranslation';
import { useScopeEscrowQuery, useSetScopeEscrow, type EncryptionScope } from '@/api/queries/scopeEncryption';

type T = ReturnType<typeof useTranslation>['t'];

function helpText(t: T, kind: EncryptionScope['kind']): string {
    if (kind === 'project') return t('encryption.automations.help_project', 'Automations, scheduled jobs and other background work can open this project\'s encrypted content. Off: only members who are signed in can, and background work on this project stops with a notice instead.');
    if (kind === 'app') return t('encryption.automations.help_app', 'The app\'s automations, record triggers and mailbox hooks can open its encrypted data. Off: only people using the app can, and background work on it stops with a notice instead.');
    return t('encryption.automations.help_me', 'Your automations and scheduled jobs can open your own encrypted data while you are away. Off: only you, signed in, can, and those jobs stop with a notice instead.');
}

/** Why the switch is greyed out. A person's own data is always theirs to switch. */
function notYoursText(t: T, kind: EncryptionScope['kind']): string | null {
    if (kind === 'project') return t('encryption.automations.only_owner_project', 'Only the owner or an organisation admin can change this.');
    if (kind === 'app') return t('encryption.automations.only_owner_app', 'Only the owner of the app can change this.');
    return null;
}

export interface AllowAutomationsSettingProps {
    scope: EncryptionScope;
    /** The asker may switch it (the route checks again). */
    canChange: boolean;
    testId?: string;
    /** The host's frame (a card, a section) around the row; drawn only when there is a row to show. */
    wrap?: (row: ReactNode) => ReactNode;
}

export default function AllowAutomationsSetting({ scope, canChange, testId = 'allow-automations', wrap = (row) => row }: AllowAutomationsSettingProps) {
    const { t } = useTranslation();
    const view = useScopeEscrowQuery(scope);
    const setEscrow = useSetScopeEscrow(scope);
    const data = view.data;
    if (!data || data.fixed || data.pending) return null;

    const label = t('encryption.automations.title', 'Allow automations');
    const notYours = canChange ? null : notYoursText(t, scope.kind);
    return wrap(
        <div data-testid={testId}>
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--text-primary)] m-0">{label}</p>
                    <p className="text-xs text-[var(--text-tertiary)] m-0 mt-0.5">{helpText(t, scope.kind)}</p>
                    {data.keptOn && (
                        <p className="text-xs text-[var(--text-tertiary)] m-0 mt-1" data-testid={`${testId}-kept-on`}>
                            {t('encryption.automations.kept_on', 'On because this content existed before the setting did. You can turn it off.')}
                        </p>
                    )}
                    {notYours && <p className="text-xs text-[var(--text-tertiary)] m-0 mt-1">{notYours}</p>}
                </div>
                <Toggle
                    checked={data.allowAutomations}
                    onChange={(next) => setEscrow.mutate(next)}
                    disabled={!canChange || setEscrow.isPending}
                    ariaLabel={label}
                />
            </div>
            {setEscrow.error && (
                <p role="alert" className="text-xs text-[var(--error-ink)] m-0 mt-2">
                    {t('encryption.automations.failed', 'The setting could not be changed. Try again.')}
                </p>
            )}
        </div>,
    );
}
