// @ts-check
/**
 * The converter version: what callers key their cached PDFs on. It changes when the wrapper's output rules
 * (WRAPPER_REVISION), the PDF export options (FILTER_REVISION) or the LibreOffice build change, so a cached PDF
 * is never served for settings or a renderer it was not made with. Read once at start from LibreOffice's
 * versionrc (next to the real soffice binary); no office process is started for it.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { FILTER_REVISION } from './formats.mjs';

export const WRAPPER_REVISION = 1;

/** Only letters, digits, dot and dash survive: the value ends up in storage keys. @param {string} s */
export const keySafe = (s) => [...s].filter((c) => /[A-Za-z0-9.-]/.test(c)).join('');

/** The soffice binary's real path (a bare name is looked up on PATH), or '' when it cannot be found. @param {string} soffice */
async function realBinary(soffice) {
    const candidates = soffice.includes('/') ? [soffice] : (process.env.PATH ?? '').split(':').filter(Boolean).map((d) => path.join(d, soffice));
    for (const c of candidates) {
        try { return await fs.realpath(c); } catch { /* next candidate */ }
    }
    return '';
}

/** `buildid=` of a versionrc text, or ''. @param {string} text */
export function buildIdOf(text) {
    for (const line of text.split('\n')) {
        const t = line.trim();
        if (t.toLowerCase().startsWith('buildid=')) return t.slice('buildid='.length).trim();
    }
    return '';
}

/** @param {string} soffice */
export async function converterVersion(soffice) {
    const binary = await realBinary(soffice);
    const text = binary ? await fs.readFile(path.join(path.dirname(binary), 'versionrc'), 'utf8').catch(() => '') : '';
    const build = keySafe(buildIdOf(text)).slice(0, 12) || 'unknown';
    return `${WRAPPER_REVISION}.${FILTER_REVISION}-lo-${build}`;
}
