import { useState } from 'react';
import { navigate } from '@/router/history';
import { useTranslation } from '@/hooks/useTranslation';
import { Toast } from '@/ui/Toast';
import { useTheme } from './ThemeContext';
import { themeMovedMessage } from './themeMovedMessage';

/**
 * Once, anywhere in the app: a member whose personal theme is no longer
 * offered is told what they have now, with a way to Appearance. Dismissing
 * it, or choosing a theme there, tells the server the notice was seen, so it
 * does not come back on another device.
 */
export function ThemeMovedNotice() {
    const { t } = useTranslation();
    const theme = useTheme();
    const [hidden, setHidden] = useState(false);
    if (hidden || theme.loading || !theme.themeMovedFrom) return null;

    const seen = () => {
        setHidden(true);
        theme.setUserOverride({ themeNoticeSeen: true }).catch(() => { /* shown again next time */ });
    };
    return (
        <Toast
            message={themeMovedMessage(t, theme.themeMovedFrom, theme.preset)}
            action={{
                label: t('ui_kit.theme_moved.open', 'Appearance'),
                onClick: () => {
                    seen();
                    navigate('/app/settings/appearance', { state: { page: 'settings' } });
                },
            }}
            onDismiss={seen}
        />
    );
}
