/** Existing link and brand destinations stay private. The assistant works
 * from stable IDs and may patch the brand without reproducing an image URL. */
type Bag = Record<string, unknown>;
const object = (v: unknown): v is Bag => !!v && typeof v === 'object' && !Array.isArray(v);

export function menuReadback(nav: unknown) {
    if (!object(nav)) return null;
    const { style, header, appearance, footerText } = nav;
    const items = Array.isArray(nav.items) ? nav.items.filter(object).slice(0, 10).map(i => ({
        id: i.id, label: i.label, icon: i.icon, screenId: i.screenId, external: i.url ? true : undefined,
    })) : undefined;
    const brand = object(nav.brand) ? {
        name: nav.brand.name, showName: nav.brand.showName, hasLogo: !!nav.brand.logo,
    } : undefined;
    return { style, header, appearance, items, brand, footerText };
}

export function menuReply(nav: unknown) {
    const view = menuReadback(nav);
    if (!view || !object(nav)) return null;
    const present = Object.fromEntries(Object.entries(view).filter(([, value]) => value !== undefined));
    if (Array.isArray(nav.groups)) present.groups = nav.groups;
    return present;
}
