// Why the composer's web search switch cannot run here.

import type { TranslateFn } from '@/hooks/useTranslation';

/**
 * Why web search cannot run here, or null: the page's own reason first, else the server's answer that no search
 * service is set up (then the switch is off and disabled instead of promising a search that fails).
 */
export function webSearchUnavailableOf(given: string | null | undefined, serverAvailable: boolean, t: TranslateFn): string | null {
    if (given) return given;
    return serverAvailable ? null : t('chat_state.web_search_not_set_up', 'Web search is not set up on this server');
}
