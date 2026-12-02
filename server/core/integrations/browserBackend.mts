/**
 * Can this server open a browser for browse_web: a browser endpoint is configured, or Docker can start one. The same
 * cheap probe the tool stack uses before it offers browse_web (core/integrations/integrationToolGroups.js); it never
 * starts the browser itself. The composer asks it (routes/ai/config/userSettings.js) so it offers Browse websites
 * only where the tool can be there.
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export async function hasBrowserBackend(): Promise<boolean> {
    if (process.env.BROWSER_WS_ENDPOINT) return true;
    try {
        const { featureModule } = nodeRequire('../featureModules') as { featureModule: (name: string) => { dockerAvailable: () => Promise<boolean> } };
        return await featureModule('services/pwtRunner').dockerAvailable();
    } catch {
        return false;
    }
}
