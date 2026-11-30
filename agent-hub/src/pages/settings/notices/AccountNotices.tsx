import { ThemeMovedNotice } from '@/components/appearance/ThemeMovedNotice';
import { RetiredSettingsNotice, type RetiredSettingsUser } from './RetiredSettingsNotice';

/**
 * The one-time notices about a member's own settings, shown anywhere in the
 * app: a personal theme that is no longer offered, and the retired Simple
 * Mode and chat-history settings.
 */
export function AccountNotices({ user }: { user: RetiredSettingsUser | null | undefined }) {
    return (
        <>
            <ThemeMovedNotice />
            <RetiredSettingsNotice user={user} />
        </>
    );
}
