/**
 * How wide a shown value is, in Excel's column width unit, for autofit and the fit facts (./columnFit.mts).
 *
 * Excel's unit is the pixel width of the digit "0" of the workbook's default font (7 px for Calibri 11 pt at 100 %),
 * while the text itself is drawn at the font's real advance widths: Calibri's digit is 1038 of 2048 units, 7.43 px at
 * 11 pt, so a text needs about 6 % more units than its count of digit widths. The widths below are Calibri's advance
 * widths (units of 2048 per em) for printable ASCII; one character is `advance / UNITS_PER_CHAR` of the unit. Letters
 * with accents take their base letter, other scripts the width of a wide letter, wide (CJK) characters two digits.
 * Another family is scaled by how much wider than Calibri it sets, relative to the workbook's default family. An
 * estimate that errs wide: a value that is said to fit is never cut where the file is opened.
 */

/** Calibri advance widths of " " (32) up to "~" (126). */
const CALIBRI = [
    463, 667, 821, 1020, 1038, 1464, 1397, 452, 621, 621, 1020, 1020, 511, 627, 517, 791, // space ! " # $ % & ' ( ) * + , - . /
    1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 1038, 548, 548, 1020, 1020, 1020, 941, // 0-9 : ; < = > ?
    1831, 1185, 1114, 1092, 1260, 1000, 941, 1292, 1276, 516, 653, 1064, 861, 1751, 1322, 1356, // @ A-O
    1058, 1378, 1112, 941, 998, 1314, 1162, 1822, 1063, 998, 959, 628, 791, 628, 1020, 1020, // P-Z [ \ ] ^ _
    589, 981, 1076, 866, 1076, 1019, 625, 964, 1076, 470, 490, 931, 470, 1636, 1076, 1080, // ` a-o
    1076, 1076, 714, 801, 686, 1076, 925, 1464, 887, 927, 809, 646, 941, 646, 1020, // p-z { | } ~
];

/** 7 px per unit of Excel's width at 14.667 px per em: advance units per one unit of column width. */
const UNITS_PER_CHAR = (2048 * 7) / (11 * 96 / 72);
/** A character outside the table that is not wide: as wide as a capital W of Calibri. */
const OTHER = 1822;
const WIDE = 2 * 1038;
/** The euro sign, the most common character outside ASCII in a number format. */
const EURO = 1038;

/** How much wider than Calibri a family sets the same text (1 for families not listed). */
const FAMILY: Readonly<Record<string, number>> = Object.freeze({
    calibri: 1, carlito: 1, aptos: 1.08, arial: 1.12, helvetica: 1.12, 'liberation sans': 1.12, arimo: 1.12,
    'segoe ui': 1.1, tahoma: 1.1, verdana: 1.3, georgia: 1.15, cambria: 1.05, 'times new roman': 1, consolas: 1.15,
    'courier new': 1.25,
});

/** The width factor of a family against Calibri. */
export function familyFactor(name: string | undefined): number {
    return (name && FAMILY[name.trim().toLowerCase()]) || 1;
}

function advance(ch: string): number {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 32 && code <= 126) return CALIBRI[code - 32] as number;
    if (ch === '€') return EURO;
    if (code >= 0x2e80) return WIDE;
    const base = ch.normalize('NFD').charAt(0);
    const b = base.codePointAt(0) ?? 0;
    return base !== ch && b >= 32 && b <= 126 ? CALIBRI[b - 32] as number : OTHER;
}

/** The width of a text's longest line in Excel's column width unit, at `scale` times the default font's size. */
export function textWidth(text: string, scale: number): number {
    let longest = 0;
    for (const line of text.split('\n')) {
        let units = 0;
        for (const ch of line) units += advance(ch);
        longest = Math.max(longest, units);
    }
    return (longest / UNITS_PER_CHAR) * scale;
}
