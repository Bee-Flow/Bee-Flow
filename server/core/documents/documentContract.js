/** @typedef {import('cheerio').CheerioAPI} CheerioAPI */
// @typecheck
'use strict';

const { listPlaceholders, fillDocumentBody, _test: { lookup } } = require('./documentTemplate');

const TYPES = ['text', 'number', 'boolean', 'date', 'choice', 'list', 'image'];
/** The picture types an `image` field may hold, embedded as a data: URL (core/media/imageAssetRefs.mts makes them). */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/**
 * An `image` value: a data: URL of a known picture type with nothing but base64
 * after the comma, so it can stand in an attribute as it is. Checked by
 * character, not by a pattern over the value.
 * @param {unknown} value
 */
function isEmbeddedImage(value) {
    if (typeof value !== 'string' || !value.startsWith('data:')) return false;
    const comma = value.indexOf(',');
    if (comma < 0 || !IMAGE_TYPES.some(t => value.slice(5, comma) === `${t};base64`)) return false;
    for (let i = comma + 1; i < value.length; i++) {
        const c = value.charCodeAt(i);
        const ok = (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47 || c === 61;
        if (!ok) return false;
    }
    return comma + 1 < value.length;
}
const OPERATORS = ['equals', 'not_equals', 'contains', 'greater_than', 'less_than', 'is_set'];
/**
 * @param {string} message
 */
const bad = (message) => Object.assign(new Error(message), { status: 422, errorClass: 'document_contract_invalid' });
/**
 * @param {unknown} path
 * @returns {path is string}
 */
function safePath(path) {
    return typeof path === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(path)
        && path.split('.').every(p => p && !['__proto__', 'prototype', 'constructor'].includes(p));
}
function validateCondition(rule, depth = 0) {
    if (!rule) return;
    if (depth > 6) throw bad('Section rules may nest at most six levels.');
    if (rule.all || rule.any) {
        const children = rule.all || rule.any;
        if (!Array.isArray(children) || !children.length || children.length > 50 || (rule.all && rule.any)) throw bad('Use a nonempty all or any rule group.');
        children.forEach(r => { if (!r || typeof r !== 'object') throw bad('Invalid condition in rule group.'); validateCondition(r, depth + 1); });
    } else if (!safePath(rule.parameter) || !OPERATORS.includes(rule.operator)) throw bad('Invalid section rule.');
}
/**
 * @typedef {{
 *   key: string,
 *   type: string,
 *   label: string,
 *   required: boolean,
 *   summary: string,
 *   instructions: string,
 *   example?: unknown,
 *   default?: unknown,
 *   options?: string[],
 *   fields?: ContractParameter[],
 *   calculate?: Calculation,
 *   inferred?: boolean,
 *   usedInSections?: string[],
 *   conditionForSections?: string[],
 *   usedOutsideSections?: boolean,
 * }} ContractParameter
 */
/** @typedef {{ op: 'sum', list: string, field: string }} Calculation */

/**
 * @typedef {{
 *   id: string,
 *   title: string,
 *   summary: string,
 *   condition: unknown,
 *   source?: { documentId: string, versionId: string },
 *   parentId?: string|null,
 * }} ContractSection
 */

/**
 * @param {{ parameters?: any[], sections?: any[], instructions?: any }} [raw]
 * @returns {{ schemaVersion: number, instructions: string, parameters: ContractParameter[], sections: ContractSection[] }}
 */
function normalizeContract(raw = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('Expected a document contract.');
    const parameters = raw.parameters || [];
    const sections = raw.sections || [];
    if (!Array.isArray(parameters) || parameters.length > 200 || !Array.isArray(sections) || sections.length > 100) throw bad('Maximum 200 parameters and 100 sections.');
    const keys = new Set();
    /**
     * @param {any} p
     * @param {boolean} [nested]
     * @returns {ContractParameter}
     */
    function parameter(p, nested = false) {
        if (!p || !safePath(p.key) || !TYPES.includes(p.type)) throw bad('Each parameter needs a safe key and a supported type.');
        if (!nested && keys.has(p.key)) throw bad(`Duplicate parameter: ${p.key}`);
        if (!nested) keys.add(p.key);
        if (p.type === 'list' && nested) throw bad('Nested list fields are not supported.');
        if (p.type === 'image' && nested) throw bad('An image field cannot be part of a list.');
        if (p.fields && (!Array.isArray(p.fields) || p.fields.length > 100)) throw bad('Invalid list fields.');
        if (p.type === 'choice' && (!Array.isArray(p.options) || !p.options.length || p.options.length > 100 || p.options.some(o => typeof o !== 'string'))) throw bad('Choices need a list of options.');
        if (p.fields && new Set(p.fields.map(f => f?.key)).size !== p.fields.length) throw bad('List field keys must be unique.');
        const calculate = p.calculate === undefined || p.calculate === null ? null : calculation(p, nested);
        return {
            key: p.key, type: p.type, label: String(p.label || p.key).slice(0, 200), required: p.required === true && !calculate,
            summary: String(p.summary || '').slice(0, 1000), instructions: String(p.instructions || '').slice(0, 8000),
            ...(p.example !== undefined ? { example: p.example } : {}), ...(p.default !== undefined ? { default: p.default } : {}),
            ...(p.type === 'choice' ? { options: p.options } : {}),
            ...(p.type === 'list' ? { fields: (p.fields || []).map(f => parameter(f, true)) } : {}),
            ...(calculate ? { calculate } : {}),
        };
    }
    const ids = new Set();
    const normalized = parameters.map(p => parameter(p));
    for (const p of normalized) if (p.calculate && !normalized.some(l => l.key === p.calculate?.list && l.type === 'list')) throw bad(CALCULATED);
    return {
        schemaVersion: 1, instructions: String(raw.instructions || '').slice(0, 20000),
        parameters: normalized,
        sections: sections.map(s => {
            if (!s || !/^[\w-]{1,100}$/.test(s.id) || ids.has(s.id)) throw bad('Section IDs must be unique letters, numbers, underscores or hyphens.');
            ids.add(s.id); validateCondition(s.condition);
            return { id: s.id, title: String(s.title || s.id).slice(0, 200), summary: String(s.summary || '').slice(0, 2000),
                condition: s.condition || null, ...(s.source ? { source: { documentId: String(s.source.documentId), versionId: String(s.source.versionId) } } : {}) };
        }),
    };
}
const CALCULATED = 'A calculated field must be a number that adds up one column of a list field.';
/**
 * A field the document works out itself: today the sum of one number column of a list (a quote's total).
 * @param {{ type?: unknown, calculate?: { op?: unknown, list?: unknown, field?: unknown } | null }} p @param {boolean} nested
 * @returns {Calculation}
 */
function calculation(p, nested) {
    const c = p.calculate;
    if (nested || p.type !== 'number' || !c || typeof c !== 'object' || c.op !== 'sum' || !safePath(c.list) || !safePath(c.field)) throw bad(CALCULATED);
    return { op: 'sum', list: c.list, field: c.field };
}
/**
 * Calculated fields take their value from the others; whatever was given for one is replaced.
 * @param {ContractParameter[]} params @param {Record<string, any>} values
 */
function applyCalculations(params, values) {
    for (const p of params) {
        if (!p.calculate) continue;
        const { value: rows } = lookup(p.calculate.list, [values]);
        const column = p.calculate.field;
        const amounts = (Array.isArray(rows) ? rows : [])
            .map(r => (r && typeof r === 'object' ? coerceNumber(r[column]) : undefined))
            .filter(n => typeof n === 'number' && Number.isFinite(n));
        // toPrecision drops the float noise of a sum (0.1 + 0.2), never a real digit of an amount.
        setPath(values, p.key, amounts.length ? Number(amounts.reduce((a, b) => a + b, 0).toPrecision(12)) : null);
    }
}
function getContract(doc) {
    const explicit = normalizeContract(doc.settings?.contract || {});
    const placeholders = listPlaceholders(doc.bodyHtml || '');
    const parameters = [...explicit.parameters];
    for (const p of placeholders) {
        if (!safePath(p.key)) throw bad(`Unsafe placeholder: ${p.key}`);
        if (!parameters.some(x => x.key === p.key)) parameters.push({ key: p.key, label: p.key,
            type: p.kind === 'list' ? 'list' : p.kind === 'condition' ? 'boolean' : 'text',
            required: false, summary: '', instructions: '', inferred: true,
            ...(p.fields ? { fields: p.fields.map(key => ({ key, type: 'text', required: false })) } : {}) });
    }
    const ruleParameters = new Map();
    function collectRule(rule, sectionId) {
        if (!rule) return;
        if (rule.parameter) {
            const entry = ruleParameters.get(rule.parameter) || { sections: [], type: ['greater_than','less_than'].includes(rule.operator) || typeof rule.value === 'number' ? 'number' : typeof rule.value === 'boolean' ? 'boolean' : 'text' };
            entry.sections.push(sectionId); ruleParameters.set(rule.parameter, entry);
        }
        (rule.all || rule.any || []).forEach(r => collectRule(r, sectionId));
    }
    explicit.sections.forEach(s => collectRule(s.condition, s.id));
    for (const [key, info] of ruleParameters) {
        if (!parameters.some(p => p.key === key)) parameters.push({ key, label: key, type: info.type, required: false,
            summary: '', instructions: '', inferred: true });
    }
    if (parameters.length > 200) throw bad('Maximum 200 parameters, including inferred inputs.');
    if (explicit.sections.length) {
        const $ = require('cheerio').load(doc.bodyHtml || '',{ xml: { xmlMode: false, decodeEntities: false } },false);
        for (const s of explicit.sections) s.parentId = $(`[data-doc-section="${s.id}"]`).parents('[data-doc-section]').first().attr('data-doc-section') || null;
        const sectionKeys = new Map(explicit.sections.map(s => {
            const content = $(`[data-doc-section="${s.id}"]`).clone();
            content.find('[data-doc-section]').remove();
            return [s.id,new Set(listPlaceholders(content.html() || '').map(p => p.key))];
        }));
        for (const p of parameters) {
            p.usedInSections = explicit.sections.filter(s=>sectionKeys.get(s.id).has(p.key)).map(s=>s.id);
            p.conditionForSections = [...new Set(ruleParameters.get(p.key)?.sections || [])];
        }
        $('[data-doc-section]').remove();
        const outside = new Set(listPlaceholders($.html()).map(p => p.key));
        for (const p of parameters) p.usedOutsideSections = outside.has(p.key);
    }
    return { ...explicit, parameters, placeholders, documentId: doc.id, versionId: doc.versionId,
        name: doc.name, docType: doc.docType, description: doc.description || '' };
}
function setPath(target, key, value) {
    if (!safePath(key)) throw bad(`Unsafe parameter path: ${key}`);
    const parts = key.split('.');
    let cur = target;
    for (const part of parts.slice(0, -1)) {
        if (!Object.hasOwn(cur, part) || !cur[part] || typeof cur[part] !== 'object' || Array.isArray(cur[part])) cur[part] = Object.create(null);
        cur = cur[part];
    }
    cur[parts.at(-1)] = value;
}
function evaluateCondition(rule, values) {
    if (!rule) return { state: 'included', reason: 'Always included' };
    if (rule.all || rule.any) {
        const results = (rule.all || rule.any).map(r => evaluateCondition(r, values));
        const state = rule.all
            ? results.some(r => r.state === 'excluded') ? 'excluded' : results.some(r => r.state === 'unresolved') ? 'unresolved' : 'included'
            : results.some(r => r.state === 'included') ? 'included' : results.some(r => r.state === 'unresolved') ? 'unresolved' : 'excluded';
        return { state, reason: results.map(r => r.reason).join(rule.all ? ' AND ' : ' OR ') };
    }
    const { found, value } = lookup(rule.parameter, [values]);
    if (!found || value === null) return { state: 'unresolved', reason: `Needs input: ${rule.parameter}` };
    /** @type {boolean} */
    let yes;
    switch (rule.operator) {
        case 'is_set': yes = value !== ''; break;
        case 'equals': yes = value === rule.value; break;
        case 'not_equals': yes = value !== rule.value; break;
        case 'contains': yes = (typeof value === 'string' || Array.isArray(value)) && value.includes(rule.value); break;
        case 'greater_than': case 'less_than':
            if (typeof value !== 'number' || typeof rule.value !== 'number') return { state: 'unresolved', reason: `Needs a number: ${rule.parameter}` };
            yes = rule.operator === 'greater_than' ? value > rule.value : value < rule.value; break;
        default: return { state: 'unresolved', reason: 'Invalid rule' };
    }
    return { state: yes ? 'included' : 'excluded', reason: `${rule.parameter}: ${rule.operator.replaceAll('_', ' ')} ${rule.value ?? ''}`.trim() };
}
function typeValid(p, value) {
    switch (p.type) {
        case 'number': return typeof value === 'number' && Number.isFinite(value);
        case 'boolean': return typeof value === 'boolean';
        case 'date': return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
        case 'choice': return p.options.includes(value);
        case 'list': return Array.isArray(value);
        case 'image': return isEmbeddedImage(value);
        default: return typeof value === 'string';
    }
}
/**
 * A number given as text ("21", "21,5" in a nl locale) becomes a number; anything
 * else is left alone so typeValid refuses it by name. Template-bound values and
 * stored defaults are strings, so without this a constant could never fill a
 * number parameter.
 */
/**
 * "1,000" / "12.345" (one separator, exactly 3 digits after it) or two separators: ambiguous, never guessed.
 * @param {string} t
 */
function hasThousandsSeparator(t) {
    return /^-?\d{1,3}[.,]\d{3}$/.test(t) || /[.,].*[.,]/.test(t);
}
function coerceNumber(value) {
    if (typeof value !== 'string') return value;
    const t = value.trim();
    if (!/^-?\d+(?:[.,]\d+)?$/.test(t) || hasThousandsSeparator(t)) return value;
    const n = Number(t.replace(',', '.'));
    return Number.isFinite(n) ? n : value;
}
function coerceNumberParams(params, scope) {
    for (const p of params || []) {
        const { found, value } = lookup(p.key, [scope]);
        if (!found) continue;
        if (p.type === 'number') {
            const n = coerceNumber(value);
            if (n !== value) setPath(scope, p.key, n);
        } else if (p.type === 'list' && Array.isArray(value)) {
            // Copy each item: the list may be the caller's input or a contract default.
            const copy = value.map(item => (item && typeof item === 'object' && !Array.isArray(item) ? { ...item } : item));
            for (const item of copy) if (item && typeof item === 'object') coerceNumberParams(p.fields, item);
            setPath(scope, p.key, copy);
        }
    }
}
function prepareDocument(doc, supplied = {}, overrides = {}) {
    const contract = getContract(doc);
    const values = Object.create(null);
    if (!supplied || typeof supplied !== 'object' || Array.isArray(supplied) || Object.keys(supplied).length > 200) throw bad('Expected at most 200 parameter values.');
    for (const [key, value] of Object.entries(supplied)) setPath(values, key, value);
    for (const p of contract.parameters) if (!lookup(p.key, [values]).found && p.default !== undefined) setPath(values, p.key, p.default);
    coerceNumberParams(contract.parameters, values);
    applyCalculations(contract.parameters, values);
    const issues = [];
    for (const [id, choice] of Object.entries(overrides || {})) {
        if (!contract.sections.some(s => s.id === id) || !['automatic', 'include', 'exclude'].includes(choice)) issues.push({ code: 'invalid_override', sectionId: id, message: 'Invalid section choice' });
    }
    let bodyHtml = doc.bodyHtml || '';
    /** @type {CheerioAPI} */
    let $;
    // htmlparser2 in HTML mode (as core/documents/sectionMerge.js): no table
    // foster-parenting, so `{{#each}}` markers inside a table stay put, and an
    // HTML serialiser, so an empty `<div></div>` stays closed. XML mode wrote
    // `<div/>`, which an HTML parser reads as an OPEN div that swallows the
    // elements after it (a logo next to a header line ended up on top of it).
    const loadOptions = { xml: { xmlMode: false, decodeEntities: false } };
    if (contract.sections.length) $ = require('cheerio').load(bodyHtml, loadOptions, false);
    const originalCounts = new Map(contract.sections.map(s=>[s.id,$(`[data-doc-section="${s.id}"]`).length]));
    const sections = contract.sections.map(s => {
        const choice = overrides?.[s.id];
        const outcome = choice === 'include' || choice === 'exclude'
            ? { state: choice === 'include' ? 'included' : 'excluded', reason: 'Explicit reviewed choice' }
            : evaluateCondition(s.condition, values);
        return { ...s, ...outcome };
    });
    // Remove excluded parents first, then suppress descendants' requirements.
    for (const s of sections) if (s.state === 'excluded') $(`[data-doc-section="${s.id}"]`).remove();
    for (const s of sections) {
        if (originalCounts.get(s.id) !== 1) issues.push({code:'section_missing',sectionId:s.id,message:`Section ${s.title} must appear exactly once`});
        else if (s.state !== 'excluded' && !$(`[data-doc-section="${s.id}"]`).length) {s.state='excluded';s.reason='Parent section excluded';}
        if (s.state === 'unresolved') issues.push({code:'section_unresolved',sectionId:s.id,message:s.reason});
    }
    if ($) bodyHtml = $.html();
    const active = new Set(listPlaceholders(bodyHtml).map(p => p.key));
    const all = new Set(contract.placeholders.map(p => p.key));
    function check(p, scope, prefix = '') {
        const { found, value } = lookup(p.key, [scope]);
        const key = prefix + p.key;
        if (!found || value === null || value === '') {
            if (p.required) issues.push({ code: 'required', key, message: `${p.label || key} is required` });
            return;
        }
        if (!typeValid(p, value)) issues.push({ code: 'type', key, message: p.type === 'number' && typeof value === 'string' ? `${key} must be a number${hasThousandsSeparator(value.trim()) ? ' without a thousands separator' : ''}, got "${value.slice(0, 40)}"` : `${key} must be ${p.type}` });
        else if (p.type === 'list') value.forEach((item, i) => (p.fields || []).forEach(f => check(f, item, `${key}[${i}].`)));
    }
    const ruleKeys = new Set(); const activeRuleKeys = new Set();
    const collect = (rule,target) => {if(!rule)return;if(rule.parameter)target.add(rule.parameter);(rule.all || rule.any || []).forEach(r=>collect(r,target));};
    for(const s of sections) {
        collect(s.condition,ruleKeys);
        if(s.reason !== 'Parent section excluded' && !['include','exclude'].includes(overrides?.[s.id])) collect(s.condition,activeRuleKeys);
    }
    for (const p of contract.parameters) {
        if (activeRuleKeys.has(p.key) || (all.has(p.key) ? active.has(p.key) : ruleKeys.has(p.key) ? false : true)) check(p, values);
    }
    // A presentation's body is a markdown OUTLINE the deck renderer escapes
    // when it paints (core/documents/deckDocument.js); escaping here too would
    // print "&amp;" on a slide.
    const pictures = imageStandIns(contract.parameters, values, doc.docType);
    const fill = fillDocumentBody(bodyHtml, values, { escape: doc.docType !== 'presentation' });
    fill.bodyHtml = pictures.restore(fill.bodyHtml);
    // Missing legacy condition inputs must never silently hide customer content.
    for (const p of listPlaceholders(bodyHtml)) if (p.kind === 'condition' && fill.missing.includes(p.key)) issues.push({ code: 'section_unresolved', key: p.key, message: `Needs input: ${p.key}` });
    for (const code of ['notLists', 'truncated', 'tooDeep', 'errors']) for (const item of fill[code]) issues.push({ code, message: String(item) });
    if (/\{\{[^{}]*\}\}/.test(fill.bodyHtml)) issues.push({ code: 'malformed_template', message: 'Unresolved or malformed template markers remain' });
    if (Buffer.byteLength(fill.bodyHtml) > 512 * 1024) issues.push({ code: 'document_too_large', message: 'Filled document exceeds 512 KB' });
    return { ...fill, valid: issues.length === 0, issues, sections, versionId: doc.versionId };
}
/**
 * `image` fields are filled with a stand-in the template filler prints as is,
 * then the stand-in becomes the picture: the filler escapes every value, so
 * markup cannot go through it. A value that is not a picture prints nothing
 * (its issue names it). A presentation's outline is text: its image fields
 * print nothing either.
 * @param {ContractParameter[]} parameters @param {Record<string, unknown>} values @param {string} docType
 */
function imageStandIns(parameters, values, docType) {
    /** @type {Map<string, string>} */
    const pictures = new Map();
    const nonce = require('crypto').randomBytes(6).toString('hex');
    for (const p of parameters) {
        if (p.type !== 'image') continue;
        const { found, value } = lookup(p.key, [values]);
        if (!found || value === null || value === '') continue;
        const token = `bfimage${pictures.size}x${nonce}`;
        const label = String(p.label || p.key).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        pictures.set(token, docType !== 'presentation' && isEmbeddedImage(value)
            ? `<img class="doc-image" src="${value}" alt="${label}" style="max-width:100%;height:auto">`
            : '');
        setPath(values, p.key, token);
    }
    return {
        /** @param {string} html */
        restore: (html) => {
            let out = html;
            for (const [token, picture] of pictures) out = out.split(token).join(picture);
            return out;
        },
    };
}
function assertFinal(fill) {
    if (!fill.valid) throw Object.assign(new Error(fill.issues.map(i => i.message).join('; ')), { status: 422, errorClass: 'document_validation_failed', issues: fill.issues });
}
module.exports = { TYPES, OPERATORS, isEmbeddedImage, safePath, setPath, normalizeContract, getContract, evaluateCondition, prepareDocument, assertFinal, validateCondition,
    coerceNumber, coerceNumberParams, typeValid, hasThousandsSeparator };

/** @typedef {Pick<ContractParameter, 'key'|'type'|'required'> & Partial<ContractParameter>} ContractField */
