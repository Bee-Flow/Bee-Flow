/**
 * The mail accounts a person may be shown in the connectors editor: read from the settings
 * payload every app picker already loads (hooks/useAvailableProviders), so it adds no
 * request of its own. Used only where a mailbox is chosen or edited.
 */
import { useMemo } from 'react';
import { useAvailableProviders } from '@/hooks/useAvailableProviders';
import { mailAccountsFrom } from './mailboxFileImport';
import type { MailAccounts } from './mailboxFileImport';

export { signedInAccountName } from './mailboxFileImport';

export function useMailAccounts(): MailAccounts {
    const providers = useAvailableProviders();
    return useMemo(() => mailAccountsFrom(providers), [providers]);
}
