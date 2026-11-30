// What a library card draws in miniature (thumbnailData.ts): which picture a type gets, the page
// without its desk, a notebook's Markdown made safe, and a spreadsheet's first cells worked out.
import { describe, expect, it } from 'vitest';
import { markdownLiteHtml, notebookPaperHtml, sheetThumb, thumbKindOf, withStyle, SHEET_COLUMNS, SHEET_ROWS } from './thumbnailData';

describe('the miniature of a library card', () => {
    it('is a slide for a presentation, cells for a spreadsheet, text for a notebook, and a page for the rest', () => {
        expect(thumbKindOf({ docType: 'presentation' })).toBe('deck');
        expect(thumbKindOf({ docType: 'spreadsheet' })).toBe('sheet');
        expect(thumbKindOf({ docType: 'notebook' })).toBe('notebook');
        for (const docType of ['page', 'designed', 'invoice', 'letter']) expect(thumbKindOf({ docType })).toBe('paper');
    });

    it('puts its own style last in the head, so it wins over the document', () => {
        expect(withStyle('<html><head><style>a{}</style></head><body></body></html>', 'b{}'))
            .toBe('<html><head><style>a{}</style><style>b{}</style></head><body></body></html>');
        expect(withStyle('<p>no head</p>', 'b{}')).toBe('<style>b{}</style><p>no head</p>');
    });

    it('draws a notebook in Markdown as headings, bullets and paragraphs, with every tag escaped', () => {
        expect(markdownLiteHtml('# Plan\n\nSome **bold** text\n- one\n- two\n\n<script>x</script>'))
            .toBe('<h1>Plan</h1><p>Some <strong>bold</strong> text</p><ul><li>one</li><li>two</li></ul><p>&lt;script&gt;x&lt;/script&gt;</p>');
        expect(notebookPaperHtml('<p>Already HTML</p>')).toContain('<body><p>Already HTML</p></body>');
    });

    it('shows a spreadsheet\'s first cells as the sheet does, formulas worked out', () => {
        const thumb = sheetThumb({ columns: 3, rows: 2, cells: { A1: 'Item', B1: 'Price', A2: 'Pen', B2: '2', B3: '=B2*3' }, readOnly: false, locale: 'en' });
        if (thumb.kind !== 'sheet') throw new Error('expected cells');
        expect(thumb.columns).toHaveLength(SHEET_COLUMNS);
        expect(thumb.columns.slice(0, 3)).toEqual(['A', 'B', 'C']);
        expect(thumb.rows).toHaveLength(SHEET_ROWS);
        expect(thumb.rows[0].slice(0, 2)).toEqual(['Item', 'Price']);
        expect(thumb.rows[2][1]).toBe('6');
    });
});
