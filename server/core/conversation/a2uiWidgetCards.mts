/**
 * a2uiWidgetCards.mts: the templates of the card widgets (show_forecast, show_record, show_list,
 * show_comparison, show_gallery). Same contract as a2uiWidgetData.mts.
 */
import {
    Widget, WidgetInputError, objList, strList, str, required, readActions, mediaUrl, linkUrl,
    type Obj,
} from './a2uiWidgetKit.mts';

/** A display figure stays a figure: a longer temperature text (a sentence) drops to a heading size. */
const DISPLAY_CHARS = 9;
/** The most of a list item's detail shown: two to four sentences. */
const DETAIL_MAX = 700;

function currentConditions(w: Widget, cur: Obj): string {
    const icon = w.add('Icon', { name: str(cur.icon, 30) || 'cloud' });
    const temperature = required(str(cur.temperature, 30), 'current.temperature');
    const details = [
        str(cur.condition, 80),
        str(cur.feelsLike, 60),
        str(cur.wind, 60),
        str(cur.precipitation, 60),
    ].filter(Boolean).map((t) => w.caption(t as string));
    const figure = w.text(temperature, temperature.length <= DISPLAY_CHARS ? 'display' : 'h1');
    return w.row([icon, figure, w.column(details)], { align: 'center' });
}

function hourStrip(w: Widget, input: unknown): string | null {
    const hours = objList(input, 'hours', 24);
    if (hours.length === 0) return null;
    const cells = hours.map((h) => w.column([
        w.caption(str(h.time, 20)),
        w.add('Icon', { name: str(h.icon, 30) || 'cloud' }),
        w.text(str(h.temperature, 20)),
    ], { align: 'center' }));
    return w.add('List', { children: cells, direction: 'horizontal' });
}

/**
 * One row per day, its cells weighted (day 2, icon 1, details 5, temperatures 2) so the columns line up from row
 * to row whatever the length of a day's text. Low muted, high as body text.
 */
function dayRows(w: Widget, input: unknown): string | null {
    const days = objList(input, 'days', 14);
    if (days.length === 0) return null;
    const rows = days.map((d) => {
        const details = [str(d.summary, 120), str(d.precipitation, 30), str(d.wind, 40)].filter(Boolean).join(' · ');
        return w.row([
            w.column([w.text(str(d.day, 30))], { weight: 2 }),
            w.column([w.add('Icon', { name: str(d.icon, 30) || 'cloud' })], { weight: 1 }),
            w.column([w.caption(details)], { weight: 5 }),
            w.row([w.caption(str(d.low, 12)), w.text(str(d.high, 12))], { weight: 2, justify: 'end', align: 'center' }),
        ], { align: 'center' });
    });
    return w.column(rows);
}

/** show_forecast: {place, updated, current {...}, hours [{time, temperature, icon}], days [{day, low, high, icon, summary}]} */
export function forecastWidget(input: Obj): Widget {
    const w = new Widget();
    const place = required(str(input.place, 120), 'place');
    const cur = input.current;
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) throw new WidgetInputError('current is required: temperature, condition, icon, feelsLike, wind, precipitation.');
    const updated = str(input.updated, 80);
    w.finish([
        w.title(place), updated && w.caption(updated), currentConditions(w, cur as Obj),
        hourStrip(w, input.hours), dayRows(w, input.days), w.buttons(readActions(input.actions), { widget: 'forecast', place }),
    ]);
    return w;
}

/** show_record: {title, subtitle, imageUrl, badges [string], fields [{label, value}], links [{label, url}]} */
export function recordWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const image = mediaUrl(input.imageUrl, 'imageUrl');
    const subtitle = str(input.subtitle, 200);
    const badges = strList(input.badges, 'badges', 6).map((t) => w.add('Badge', { text: t }));
    const fields = objList(input.fields, 'fields', 20).map((f, i) => ({
        label: required(str(f.label, 80), `fields[${i}].label`), value: str(f.value, 300),
    }));
    w.data.fields = fields;
    const links = objList(input.links, 'links', 5).map((l, i) => w.add('Button', {
        child: w.text(required(str(l.label, 60), `links[${i}].label`)),
        variant: 'borderless',
        action: { functionCall: { '@call': 'openUrl', args: { url: linkUrl(l.url, `links[${i}].url`) } } },
    }, 'link'));
    w.finish([
        image && w.add('Image', { url: image, variant: 'header', fit: 'cover', description: title }),
        w.title(title), subtitle && w.caption(subtitle), badges.length > 0 && w.row(badges),
        fields.length > 0 && w.add('KeyValue', { items: { '@path': '/fields' } }),
        links.length > 0 && w.row(links), w.buttons(readActions(input.actions), { widget: 'record', title }),
    ]);
    return w;
}

/** A quiet link that reads as the site it opens: where a picture or a list item comes from. */
function siteLink(w: Widget, url: string, field: string): string {
    return w.add('Button', {
        child: w.text(new URL(linkUrl(url, field)).hostname.replace(/^www\./, '')),
        variant: 'borderless',
        action: { functionCall: { '@call': 'openUrl', args: { url } } },
    }, 'link');
}

/** show_list: {title, items [{title, subtitle, detail, meta, imageUrl, badge, url}]}; a detail is the item's key facts, a few sentences. */
export function listWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const items = objList(input.items, 'items', 15);
    if (items.length === 0) throw new WidgetInputError('items needs at least one entry.');
    const rows = items.map((it, i) => {
        const image = mediaUrl(it.imageUrl, `items[${i}].imageUrl`);
        const lines = [w.text(required(str(it.title, 160), `items[${i}].title`), 'h3'), str(it.subtitle, 200) && w.caption(str(it.subtitle, 200)),
            str(it.detail, DETAIL_MAX) && w.text(str(it.detail, DETAIL_MAX)), str(it.meta, 120) && w.caption(str(it.meta, 120))];
        const badge = str(it.badge, 40), url = str(it.url, 2000);
        if (url) lines.push(siteLink(w, url, `items[${i}].url`));
        return w.row([
            image && w.add('Image', { url: image, variant: 'avatar', fit: 'cover', description: str(it.title, 160) }),
            w.column(lines.filter((l): l is string => !!l), { weight: 1 }),
            badge && w.add('Badge', { text: badge }),
        ].filter((c): c is string => !!c), { align: 'center' });
    });
    w.finish([w.title(title), w.column(rows), w.buttons(readActions(input.actions), { widget: 'list', title })]);
    return w;
}

/** show_comparison: {title, options [{name, imageUrl, subtitle, highlights}], criteria [{label, values}], recommendation} */
export function comparisonWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const options = objList(input.options, 'options', 4);
    if (options.length < 2) throw new WidgetInputError('options needs at least two entries to compare.');
    const names = options.map((o, i) => required(str(o.name, 80), `options[${i}].name`));
    const cards = options.map((o, i) => {
        const image = mediaUrl(o.imageUrl, `options[${i}].imageUrl`);
        const highlights = strList(o.highlights, `options[${i}].highlights`, 5).map((h) => `- ${h}`).join('\n');
        return w.column([
            image && w.add('Image', { url: image, variant: 'mediumFeature', fit: 'cover', description: names[i] }),
            w.text(names[i], 'h3'), str(o.subtitle, 160) && w.caption(str(o.subtitle, 160)), highlights && w.text(highlights),
        ].filter((c): c is string => !!c), { weight: 1 });
    });
    const criteria = objList(input.criteria, 'criteria', 12);
    const columns = [{ key: 'criterion', label: '' }, ...names.map((n, i) => ({ key: `o${i}`, label: n }))];
    w.data.rows = criteria.map((c, r) => {
        const values = strList(c.values, `criteria[${r}].values`, 4);
        return Object.fromEntries([['criterion', required(str(c.label, 80), `criteria[${r}].label`)], ...names.map((_, i) => [`o${i}`, values[i] ?? ''])]);
    });
    const recommendation = str(input.recommendation, 400);
    w.finish([
        w.title(title), w.row(cards),
        criteria.length > 0 && w.add('Table', { columns, rows: { '@path': '/rows' } }),
        recommendation && w.add('Callout', { text: recommendation, tone: 'info' }),
        w.buttons(readActions(input.actions), { widget: 'comparison', title }),
    ]);
    return w;
}

/** show_gallery: {title, images [{url, caption, sourceUrl}]} */
export function galleryWidget(input: Obj): Widget {
    const w = new Widget();
    const title = required(str(input.title), 'title');
    const images = objList(input.images, 'images', 12);
    if (images.length === 0) throw new WidgetInputError('images needs at least one entry.');
    const cells = images.map((im, i) => {
        const caption = str(im.caption, 160), source = str(im.sourceUrl, 2000);
        return w.column([
            w.add('Image', { url: required(mediaUrl(im.url, `images[${i}].url`), `images[${i}].url`), variant: 'mediumFeature', fit: 'cover', description: caption || title }),
            caption && w.caption(caption),
            source && siteLink(w, source, `images[${i}].sourceUrl`),
        ].filter((c): c is string => !!c));
    });
    w.finish([w.title(title), w.add('List', { children: cells, direction: 'horizontal' }), w.buttons(readActions(input.actions), { widget: 'gallery', title })]);
    return w;
}
