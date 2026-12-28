import { protectedText } from './contact';
import { LocalFileError } from '../types';
import type { TextBox } from './model';

// Classify the role of a field, never the customer, the sheet size or its position.
// Fold accents only on labels, so OCR and local-language variants share a role.
const endsInColon = (s: string) => s.endsWith(':') || s.endsWith('：');
const stripColon = (s: string) => (endsInColon(s) ? s.slice(0, -1).trimEnd() : s);
const fold = (s: string) =>
    stripColon(s)
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/ø/g, 'o')
        .trim();
const people =
    /^(?:drawn(?: by)?|drafter|engineer|designer|author|checked(?: by)?|approved(?: by)?|created by|designed by|prepared by|reviewed by|verified by|requested by|opsteller|auteur|autor|autore|konstruktor|tekenaar|getekend(?: door)?|gecontroleerd(?: door)?|goedgekeurd(?: door)?|ontwerper|gezeichnet(?: von)?|bearbeiter|gepruft|erstellt von|konstrukteur|dessine(?: par)?|verifie par|approuve par|dibujado(?: por)?|disenado por|disenador|disegnato(?: da)?|disegnatore|desenhado(?: por)?|ritad av|tegnet (?:av|af)|kontrollerad av|opgesteld door|zeichner|constructor|zeichnungsprufer|dessinateur|progettista|responsable|verantwortlich|vervaardigd door)$/;
const clients =
    /^(?:customer(?: name)?|client|klant(?:naam)?|opdrachtgever|bedrijf(?:snaam)?|company(?: name)?|firma|kunde|auftraggeber|supplier|leverancier|leverantor|leverandor|fornecedor|lieferant|fournisseur|societe|empresa|azienda|foretag|cliente|fornitore|proveedor|kundenname|unternehmen|organisation|organization|manufacturer name|eigenaar|owner|end user|eindklant|contractor|fabricante)$/;
const project =
    /^(?:project|projekt|projet|proyecto|progetto|projeto|prosjekt|work package|werkpakket|arbeitspaket|job|opdracht|commessa|chantier)(?:[ -]?(?:name|naam|nombre|titel|title|nom|no\.?|nr\.?|number|nummer|id|code|ref\.?|#))?$/;
const reference =
    /^(?:customer drawing|order|auftrag|bestellung|reference|referentie|referenz|referens|referanse|ref\.?|bestelling|bestel|purchase order|po|p\.o\.|main assembly(?: \(po-nr\))?|customer ref|commande|pedido|ordine|ordre|bestell|klantorder|sales order|artikel|article|part|document|doc\.?|item|groep|group)(?:[ -]?(?:no\.?|nr\.?|number|nummer|id|code|ref\.?|#))?$/;
// Assembly titles can be ordinary technical annotations. Only treat these
// as job names when corroborated by a drawing register and another business field.
const assembly = /^(?:baugruppe|ensemble|conjunto|gruppo|enhet|enhed|assembly name|samenstelling)$/;
const drawing =
    /^(?:n[°o.]?\s*(?:de )?)?(?:drawing|tekening|zeichnung|plan|plano|disegno|desenho|ritning|tegning|dwg)(?:s?[ -]?(?:no\.?|nr\.?|number|nummer|id|code|ref\.?|#))?$/;
const date = /^\d{1,4}[-./]\d{1,2}[-./]\d{2,4}$/;
const technical =
    /^(?:iso|din|nen|en|ansi|rvs|pom|peek|pvc|abs|ptfe|pa|pet|pp|alu?|steel|inox|brass|copper|stainless|hrc|hb|ra|mm|cm|inch|kg|qty|rev|pos|date|datum|data|checked|drawn|type|scale|sheet|sheet size|size|title|page|format|name|naam|nombre|nom|description|material|materiaal|werkstoff|finish|surface finish|note|revision|length|width|quantity|tolerance|projection|specification|approved|manufacturer|treatment|none|no treatment|as machined|first release)\b|[±°×]|[Øø]\s*\d|^(?:M|R|H|Ra)\s*\d|^\d+(?:[.,]\d+)?\s*(?:mm|cm|kg|µm|x|:)/iu;
const personValue = /^(?:\p{Lu}[\p{L}.'’-]{0,20})(?:\s+[\p{L}.'’-]{1,28}){0,5}$/u;
function initials(text: string) {
    return /^[\p{L}.]{2,9}$/u.test(text) && (text.match(/\p{Lu}/gu)?.length ?? 0) >= 2;
}
const clean = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').trim();
type Role = 'Project' | 'Person' | 'Company' | 'Reference' | 'Signature';
function role(s: string): Role | undefined {
    for (const key of stripColon(s).split('/').map(fold)) {
        if (people.test(key)) return 'Person';
        if (clients.test(key)) return 'Company';
        if (/^(?:name|naam|nom)$/i.test(key)) return 'Signature';
        if (project.test(key)) return 'Project';
        if (reference.test(key)) return 'Reference';
    }
}

// Only try spelling repair on colon-terminated OCR headings. A single
// misread glyph is common with accented text and narrow CAD typefaces.
// Do not guess if two different roles fit or there is no corresponding value.
function ocrRole(text: string) {
    if (!/^[\p{L}]{7,20}[:：]$/u.test(text)) return;
    const key = fold(text);
    let found: Role | undefined;
    for (let i = 0; i < key.length; i++) {
        for (const char of 'abcdefghijklmnopqrstuvwxyz') {
            const match = role(key.slice(0, i) + char + key.slice(i + 1));
            if (!match) continue;
            if (found && found !== match) return;
            found = match;
        }
    }
    return found;
}

function person(s: string) {
    return personValue.test(s) && (initials(s) || s.includes(' ') || /^\p{Lu}\p{Ll}{2,}$/u.test(s));
}
// Classify only the identifying portion. Detection still receives the
// original box, so a technical suffix always requires a measured split.
function fieldCandidate(text: string) {
    const dimension = protectedText.exec(text);
    const s = dimension ? text.slice(0, dimension.index).trimEnd() : text;
    // The longest value is a six-part name, allowing two UTF-16 units per character.
    if (!s || s.length > 2 * (21 + 5 * 29)) return;
    if (date.test(s) || /^\d{1,3}$/.test(s) || drawing.test(fold(s)) || role(s)) return;
    // Material words also occur in company names. Require further name tokens.
    const companyOnly = technical.test(s);
    if (companyOnly && !/^(?:Copper|Steel|Brass|Aluminium|Aluminum|Stainless) [A-Z][a-z]+/.test(s)) return;
    return { text: s, companyOnly };
}
const valuePatterns: Record<Role, (s: string) => boolean> = {
    Person: person,
    Signature: person,
    Project: (s) => /^[\p{L}\d &.,'’_/-]{2,72}$/u.test(s) && /[\p{L}\d]/u.test(s),
    Reference: (s) => /^[\p{L}\d._\-/ ]{3,48}$/u.test(s) && /\d/.test(s),
    Company: (s) => /^\p{L}[\p{L}\d .&'’-]{1,64}$/u.test(s),
};
function value(text: string, field: Role) {
    const candidate = fieldCandidate(text);
    if (!candidate || (candidate.companyOnly && field !== 'Company')) return false;
    return valuePatterns[field](candidate.text);
}

// Work in the text's reading direction. PDF content stream order is unrelated to table order.
function orient(item: TextBox) {
    const { x, y, w, h } = item;
    const turn = item.turn ?? (item.vertical ? 3 : 0);
    const [left, top, width, height] = [
        [x, y, w, h],
        [y, -x - w, h, w],
        [-x - w, -y - h, w, h],
        [-y - h, x, h, w],
    ][turn];
    const text = clean(item.text);
    return { item, text, turn, left, right: left + width, cy: top + height / 2, height, field: role(text) };
}
type Cell = ReturnType<typeof orient>;
const row = (a: Cell, b: Cell) => Math.abs(a.cy - b.cy) < 0.56 * Math.max(a.height, b.height);
function aligned(a: Cell, b: Cell) {
    const margin = Math.max(a.height, b.height);
    return Math.max(a.left, b.left) <= Math.min(a.right, b.right) + 0.4 * margin;
}

function canContinue(first: Cell, field: Role) {
    return (
        field !== 'Reference' &&
        field !== 'Signature' &&
        !(field === 'Person' && first.text.length <= 3 && initials(first.text))
    );
}

// Tokenized OCR and CAD exports often split a single name into several boxes.
// Stop at a large gap, the next field, or a technical term.
function mark(first: Cell, field: Role, nearby: Cell[], matches: Map<TextBox, string>) {
    matches.set(first.item, field);
    if (!canContinue(first, field)) return;
    let end = first.right;
    for (const c of nearby
        .filter((c) => c !== first && row(c, first) && c.left >= first.right - 0.1 * first.height)
        .sort((a, b) => a.left - b.left)
        .slice(0, 5)) {
        if (
            c.left - end > (first.item.word && field === 'Person' ? 1.15 : 0.85) * first.height ||
            c.height > 1.6 * first.height ||
            c.field ||
            technical.test(c.text) ||
            !(
                value(c.text, field) ||
                (field === 'Person' && /^\p{Lu}\p{Ll}$/u.test(c.text)) ||
                /^(?:van|von|der|den|de|la|le|du|di|da|&|[A-Z]\.)$/u.test(c.text)
            )
        )
            break;
        matches.set(c.item, field);
        end = c.right;
    }
}

function valueOnRow(cell: Cell, field: Role, same: Cell[], neighbors: Cell[]) {
    const { text } = cell;
    // OCR may split 'Drawn by' into two boxes. Ignore the preposition only
    // when it actually completes a supported role on the same baseline.
    const next = same.find((b) => {
        if (date.test(b.text)) return false;
        if (text.includes('/') || b.text.includes('/')) return true;
        return role(text + ' ' + b.text) !== field;
    });
    // A wide table may leave a large blank gutter between labels and values.
    // Extend the reach only if another nearby row has matching columns.
    const inColumn =
        next &&
        (next.left - cell.right < 12 * cell.height ||
            neighbors.some(
                (left) =>
                    Math.abs(left.left - cell.left) < cell.height &&
                    !row(left, cell) &&
                    Math.abs(left.cy - cell.cy) < 5 * cell.height &&
                    neighbors.some(
                        (right) =>
                            right !== left && row(right, left) && Math.abs(right.left - next.left) < 6 * cell.height
                    )
            ));
    if (field === 'Company' && next && inColumn && !value(next.text, field)) {
        const after = same[same.indexOf(next) + 1];
        if (after && after.left - next.right < next.height * 0.85 && value(next.text + ' ' + after.text, field)) {
            return next;
        }
    }
    return field !== 'Signature' && next && inColumn && value(next.text, field) ? next : undefined;
}

interface Neighborhood {
    cell: Cell;
    field: Role;
    same: Cell[];
    neighbors: Cell[];
    dates: Cell[];
}

function matchColumn({ cell, field, same, neighbors, dates }: Neighborhood, matches: Map<TextBox, string>) {
    const columnLimit =
        same.find((b) => b.field || technical.test(b.text) || drawing.test(fold(b.text)))?.left ??
        cell.right + cell.height * 14;
    const below = neighbors
        .filter(
            (b) =>
                (field === 'Reference' || field === 'Project'
                    ? b.cy > cell.cy + 0.55 * cell.height &&
                      b.cy < cell.cy + 3.1 * cell.height &&
                      b.left >= cell.left - cell.height &&
                      b.left < columnLimit &&
                      (aligned(cell, b) || (b.height > cell.height * 1.15 && b.left < cell.right + cell.height * 7))
                    : !row(cell, b) && aligned(cell, b)) && value(b.text, field)
        )
        .sort((a, b) => Math.abs(a.cy - cell.cy) - Math.abs(b.cy - cell.cy));
    for (const b of below) {
        const lines = Math.abs(b.cy - cell.cy) / Math.max(cell.height, b.height);
        const signed = dates.some(
            (d) => row(d, b) && Math.min(Math.abs(b.left - d.right), Math.abs(d.left - b.right)) < b.height * 10
        );
        if (field === 'Signature' && !signed) continue;
        if (field !== 'Signature' && (lines > 3.7 || b.cy < cell.cy)) continue;
        if (
            neighbors.some(
                (c) =>
                    c !== b &&
                    aligned(c, b) &&
                    (c.field || technical.test(c.text) || drawing.test(fold(c.text))) &&
                    Math.min(cell.cy, b.cy) < c.cy &&
                    c.cy < Math.max(cell.cy, b.cy) &&
                    !row(c, b) &&
                    !row(c, cell)
            )
        )
            continue;
        mark(b, field, neighbors, matches);
        if (field !== 'Signature') break;
    }
    if (field === 'Person') matchInitials(cell, dates, neighbors, matches);
}
function matchInitials(cell: Cell, dates: Cell[], neighbors: Cell[], matches: Map<TextBox, string>) {
    // A drafter's initials may follow the date in the same table cell.
    const field = 'Person';
    for (const d of dates) {
        if (!aligned(cell, d) || Math.abs(d.cy - cell.cy) > 3 * cell.height) continue;
        const b = neighbors.find(
            (b) =>
                row(d, b) &&
                b.left >= d.right - 0.2 * d.height &&
                b.left - d.right < 2 * d.height &&
                initials(b.text) &&
                value(b.text, field)
        );
        if (b) matches.set(b.item, field);
    }
}

function classifyTable(cells: Cell[], drawingNumbers: boolean) {
    const hasRegister =
        cells.some((c) => drawing.test(fold(c.text))) &&
        cells.some((c) => c.field === 'Person' || c.field === 'Company' || /@|https?:|www\./i.test(c.text));
    const classify = (text: string): Role | undefined => {
        const key = fold(text);
        if (drawingNumbers && drawing.test(key)) return 'Reference';
        if (hasRegister && assembly.test(key)) return 'Project';
        return role(text);
    };
    for (const c of cells) c.field = classify(c.text) ?? (c.item.word ? ocrRole(c.text) : undefined);

    return classify;
}
function ownerNames(cells: Cell[]) {
    const brands = new Set<string>();
    for (const { text } of cells) {
        const owner = text.match(
            /(?:property of|eigendom van|eigentum von|propriété de)\s+(.+?)(?:\.\s+all rights|$)/iu
        )?.[1];
        if (owner && owner.length >= 4) brands.add(owner.toLowerCase().replace(/\.$/, ''));
    }

    return brands;
}
// Prefer the longest recognized heading before searching for its value.
// A single OCR word can have a different role than the entire heading.
function heading(cell: Cell, cells: Cell[], classify: ReturnType<typeof classifyTable>, charge: (n: number) => void) {
    const first = fold(cell.text);
    if (
        !cell.field &&
        !/^(?:ritad|tegnet|prepared|reviewed|designed|created|verified|purchase|sales|requested|erstellt|verifie|approuve|end|work)$/i.test(
            first
        )
    )
        return cell;
    if (endsInColon(cell.text)) return cell;
    charge(cells.length);
    const following = cells
        .filter(
            (c) =>
                c !== cell &&
                c.turn === cell.turn &&
                row(cell, c) &&
                c.left >= cell.right - cell.height * 0.1 &&
                c.left < cell.right + cell.height * 20
        )
        .sort((a, b) => a.left - b.left)
        .slice(0, 3);
    let label = cell;
    for (const word of following) {
        if (word.left - label.right > cell.height * (cell.item.word ? 1.65 : 1)) break;
        const text = label.text + ' ' + word.text;
        const field = classify(text);
        if (!field) break;
        label = { ...label, text, field, right: word.right };
        if (endsInColon(word.text)) break;
    }
    return label;
}
function inlineValue(text: string, brands: Set<string>, classify: ReturnType<typeof classifyTable>) {
    if (brands.has(text.toLowerCase())) return 'Company';
    // CAD exports often group a heading, optional number qualifier, and
    // identifier into one native text run without a colon. Reuse the same
    // opt-in drawing classifier as the cell and OCR paths.
    const split = text.lastIndexOf(' ');
    if (split > 1 && split <= 36 && classify(text.slice(0, split)) === 'Reference') {
        const identifier = text.slice(split + 1);
        if (value(identifier, 'Reference') || /^\d{3}$/.test(identifier)) return 'Reference';
    }
    const pair =
        text.match(/^([^:：]{2,36})[:：]\s*(.{2,80})$/u) ??
        text.match(
            /^(drawn by|checked by|created by|approved by|designed by|getekend door|dessiné par|erstellt von|customer|author|klant|engineer|tekenaar)\s+(.{2,65})$/iu
        );
    if (pair) {
        const kind = classify(pair[1]);
        if (kind && (value(pair[2], kind) || (kind === 'Reference' && /^\d{3}$/.test(pair[2])))) return kind;
    }
}

export function fields(items: TextBox[], drawingNumbers = false) {
    const matches = new Map<TextBox, string>();
    // Bound comparisons on dense CAD layers. Never silently skip a field.
    let budget = 30_000_000;
    const charge = (comparisons: number) => {
        budget -= comparisons;
        if (budget < 0) throw new LocalFileError('large');
    };
    const cells = items.map(orient).filter((c) => c.text && c.height > 0);
    const classify = classifyTable(cells, drawingNumbers);
    const brands = ownerNames(cells);
    for (const origin of cells) {
        const cell = heading(origin, cells, classify, charge);
        const field = cell.field;
        const inline = inlineValue(cell.text, brands, classify);
        if (inline) matches.set(cell.item, inline);
        if (!field) continue;
        const neighbors = cells.filter(
            (b) =>
                b !== origin &&
                b.turn === cell.turn &&
                !(
                    cell !== origin &&
                    row(cell, b) &&
                    b.left >= origin.right - origin.height * 0.1 &&
                    b.right <= cell.right
                ) &&
                Math.abs(b.cy - cell.cy) <= cell.height * 14 &&
                Math.abs(b.left - cell.left) <= cell.height * 30
        );
        charge(cells.length + neighbors.length * neighbors.length);
        const dates = neighbors.filter((b) => date.test(b.text));
        const same = neighbors
            .filter((b) => row(cell, b) && b.left >= cell.right - cell.height * 0.3)
            .sort((a, b) => a.left - b.left);
        const next = valueOnRow(cell, field, same, neighbors);
        if (next) {
            mark(next, field, neighbors, matches);
            continue;
        }
        matchColumn({ cell, field, same, neighbors, dates }, matches);
    }
    return matches;
}
