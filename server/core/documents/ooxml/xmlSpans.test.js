'use strict';
/**
 * core/documents/ooxml/xmlSpans.mts (with xmlEdit.mts, xmlEscape.mts, xmlTag.mts): element
 * spans in the source text, splices that leave everything outside them byte-identical, and
 * the escaping helpers.
 *
 * Run: cd server && node --test core/documents/ooxml/xmlSpans.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const x = require('./xmlSpans.mts');
const { assertOutsideSpansUnchanged } = require('../../../testUtils/ooxmlPackageDiff');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const SAMPLE = '﻿<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n'
    + '<!-- lead < comment -->'
    + `<w:document xmlns:w="${W}" xmlns:x='urn:x'>`
    + '<w:body>'
    + '<w:p w:rsidR="00A1"><w:r><w:t xml:space="preserve">Tom &amp; Jerry &lt;3 &#x1F600;\r\nline</w:t></w:r></w:p>'
    + "<w:p x:id='p2'/>"
    + '<w:p><w:r><w:t><![CDATA[a <b> & c]]></w:t></w:r><?pi body?></w:p>'
    + '<x:p a = "1" b=\'two > one\'>😀</x:p>'
    + '</w:body>'
    + '</w:document>\n';

function doc() {
    return x.parseXml(SAMPLE, { partName: 'word/document.xml' });
}

test('every element span covers exactly its source text, tags included', () => {
    const d = doc();
    const slice = (span) => SAMPLE.slice(span.start, span.end);
    assert.equal(d.root.name, 'w:document');
    assert.equal(d.root.uri, W);
    assert.ok(slice(d.root.span).startsWith('<w:document') && slice(d.root.span).endsWith('</w:document>'));
    const [p1, p2, p3, p4] = x.childElements(x.firstChild(d.root, 'body'));
    assert.equal(slice(p1.openTag), '<w:p w:rsidR="00A1">');
    assert.equal(slice(p1.closeTag), '</w:p>');
    assert.equal(slice(p2.span), "<w:p x:id='p2'/>");
    assert.equal(p2.selfClosing, true);
    assert.deepEqual(p2.inner, { start: p2.openTag.end, end: p2.openTag.end });
    assert.equal(p2.closeTag, null);
    assert.equal(slice(p3.inner), '<w:r><w:t><![CDATA[a <b> & c]]></w:t></w:r><?pi body?>');
    assert.equal(slice(p4.span), '<x:p a = "1" b=\'two > one\'>😀</x:p>');
    assert.equal(p4.uri, 'urn:x');
    assert.equal(d.declaration && slice(d.declaration.span), '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
    assert.equal(d.prolog.length, 1);
    assert.equal(d.prolog[0].kind, 'comment');
    assert.equal(slice(d.prolog[0].span), '<!-- lead < comment -->');
});

test('text is decoded (entities, character references, CR LF) while its span stays the raw text', () => {
    const d = doc();
    const t = [...x.descendants(d.root, 't', W)][0];
    assert.equal(x.textContent(t), 'Tom & Jerry <3 😀\nline');
    const textNode = t.children[0];
    assert.equal(textNode.kind, 'text');
    assert.equal(SAMPLE.slice(textNode.span.start, textNode.span.end), 'Tom &amp; Jerry &lt;3 &#x1F600;\r\nline');
    const cdata = [...x.descendants(d.root, 't', W)][1];
    assert.equal(x.textContent(cdata), 'a <b> & c');
    assert.equal(cdata.children[0].kind, 'cdata');
});

test('attributes carry their spans in either quote style, with decoded values and namespaces', () => {
    const d = doc();
    const body = x.firstChild(d.root, 'body');
    const p1 = x.nthChild(body, 'p', 0, W);
    const rsid = x.getAttribute(p1, 'w:rsidR');
    assert.deepEqual([rsid.prefix, rsid.local, rsid.uri, rsid.value, rsid.quote], ['w', 'rsidR', W, '00A1', '"']);
    assert.equal(SAMPLE.slice(rsid.span.start, rsid.span.end), 'w:rsidR="00A1"');
    assert.equal(SAMPLE.slice(rsid.valueSpan.start, rsid.valueSpan.end), '00A1');
    const p2 = x.nthChild(body, 'p', 1, W);
    assert.equal(x.getAttributeNS(p2, 'urn:x', 'id').quote, "'");
    const p4 = x.firstChild(body, 'p', 'urn:x');
    assert.equal(x.attributeValue(p4, 'b'), 'two > one');
    assert.equal(SAMPLE.slice(x.getAttribute(p4, 'a').span.start, x.getAttribute(p4, 'a').span.end), 'a = "1"');
    assert.equal(x.prefixFor(p4, 'urn:x'), 'x');
    assert.equal(x.prefixFor(p4, W), 'w');
    assert.equal(x.prefixFor(p4, 'urn:none'), undefined);
    assert.equal(x.namespaceFor(p4, 'x'), 'urn:x');
});

test('a rebound prefix is not reported for the namespace it no longer names here', () => {
    const d = x.parseXml('<a xmlns:p="urn:1"><b xmlns:p="urn:2"><c/></b></a>');
    const c = x.firstChild(x.firstChild(d.root, 'b'), 'c');
    assert.equal(x.prefixFor(c, 'urn:1'), undefined);
    assert.equal(x.prefixFor(c, 'urn:2'), 'p');
});

test('nthChild counts only matching elements; descendants walks in document order', () => {
    const d = x.parseXml('<r><a i="0"/><b/><a i="1"><a i="2"/></a></r>');
    assert.equal(x.attributeValue(x.nthChild(d.root, 'a', 1), 'i'), '1');
    assert.equal(x.nthChild(d.root, 'a', 2), undefined);
    assert.deepEqual([...x.descendants(d.root, 'a')].map((el) => x.attributeValue(el, 'i')), ['0', '1', '2']);
});

test('malformed XML, an unknown entity and a DOCTYPE are refused with typed errors', () => {
    assert.throws(() => x.parseXml('<a><b></a>', { partName: 'p.xml' }), { code: 'malformed_xml' });
    assert.throws(() => x.parseXml('<a>&nbsp;</a>'), { code: 'malformed_xml' });
    assert.throws(() => x.parseXml('<a xmlns:q="u"><z:b/></a>'), { code: 'malformed_xml' });
    assert.throws(() => x.parseXml(''), { code: 'malformed_xml' });
    assert.throws(() => x.parseXml('<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>'), { code: 'xml_doctype' });
    assert.equal(x.isWellFormedXml('<a/>'), true);
    assert.equal(x.isWellFormedXml('<a>'), false);
});

test('walkXml reports the same spans without keeping children', () => {
    const tree = doc();
    const closed = [];
    x.walkXml(SAMPLE, { close: (el) => closed.push([el.name, el.span.start, el.span.end, el.children.length]) });
    const fromTree = [];
    const collect = (el) => { for (const c of el.children) if (c.kind === 'element') collect(c); fromTree.push([el.name, el.span.start, el.span.end, 0]); };
    collect(tree.root);
    assert.deepEqual(closed, fromTree);
});

test('splices replace, insert and delete spans; everything outside them is byte-identical', () => {
    const d = doc();
    const body = x.firstChild(d.root, 'body');
    const [p1, p2, , p4] = x.childElements(body);
    const t = [...x.descendants(p1, 't')][0];
    const splices = [
        x.setText(SAMPLE, t, 'Ann & <Bob>'),
        x.setAttribute(SAMPLE, p2, 'x:id', 'q"2'),
        x.setAttribute(SAMPLE, p2, 'w:new', "it's"),
        x.removeNode(p4),
        x.insertChild(SAMPLE, body, '<w:p/>', 'end'),
    ];
    const out = x.applySplices(SAMPLE, splices);
    assertOutsideSpansUnchanged(SAMPLE, out, splices, 'document');
    const after = x.parseXml(out);
    const [q1, q2, q3, q4] = x.childElements(x.firstChild(after.root, 'body'));
    assert.equal(x.textContent(q1), 'Ann & <Bob>');
    assert.equal(x.getAttributeNS(q2, 'urn:x', 'id').value, 'q"2');
    assert.equal(x.attributeValue(q2, 'w:new'), "it's");
    assert.equal(out.slice(q2.span.start, q2.span.end), '<w:p x:id=\'q&quot;2\' w:new="it&apos;s"/>');
    assert.equal(q3.local, 'p');
    assert.equal(out.slice(q4.span.start, q4.span.end), '<w:p/>');
    assert.ok(out.startsWith('﻿<?xml'), 'the byte-order mark and declaration are kept');
    assert.ok(out.endsWith('</w:document>\n'));
});

test('a self-closing element that gets content is written out, keeping its attributes', () => {
    const src = '<r><a k="v"/><b/></r>';
    const d = x.parseXml(src);
    const [a, b] = x.childElements(d.root);
    assert.equal(x.applySplices(src, [x.setText(src, a, '1 < 2')]), '<r><a k="v">1 &lt; 2</a><b/></r>');
    assert.equal(x.applySplices(src, [x.setAttribute(src, b, 'n', '1'), x.insertChild(src, b, '<c/>')]), '<r><a k="v"/><b n="1"><c/></b></r>');
    assert.equal(x.applySplices(src, [x.replaceInner(src, b, '<d/>'), x.insertBefore(a, '<z/>'), x.insertAfter(b, '<y/>')]), '<r><z/><a k="v"/><b><d/></b><y/></r>');
});

test('removeAttribute takes the space before it; an absent attribute gives null', () => {
    const src = '<a  one="1"\ttwo=\'2\'/>';
    const el = x.parseXml(src).root;
    assert.equal(x.applySplices(src, [x.removeAttribute(el, 'two')]), '<a  one="1"/>');
    assert.equal(x.applySplices(src, [x.removeAttribute(el, 'one')]), '<a\ttwo=\'2\'/>');
    assert.equal(x.removeAttribute(el, 'three'), null);
});

test('overlapping or out-of-range splices are refused; insertions at one offset keep their order', () => {
    assert.throws(() => x.applySplices('abcdef', [x.replaceSpan({ start: 1, end: 4 }, 'X'), x.replaceSpan({ start: 3, end: 5 }, 'Y')]), { code: 'invalid_splice' });
    assert.throws(() => x.applySplices('abc', [x.deleteSpan({ start: 2, end: 9 })]), { code: 'invalid_splice' });
    assert.throws(() => x.applySplices('abc', [x.insertAt(-1, 'x')]), { code: 'invalid_splice' });
    assert.equal(x.applySplices('abc', [x.insertAt(1, '1'), x.insertAt(1, '2'), x.replaceSpan({ start: 1, end: 2 }, 'B'), x.insertAt(2, '3')]), 'a12B3c');
    assert.equal(x.applySplices('abc', []), 'abc');
    assert.equal(x.applySplices('abcdef', [x.deleteSpan({ start: 4, end: 6 }), x.replaceSpan({ start: 0, end: 1 }, 'A')]), 'Abcd');
});

test('escaping: text and attribute values survive a parse unchanged', () => {
    const value = 'a & b < c > d " e \' f\tg\nh\ri';
    const xml = `<a v="${x.escapeAttribute(value)}" w='${x.escapeAttribute(value)}'>${x.escapeText(value)}</a>`;
    const el = x.parseXml(xml).root;
    assert.equal(x.attributeValue(el, 'v'), value);
    assert.equal(x.attributeValue(el, 'w'), value);
    assert.equal(x.textContent(el), value.split('\r').join('\n'));
    assert.equal(x.escapeText('plain'), 'plain');
    assert.equal(x.stripInvalidXmlChars('a\u0001b￾c\uD800d😀'), 'abcd😀');
});

test('decodeXmlText decodes the predefined entities and numeric references, and leaves anything else as written', () => {
    assert.equal(x.decodeXmlText('&lt;&gt;&amp;&quot;&apos;&#65;&#x42;&#x1f600;'), '<>&"\'AB😀');
    assert.equal(x.decodeXmlText('&nope; & &#xZZ; &#;'), '&nope; & &#xZZ; &#;');
    assert.equal(x.decodeXmlText('a\r\nb\rc'), 'a\nb\nc');
});

test('offsets are UTF-16 indexes: text after astral characters keeps exact spans', () => {
    const src = '<a>😀😀<b c="😀"/>é</a>';
    const b = x.firstChild(x.parseXml(src).root, 'b');
    assert.equal(src.slice(b.span.start, b.span.end), '<b c="😀"/>');
    assert.equal(x.applySplices(src, [x.setAttribute(src, b, 'c', 'ok')]), '<a>😀😀<b c="ok"/>é</a>');
});
