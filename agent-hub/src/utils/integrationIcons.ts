/**
 * Integration icon registry — mirrors server/core/integrationToolMap.js
 * (INTEGRATION_PREFIXES) so the visual automation builder can render a
 * recognizable brand mark on every node and palette chip without a
 * round-trip to the server.
 *
 * The bundled fallback is a brand-coloured letter-mark (deliberately not a
 * brand SVG — we don't bundle third-party trademarks). Users / orgs can
 * override any entry via the existing icon-pack editor under the
 * `integration.<id>` namespace (see emojiCatalog.js); useIntegrationIcon
 * picks that up automatically.
 */

import { useIconPack } from '../hooks/useIconPack';
import { INTEGRATION_META, type IntegrationMeta } from './integrationMeta';

export { INTEGRATION_META, resolveIntegrationFromTool, type IntegrationMeta } from './integrationMeta';

/** What {@link useIntegrationIcon} resolves to; a letter-mark always has its meta. */
export type IntegrationIcon =
    | { kind: 'image'; value: string; meta: IntegrationMeta | null }
    | { kind: 'emoji'; value: string; meta: IntegrationMeta | null }
    | { kind: 'mark'; value: string; meta: IntegrationMeta };

/**
 * Hook variant: returns { kind: 'image'|'emoji'|'mark', value, meta }.
 *   - `image`: user-uploaded logo wins (kind: 'image', value: URL).
 *   - `emoji`: user-picked emoji override (kind: 'emoji', value: string).
 *   - `mark`:  bundled brand-coloured letter-mark fallback. value is the
 *              letter(s), meta.color is the brand background.
 *
 * Consumed by <IntegrationLogo>. Returns null when no integration id is
 * provided so callers can render their own generic icon.
 */
export function useIntegrationIcon(integrationId?: string | null): IntegrationIcon | null {
    const { getCustomIcon } = useIconPack();
    if (!integrationId) return null;
    // INTEGRATION_META keys use underscore form (`google_drive`) but
    // upstream callers may pass either form depending on the source —
    // server's TOOL_REGISTRY uses dashes (`google-drive`), client tool
    // prefix resolver uses underscores. Normalise here so both shapes hit.
    const normalised = String(integrationId).replace(/-/g, '_');
    const custom = getCustomIcon(`integration.${normalised}`) || getCustomIcon(`integration.${integrationId}`);
    const meta = INTEGRATION_META[normalised] || INTEGRATION_META[integrationId] || null;
    if (custom?.type === 'image' && custom.value) return { kind: 'image', value: custom.value, meta };
    if (custom?.type === 'emoji' && custom.value) return { kind: 'emoji', value: custom.value, meta };
    if (!meta) return null;
    return { kind: 'mark', value: meta.mark, meta };
}
