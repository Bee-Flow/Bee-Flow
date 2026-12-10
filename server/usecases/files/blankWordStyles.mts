import { openPackage } from '../../core/documents/ooxml/package.mts';
import { insertAt, replaceInner, type XmlDocument } from '../../core/documents/ooxml/xmlSpans.mts';
import { wAttr, wChildren } from '../../core/documents/ooxml/docx/wordXml.mts';

const LISTS = [
    { id: 'ListBullet', name: 'List Bullet', kind: 'bullet', text: '•' },
    { id: 'ListNumber', name: 'List Number', kind: 'decimal', text: '%1.' },
];

const numProps = (id: number) => `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr>`;

function listStyles(numbering: XmlDocument): { styles: string; definitions: string; instances: string } {
    const firstId = Math.max(0, ...wChildren(numbering.root, 'num').map((n) => Number(wAttr(n, 'numId')))) + 1;
    const firstAbstract = Math.max(0, ...wChildren(numbering.root, 'abstractNum').map((n) => Number(wAttr(n, 'abstractNumId')))) + 1;
    const numbered = LISTS.map((list, i) => ({ ...list, number: firstId + i, abstract: firstAbstract + i }));
    return {
        styles: numbered.map((s) => style(s.id, s.name, s.id, `<w:pPr>${numProps(s.number)}</w:pPr>`)).join(''),
        definitions: numbered.map((s) => `<w:abstractNum w:abstractNumId="${s.abstract}"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${s.kind}"/><w:lvlText w:val="${s.text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`).join(''),
        instances: numbered.map((s) => `<w:num w:numId="${s.number}"><w:abstractNumId w:val="${s.abstract}"/></w:num>`).join(''),
    };
}

function style(id: string, name: string, next: string, props: string): string {
    return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="${next}"/><w:qFormat/>${props}</w:style>`;
}

/** Give the generated Word starter the standard title and real numbered list styles. */
export async function withBlankWordStyles(bytes: Buffer): Promise<Buffer> {
    const pkg = await openPackage(bytes);
    const stylesPart = 'word/styles.xml';
    const numberingPart = 'word/numbering.xml';
    const styles = pkg.readXml(stylesPart);
    const numbering = pkg.readXml(numberingPart);
    const { definitions, instances, styles: lists } = listStyles(numbering);
    pkg.spliceText(stylesPart, [insertAt(styles.root.inner.end, style('Title', 'Title', 'Normal', '<w:rPr><w:b/><w:sz w:val="52"/></w:rPr>') + lists)]);
    if (numbering.root.selfClosing) pkg.spliceText(numberingPart, [replaceInner(numbering.source, numbering.root, definitions + instances)]);
    else {
        const firstNum = wChildren(numbering.root, 'num')[0];
        pkg.spliceText(numberingPart, [insertAt(firstNum?.span.start ?? numbering.root.inner.end, definitions), insertAt(numbering.root.inner.end, instances)]);
    }
    return pkg.toBuffer();
}
