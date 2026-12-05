/**
 * The incognito switch of a new chat (the web's IncognitoToggle): a labelled
 * pill above the composer. It is only offered while the chat has no message in
 * it: a conversation that has started is either stored or it is not, and there
 * is no honest way to change that halfway. A new chat always starts normal.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { Chip, Icon } from '@/shared/ui';

export function IncognitoToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
    const t = useTranslation();
    const theme = useTheme();
    return (
        <Chip
            label={t('incognito.toggle_label', 'Incognito chat')}
            selected={on}
            onPress={() => onChange(!on)}
            icon={<Icon name="Ghost" size={12} color={on ? theme.colors.accentText : theme.colors.textSecondary} />}
            accessibilityHint={
                on
                    ? t('incognito.toggle_hint_on', 'Incognito is on. Click to turn it off before you send the first message')
                    : t('incognito.toggle_hint_off', 'Start an incognito chat: nothing is saved and no memory is used')
            }
        />
    );
}
