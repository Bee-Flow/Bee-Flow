// @typecheck strict
'use strict';

/**
 * The page model's geometry and colour: 2D affine matrices as [a, b, c, d, e, f] (PDF order), a point
 * through a matrix, the box around points, and a colour operand list as 0-255 RGB.
 */

const mul = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [
    a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (/** @type {number[]} */ m, /** @type {number} */ x, /** @type {number} */ y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** @param {number[][]} points */
function bboxOf(points) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of points) {
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
    return [x0, y0, x1, y1];
}

/**
 * A colour operand list to 0-255 RGB; a pattern (name operand) or unknown space gives null.
 * @param {unknown[]} values
 */
function toRgb(values) {
    const n = values.filter((v) => typeof v === 'number');
    if (n.length !== values.length) return null;
    const c = (/** @type {number} */ v) => Math.round(Math.max(0, Math.min(1, v)) * 255);
    if (n.length === 1) return [c(n[0]), c(n[0]), c(n[0])];
    if (n.length === 3) return [c(n[0]), c(n[1]), c(n[2])];
    if (n.length === 4) {
        const [cy, m, y, k] = n;
        return [c((1 - cy) * (1 - k)), c((1 - m) * (1 - k)), c((1 - y) * (1 - k))];
    }
    return null;
}

module.exports = { mul, apply, bboxOf, toRgb };
