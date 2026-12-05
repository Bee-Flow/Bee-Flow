/**
 * Browse websites, beside Search the internet in the ＋ sheet: Bee may open
 * sites in a browser, for pages a search cannot read. A deeper way onto the
 * internet, so it is never on while web search is off: then it shows off,
 * greyed, with one line why, and what it was set to comes back with the search.
 */

import React from 'react';

import { useTranslation } from '@/core/i18n';
import { useTheme } from '@/core/theme/ThemeProvider';
import { Icon, ToggleRow } from '@/shared/ui';

export function BrowseWebToggle({
    searchOn,
    value,
    onChange,
}: {
    searchOn: boolean;
    value: boolean;
    onChange: (next: boolean) => void;
}) {
    const t = useTranslation();
    const theme = useTheme();
    return (
        <ToggleRow
            label={t('chat_state.browse_web', 'Browse websites')}
            description={
                searchOn
                    ? t('chat_state.browse_web_hint', 'Bee may open websites in a browser, for pages a search cannot read')
                    : t('chat_state.browse_web_needs_search', 'Needs Search the internet on')
            }
            value={searchOn && value}
            onValueChange={onChange}
            disabled={!searchOn}
            icon={<Icon name="AppWindow" size={18} color={theme.colors.textSecondary} />}
            gutter={false}
        />
    );
}
