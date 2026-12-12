/**
 * A door to Access and privacy (the Tables toolbar, a model table's Access tab) asks for it here and
 * then opens the Roles area; the Roles area takes the ask once, as it mounts, and opens on that tab.
 */
const asked = new Set<string>();

export function askForAccess(appId: string): void { asked.add(appId); }

export function takeAccessAsk(appId: string | null | undefined): boolean {
    if (!appId || !asked.has(appId)) return false;
    asked.delete(appId);
    return true;
}
