/**
 * An organisation's own help contact: one line its admins write ("IT desk,
 * it@…, ext. 200") and its members read on the Help page. Kept per
 * organisation in config (org_help_contact_<orgId>); routes/ai/helpContact.js
 * decides who may read and write it.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
type ConfigStore = { getConfig: (key: string) => Promise<unknown>; setConfig: (key: string, value: unknown) => Promise<unknown> };
const configStore = nodeRequire('../../stores/configStore.js') as ConfigStore;

const contactKey = (orgId: string) => `org_help_contact_${orgId}`;

/** A stored or given value as the contact line, or null for none. */
export function helpContactOf(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** The organisation's contact line, or null. */
export async function readHelpContact(orgId: string | null | undefined): Promise<string | null> {
    return orgId ? helpContactOf(await configStore.getConfig(contactKey(orgId))) : null;
}

/** Set (or, with an empty text, clear) the organisation's contact line; answers what is stored. */
export async function writeHelpContact(orgId: string, contact: string): Promise<string | null> {
    const line = helpContactOf(contact);
    await configStore.setConfig(contactKey(orgId), line);
    return line;
}
