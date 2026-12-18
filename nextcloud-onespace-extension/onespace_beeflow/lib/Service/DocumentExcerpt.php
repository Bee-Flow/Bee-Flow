<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use DOMDocument;
use DOMElement;
use DOMText;
use DOMXPath;
use OCP\Files\File;
use OCP\ITempManager;
use UnexpectedValueException;
use ZipArchive;

/**
 * An intentionally incomplete reader of the saved, visible body. Each request
 * has its own budget. No converter, remote resource or embedded object runs.
 */
final class DocumentExcerpt {
    private const TYPES = [
        'txt' => ['text/plain'],
        'md' => ['text/markdown', 'text/x-markdown', 'text/plain'],
        'docx' => ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
        'pptx' => ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
        'xlsx' => ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
        'odt' => ['application/vnd.oasis.opendocument.text'],
        'odp' => ['application/vnd.oasis.opendocument.presentation'],
        'ods' => ['application/vnd.oasis.opendocument.spreadsheet'],
    ];
    private const NS = [
        'w' => 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
        's' => 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
        'p' => 'http://schemas.openxmlformats.org/presentationml/2006/main',
        'a' => 'http://schemas.openxmlformats.org/drawingml/2006/main',
        'r' => 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'rel' => 'http://schemas.openxmlformats.org/package/2006/relationships',
        'office' => 'urn:oasis:names:tc:opendocument:xmlns:office:1.0',
        'text' => 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
        'style' => 'urn:oasis:names:tc:opendocument:xmlns:style:1.0',
        'table' => 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
        'draw' => 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
        'presentation' => 'urn:oasis:names:tc:opendocument:xmlns:presentation:1.0',
    ];
    private const MAX_ARCHIVE = 12 * 1024 * 1024;
    private const MAX_TEXT = 512 * 1024;
    private const MAX_PART = 2 * 1024 * 1024;

    private ZipArchive $zip;
    private int $xmlLeft = 6 * 1024 * 1024;
    private int $remaining = 7000;
    private bool $truncated = false;
    private array $items = [];
    private array $hiddenStyles = [];
    private array $hiddenLayers = [];

    private function __construct() {
    }

    /** @return array{items:list<string>,truncated:bool} */
    public static function read(File $file, ITempManager $temporary): array {
        $type = strtolower(pathinfo($file->getName(), PATHINFO_EXTENSION));
        self::require(in_array($file->getMimeType(), self::TYPES[$type] ?? [], true));
        $plain = $type === 'md' || $type === 'txt';
        $size = (int)$file->getSize();
        self::require($size > 0 && $size <= ($plain ? self::MAX_TEXT : self::MAX_ARCHIVE));
        $source = $file->fopen('rb');
        self::require(is_resource($source));
        $reader = new self();
        try {
            if ($plain) {
                $text = stream_get_contents($source, $size + 1);
                self::require(is_string($text) && strlen($text) === $size);
                $reader->plain($text, $type === 'md');
            } else {
                $reader->archive($source, $size, $type, $temporary);
            }
        } finally {
            fclose($source);
        }
        self::require($reader->items !== []);
        return ['items' => $reader->items, 'truncated' => $reader->truncated];
    }

    private static function require(bool $valid): void {
        if (!$valid) {
            throw new UnexpectedValueException();
        }
    }

    private function full(): bool {
        return $this->remaining <= 0 || count($this->items) >= 22;
    }

    /** Stay within the same UTF-16 limits as the browser and the Hub. */
    private function add(string $text, string $prefix = ''): void {
        $text = trim(preg_replace('/[\p{Cc}\p{Cf}\s]+/u', ' ', $text) ?? '');
        if ($text === '') {
            return;
        }
        // Drop the complete unit before slicing. A clipped URL or token can
        // otherwise look like a harmless title. Do not retain redacted units.
        if ($this->full() || preg_match('~[<>@]|\b(?:[a-z][a-z0-9+.-]*://|www\.|(?:mailto|tel|blob|javascript|file|data):)|\b[\w-]+\.\p{L}{2,}\b|(?:^|\s)(?:\.{0,2}/|[A-Z]:[\\\\/]|\\\\\\\\)|\b(?:password|passwd|wachtwoord|pincode|bearer|api[ _-]?key|token|secret|authorization|access[ _-]?key|private[ _-]?key)\b|\b(?:sk[-_]|ghp_|AKIA)[a-z0-9_-]{10,}|[a-z0-9_-]{48,}|(?:\d[ -]?){12,}~iu', $text) !== 0) {
            $this->truncated = true;
            return;
        }
        // Keep a single item per slide or row. Long prose may span multiple
        // items, so a one-paragraph document still has the full text budget.
        $bytes = mb_convert_encoding($prefix . $text, 'UTF-16LE', 'UTF-8');
        $length = strlen($bytes);
        $offset = 0;
        do {
            $limit = min(390, $this->remaining);
            $last = $prefix !== '' || count($this->items) === 21 || $limit === $this->remaining;
            $cut = $last && $length - $offset > 2 * $limit;
            if ($cut && $limit < 8) {
                $this->truncated = true;
                $this->remaining = 0;
                return;
            }
            $chunk = substr($bytes, $offset, 2 * ($limit - (int)$cut));
            if ((ord($chunk[-1]) & 0xFC) === 0xD8) {
                $chunk = substr($chunk, 0, -2);
            }
            $offset += strlen($chunk);
            if ($cut) {
                $this->truncated = true;
                $chunk .= "\x26\x20"; // ellipsis
            }
            $this->remaining -= intdiv(strlen($chunk), 2);
            $this->items[] = mb_convert_encoding($chunk, 'UTF-8', 'UTF-16LE');
        } while (!$last && $offset < $length);
    }

    private function plain(string $text, bool $markdown): void {
        self::require(mb_check_encoding($text, 'UTF-8') && !preg_match('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', $text));
        $text = preg_replace('/^\xEF\xBB\xBF/', '', $text);
        // Reject active markup and multiline comments instead of trying to
        // reconstruct a rendered web page from potentially hidden text.
        self::require(preg_match('~<!--|<\s*(?:script|style|iframe|object|template|details)\b|</?[a-z][a-z0-9-]*(?:\s|/?>)~i', $text) === 0);
        $fence = null;
        $first = true;
        foreach (explode("\n", str_replace(["\r\n", "\r"], "\n", $text)) as $line) {
            if ($this->full()) {
                $this->truncated = true;
                break;
            }
            if ($markdown) {
                $marker = trim($line);
                if ($fence !== null) {
                    if ($marker === $fence || ($fence === '---' && $marker === '...')) {
                        $fence = null;
                    }
                    continue;
                }
                if (($first && in_array($marker, ['---', '+++'], true)) || preg_match('/^(\x60{3,}|~{3,})/', $marker, $match)) {
                    $fence = $match[1] ?? $marker;
                    $this->truncated = true;
                    $first = false;
                    continue;
                }
                if (preg_match('/^(?: {4}|\t)|\]\s*[\[:(]|[<>]/', $line)) {
                    $this->truncated = true;
                    continue;
                }
            }
            $first = false;
            $this->add($line);
        }
    }

    /** @param resource $source */
    private function archive($source, int $size, string $type, ITempManager $temporary): void {
        $path = $temporary->getTemporaryFile('.zip');
        self::require(is_string($path) && $path !== '');
        try {
            $out = fopen($path, 'w+b');
            self::require(is_resource($out));
            try {
                self::require(stream_copy_to_stream($source, $out, $size + 1) === $size);
                // Reject split, ZIP64, oversized directories and archive
                // comments before libzip allocates an object for every entry.
                self::require(fseek($out, -22, SEEK_END) === 0);
                $end = unpack('Vsignature/vdisk/vstart/vlocal/vtotal/Vbytes/Voffset/vcomment', fread($out, 22));
                self::require($end['signature'] === 0x06054b50 && $end['disk'] === 0 && $end['start'] === 0
                    && $end['local'] === $end['total'] && $end['total'] > 0 && $end['total'] <= 1024
                    && $end['bytes'] <= 1024 * 1024 && $end['bytes'] + $end['offset'] === $size - 22
                    && $end['comment'] === 0);
            } finally {
                fclose($out);
            }
            $this->zip = new ZipArchive();
            self::require($this->zip->open($path, ZipArchive::RDONLY | ZipArchive::CHECKCONS) === true);
            try {
                self::require($this->zip->numFiles === $end['total']);
                $this->validateEntries();
                match ($type) {
                    'docx' => $this->word(),
                    'pptx' => $this->slides(),
                    'xlsx' => $this->sheets(),
                    default => $this->openDocument($type),
                };
            } finally {
                $this->zip->close();
            }
        } finally {
            @unlink($path);
        }
    }

    private function validateEntries(): void {
        $seen = [];
        $expanded = 0;
        for ($i = 0; $i < $this->zip->numFiles; $i++) {
            $part = $this->zip->statIndex($i);
            self::require(is_array($part));
            $name = $part['name'];
            $key = strtolower($name);
            $expanded += $part['size'];
            self::require(strlen($name) <= 255 && !isset($seen[$key])
                && preg_match('~^[\w. \[\]-]+(?:/[\w. \[\]-]+)*/?$~D', $name) === 1
                && !preg_match('~(?:^|/)\.{1,2}(?:/|$)|(?:^|/)(?:scripts|basic|macros)/|(?:vbaproject\.bin|\.(?:zip|jar|exe|js|php|rar|7z))$~i', $name)
                && $part['encryption_method'] === ZipArchive::EM_NONE
                && in_array($part['comp_method'], [ZipArchive::CM_STORE, ZipArchive::CM_DEFLATE], true)
                && $part['size'] >= 0 && $part['size'] <= 16 * 1024 * 1024
                && $expanded <= 48 * 1024 * 1024 && $part['size'] <= 160 * max(1, $part['comp_size']));
            self::require($this->zip->getExternalAttributesIndex($i, $system, $attributes)
                && ($system !== ZipArchive::OPSYS_UNIX || (($attributes >> 16) & 0170000) !== 0120000));
            $seen[$key] = true;
        }
    }

    /** Nothing is extracted to disk. Read only the exact, bounded parts used below. */
    private function part(string $name): string {
        $info = $this->zip->statName($name);
        self::require($info !== false && $info['size'] > 0 && $info['size'] <= min(self::MAX_PART, $this->xmlLeft));
        $this->xmlLeft -= $info['size'];
        $stream = $this->zip->getStream($name);
        self::require(is_resource($stream));
        try {
            $bytes = stream_get_contents($stream, $info['size'] + 1);
            self::require(is_string($bytes) && strlen($bytes) === $info['size'] && crc32($bytes) === $info['crc']);
            return $bytes;
        } finally {
            fclose($stream);
        }
    }

    private function xml(string $name): DOMXPath {
        $bytes = $this->part($name);
        self::require(!str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8')
            && substr_count($bytes, '<') <= 40000
            && !preg_match('~<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)|<\?xml\s[^?]*encoding\s*=\s*["\'](?!utf-8["\'])~i', $bytes));
        $doc = new DOMDocument();
        $doc->resolveExternals = false;
        $doc->substituteEntities = false;
        $flags = LIBXML_NONET | LIBXML_COMPACT | LIBXML_NOERROR | LIBXML_NOWARNING;
        if (defined('LIBXML_NO_XXE')) {
            $flags |= LIBXML_NO_XXE;
        }
        self::require($doc->loadXML($bytes, $flags) && $doc->doctype === null);
        $xp = new DOMXPath($doc, false);
        foreach (self::NS as $key => $uri) {
            $xp->registerNamespace($key, $uri);
        }
        return $xp;
    }

    private static function attr(DOMElement $node, string $namespace, string $name): string {
        return $node->getAttributeNS(self::NS[$namespace], $name);
    }

    private static function text(DOMElement $node): string {
        return $node->childElementCount === 0 ? $node->textContent : '';
    }

    private function word(): void {
        if ($this->zip->locateName('word/styles.xml') !== false) {
            $styles = $this->xml('word/styles.xml');
            self::require(!$styles->evaluate('boolean(/w:styles/w:docDefaults//*[self::w:vanish or self::w:webHidden or self::w:specVanish])'));
            $parents = [];
            foreach ($styles->query('/w:styles/w:style') as $style) {
                $name = self::attr($style, 'w', 'styleId');
                $parents[$name] = $styles->evaluate('string(w:basedOn/@w:val)', $style);
                if ($styles->evaluate('boolean(.//w:vanish|.//w:webHidden|.//w:specVanish)', $style)) {
                    self::require(!in_array(self::attr($style, 'w', 'default'), ['1', 'true'], true));
                    $this->hiddenStyles[$name] = true;
                }
            }
            $this->inherit($parents);
        }
        $xp = $this->xml('word/document.xml');
        $this->truncated = $xp->evaluate('boolean(//w:drawing|//w:pict|//w:sdt|//w:altChunk|//w:hyperlink|//w:fldSimple)');
        foreach ($xp->query('/w:document/w:body/w:p | /w:document/w:body/w:tbl/w:tr/w:tc/w:p') as $p) {
            if ($this->full()) {
                $this->truncated = true;
                break;
            }
            if ($xp->evaluate('boolean(w:pPr//*[self::w:vanish or self::w:webHidden or self::w:specVanish] | ancestor::w:tr/w:trPr/w:hidden | .//w:fldChar)', $p)
                || isset($this->hiddenStyles[$xp->evaluate('string(w:pPr/w:pStyle/@w:val)', $p)])
                || isset($this->hiddenStyles[$xp->evaluate('string(ancestor::w:tbl/w:tblPr/w:tblStyle/@w:val)', $p)])) {
                $this->truncated = true;
                continue;
            }
            $line = '';
            foreach ($xp->query('w:r', $p) as $run) {
                if ($xp->evaluate('boolean(w:rPr/w:vanish|w:rPr/w:webHidden|w:rPr/w:specVanish|w:instrText)', $run)
                    || isset($this->hiddenStyles[$xp->evaluate('string(w:rPr/w:rStyle/@w:val)', $run)])) {
                    $this->truncated = true;
                    continue;
                }
                foreach ($xp->query('w:t|w:tab|w:br|w:cr', $run) as $fragment) {
                    $line .= $fragment->localName === 't' ? self::text($fragment) : ' ';
                }
            }
            $this->add($line);
        }
    }

    /** Resolve explicit, internal references only, in presentation/workbook order.
     * Unlisted slide and worksheet files can contain deleted or orphaned data.
     */
    private function orderedParts(bool $slides): \Generator {
        [$base, $index, $type, $selector] = $slides
            ? ['ppt', 'presentation', 'slide', '/p:presentation/p:sldIdLst/p:sldId']
            : ['xl', 'workbook', 'worksheet', '/s:workbook/s:sheets/s:sheet'];
        $list = $this->xml("$base/$index.xml");
        $rels = $this->xml("$base/_rels/$index.xml.rels");
        $targets = [];
        foreach ($rels->query('/rel:Relationships/rel:Relationship') as $rel) {
            if ($rel->getAttribute('Type') !== self::NS['r'] . '/' . $type) {
                continue;
            }
            $id = $rel->getAttribute('Id');
            $target = $rel->getAttribute('Target');
            $pattern = $slides ? 'slides/slide' : 'worksheets/sheet';
            self::require($id !== '' && !isset($targets[$id])
                && in_array($rel->getAttribute('TargetMode'), ['', 'Internal'], true)
                && preg_match("~^(?:/$base/)?({$pattern}[0-9]{1,6}\.xml)$~D", $target, $match) === 1);
            $targets[$id] = $base . '/' . $match[1];
        }
        $seen = [];
        foreach ($list->query($selector) as $i => $entry) {
            if ($this->full() || $i >= 64) {
                $this->truncated = true;
                break;
            }
            $part = $targets[self::attr($entry, 'r', 'id')] ?? null;
            self::require($part !== null && !isset($seen[$part]));
            $seen[$part] = true;
            if (!in_array($entry->getAttribute('state'), ['', 'visible'], true)
                || !in_array($entry->getAttribute('show'), ['', '1', 'true'], true)) {
                $this->truncated = true;
                continue;
            }
            yield $i + 1 => $this->xml($part);
        }
    }

    private function slides(): void {
        foreach ($this->orderedParts(true) as $number => $xp) {
            $root = $xp->query('/p:sld')->item(0);
            self::require($root instanceof DOMElement);
            if (!in_array($root->getAttribute('show'), ['', '1', 'true'], true)) {
                $this->truncated = true;
                continue;
            }
            $lines = [];
            // Only slide-body shapes. Skip notes, comments, layouts, master
            // placeholders, alternate-content fallbacks and hidden shapes.
            $paths = '/p:sld/p:cSld/p:spTree/p:sp | /p:sld/p:cSld/p:spTree/p:grpSp/p:sp';
            foreach ($xp->query($paths) as $shape) {
                if ($xp->evaluate('boolean(p:nvSpPr/p:cNvPr[@hidden or a:hlinkClick] | ../p:nvGrpSpPr/p:cNvPr[@hidden] | p:nvSpPr/p:nvPr/p:ph[@type="sldNum" or @type="ftr" or @type="dt" or @type="hdr"])', $shape)) {
                    $this->truncated = true;
                    continue;
                }
                foreach ($xp->query('p:txBody/a:p', $shape) as $paragraph) {
                    $line = '';
                    foreach ($xp->query('a:r[not(a:rPr/a:hlinkClick or a:rPr/a:noFill or a:rPr//a:alpha[@val="0"])]/a:t', $paragraph) as $run) {
                        $line .= self::text($run);
                    }
                    $lines[] = $line;
                }
            }
            $text = trim(implode(' · ', array_filter($lines, 'strlen')));
            if ($text === '' || $xp->evaluate('boolean(//p:pic|//p:graphicFrame|//a:hlinkClick|//p:grpSp/p:grpSp)')) {
                $this->truncated = true;
            }
            $this->add($text, "[$number] ");
        }
    }

    private function sheets(): void {
        $shared = null;
        if ($this->zip->locateName('xl/sharedStrings.xml') !== false) {
            $shared = $this->xml('xl/sharedStrings.xml');
            $strings = $shared->query('/s:sst/s:si');
        }
        $hidden = [];
        if ($this->zip->locateName('xl/styles.xml') !== false) {
            $styles = $this->xml('xl/styles.xml');
            $custom = [];
            foreach ($styles->query('/s:styleSheet/s:numFmts/s:numFmt') as $fmt) {
                $custom[$fmt->getAttribute('numFmtId')] = true;
            }
            foreach ($styles->query('/s:styleSheet/s:cellXfs/s:xf') as $idx => $xf) {
                $id = $xf->getAttribute('numFmtId');
                // Custom formats may suppress a value entirely (e.g. ";;;").
                if (isset($custom[$id]) || (int)$id >= 164 || $styles->evaluate('boolean(s:protection[@hidden="1" or @hidden="true"])', $xf)) {
                    $hidden[$idx] = true;
                }
            }
        }
        $cache = [];
        foreach ($this->orderedParts(false) as $number => $xp) {
            if ($xp->evaluate('boolean(/s:worksheet/s:sheetFormatPr[@zeroHeight="1" or @zeroHeight="true"])')) {
                $this->truncated = true;
                continue;
            }
            $columns = [];
            foreach ($xp->query('/s:worksheet/s:cols/s:col') as $def) {
                if (!in_array($def->getAttribute('hidden'), ['', '0', 'false'], true)
                    || ($def->hasAttribute('width') && (float)$def->getAttribute('width') <= 0)
                    || isset($hidden[$def->getAttribute('style')])) {
                    $min = (int)$def->getAttribute('min');
                    $max = (int)$def->getAttribute('max');
                    self::require($min >= 1 && $max >= $min && $max <= 16384);
                    $columns[] = [$min, $max];
                }
            }
            self::require(count($columns) <= 128);
            foreach ($xp->query('/s:worksheet/s:sheetData/s:row') as $row) {
                if ($this->full()) {
                    $this->truncated = true;
                    return;
                }
                if (!in_array($row->getAttribute('hidden'), ['', '0', 'false'], true)
                    || ($row->hasAttribute('ht') && (float)$row->getAttribute('ht') <= 0)
                    || isset($hidden[$row->getAttribute('s')])) {
                    $this->truncated = true;
                    continue;
                }
                $line = '';
                foreach ($xp->query('s:c', $row) as $cell) {
                    if (strlen($line) > 1600) {
                        $this->truncated = true;
                        break;
                    }
                    if (!preg_match('/^([A-Z]{1,3})([1-9]\d{0,6})$/D', $cell->getAttribute('r'), $match)
                        || isset($hidden[$cell->getAttribute('s') ?: '0']) || $xp->evaluate('boolean(s:f)', $cell)) {
                        $this->truncated = true;
                        continue;
                    }
                    $col = 0;
                    foreach (str_split($match[1]) as $letter) {
                        $col = 26 * $col + ord($letter) - 64;
                    }
                    foreach ($columns as [$min, $max]) {
                        if ($col >= $min && $col <= $max) {
                            $this->truncated = true;
                            continue 2;
                        }
                    }
                    $type = $cell->getAttribute('t');
                    $value = $xp->evaluate('string(s:v/text())', $cell);
                    if ($type === 's') {
                        self::require($shared !== null && preg_match('/^\d{1,6}$/D', $value) === 1);
                        $index = (int)$value;
                        $item = $strings->item($index);
                        self::require($item instanceof DOMElement);
                        $value = $cache[$index] ??= $this->cellText($shared, $item);
                    } elseif ($type === 'inlineStr') {
                        $item = $xp->query('s:is', $cell)->item(0);
                        $value = $item instanceof DOMElement ? $this->cellText($xp, $item) : '';
                    } elseif (!in_array($type, ['', 'n', 'b', 'str', 'd'], true)) {
                        $this->truncated = true;
                        continue;
                    }
                    if ($value !== '') {
                        $line .= ($line === '' ? '' : ' · ') . $value;
                    }
                }
                $this->add($line, "[$number] ");
            }
        }
    }

    private function cellText(DOMXPath $xp, DOMElement $node): string {
        $text = '';
        foreach ($xp->query('s:t|s:r/s:t', $node) as $fragment) {
            $text .= self::text($fragment);
        }
        return $text;
    }

    private function inherit(array $parents): void {
        self::require(count($parents) <= 4096);
        foreach ($parents as $name => $parent) {
            $depth = 0;
            while ($parent !== '') {
                if (isset($this->hiddenStyles[$parent]) || ++$depth > 20) {
                    $this->hiddenStyles[$name] = true;
                    break;
                }
                $parent = $parents[$parent] ?? '';
            }
        }
    }

    private function openDocument(string $type): void {
        self::require($this->part('mimetype') === self::TYPES[$type][0]);
        $xp = $this->xml('content.xml');
        $parents = [];
        $sources = [$xp];
        if ($this->zip->locateName('styles.xml') !== false) {
            $sources[] = $this->xml('styles.xml');
        }
        $hidden = '*[@text:display="none" or @table:display="false" or @table:display="0" or @presentation:visibility="hidden" or @draw:display="none" or @draw:display="printer" or number(translate(@style:row-height,"cmpitnx",""))=0 or number(translate(@style:column-width,"cmpitnx",""))=0]';
        foreach ($sources as $source) {
            self::require(!$source->evaluate('boolean(//style:default-style/' . $hidden . ')'));
            foreach ($source->query('//draw:layer[@draw:display="none" or @draw:display="printer"]') as $layer) {
                $this->hiddenLayers[self::attr($layer, 'draw', 'name')] = true;
            }
            foreach ($source->query('//style:style') as $style) {
                $name = self::attr($style, 'style', 'name');
                $parents[$name] = self::attr($style, 'style', 'parent-style-name');
                if ($source->evaluate('boolean(' . $hidden . ')', $style)) {
                    $this->hiddenStyles[$name] = true;
                }
            }
        }
        $this->inherit($parents);
        $this->truncated = $xp->evaluate('boolean(//draw:image|//draw:object|//text:a|//text:hidden-text|//text:tracked-changes|//office:annotation)');
        $body = '/office:document-content/office:body/';
        if ($type === 'odt') {
            $text = $xp->query($body . 'office:text')->item(0);
            self::require($text instanceof DOMElement);
            // Section content may be conditional or linked. Only ordinary
            // direct paragraphs and list text are in the plain excerpt.
            if ($xp->evaluate('boolean(text:section|table:table)', $text)) {
                $this->truncated = true;
            }
            foreach ($xp->query('text:p|text:h|text:list/text:list-item/text:p', $text) as $p) {
                if ($this->full()) {
                    $this->truncated = true;
                    return;
                }
                $this->add($this->odfText($p));
            }
        } elseif ($type === 'odp') {
            foreach ($xp->query($body . 'office:presentation/draw:page') as $index => $page) {
                if ($this->full()) {
                    $this->truncated = true;
                    return;
                }
                if ($this->odfHidden($page)) {
                    continue;
                }
                $lines = [];
                foreach ($xp->query('draw:frame|draw:custom-shape', $page) as $shape) {
                    if ($this->odfHidden($shape)) {
                        continue;
                    }
                    foreach ($xp->query('draw:text-box/text:p|draw:text-box/text:list/text:list-item/text:p|text:p', $shape) as $p) {
                        $lines[] = $this->odfText($p);
                    }
                }
                $line = implode(' · ', array_filter($lines, 'strlen'));
                if ($line === '' || $xp->evaluate('boolean(draw:g)', $page)) {
                    $this->truncated = true;
                }
                $this->add($line, '[' . ($index + 1) . '] ');
            }
        } else {
            foreach ($xp->query($body . 'office:spreadsheet/table:table') as $index => $sheet) {
                if ($this->odfHidden($sheet) || $xp->evaluate('boolean(table:table-column-group|table:table-header-columns|table:table-columns)', $sheet)) {
                    $this->truncated = true;
                    continue;
                }
                $columns = [];
                $pos = 1;
                foreach ($xp->query('table:table-column', $sheet) as $def) {
                    $next = $pos + $this->repeat($def);
                    if ($this->odfHidden($def)) {
                        $columns[] = [$pos, $next];
                    }
                    $pos = $next;
                }
                self::require(count($columns) <= 128);
                foreach ($xp->query('table:table-row', $sheet) as $row) {
                    if ($this->full()) {
                        $this->truncated = true;
                        return;
                    }
                    if ($this->odfHidden($row)) {
                        continue;
                    }
                    $line = '';
                    $pos = 1;
                    foreach ($xp->query('table:table-cell|table:covered-table-cell', $row) as $cell) {
                        if (strlen($line) > 1600) {
                            $this->truncated = true;
                            break;
                        }
                        $column = $pos;
                        $pos += $this->repeat($cell);
                        if ($cell->localName !== 'table-cell' || self::attr($cell, 'table', 'formula') !== '' || $this->odfHidden($cell)) {
                            $this->truncated = true;
                            continue;
                        }
                        foreach ($columns as [$start, $end]) {
                            if ($column >= $start && $column < $end) {
                                continue 2;
                            }
                        }
                        foreach ($xp->query('text:p', $cell) as $p) {
                            $value = $this->odfText($p);
                            if ($value !== '') {
                                $line .= ($line === '' ? '' : ' · ') . $value;
                            }
                        }
                    }
                    $this->add($line, '[' . ($index + 1) . '] ');
                }
            }
        }
    }

    /** Repeated cells only move the cursor; never expand a repeat count. */
    private function repeat(DOMElement $node): int {
        $raw = self::attr($node, 'table', 'number-columns-repeated');
        if ($raw === '') {
            return 1;
        }
        self::require(preg_match('/^[1-9]\d{0,4}$/D', $raw) === 1 && (int)$raw <= 16384);
        return (int)$raw;
    }

    private function odfHidden(DOMElement $el): bool {
        if (isset($this->hiddenLayers[self::attr($el, 'draw', 'layer')])
            || isset($this->hiddenStyles[self::attr($el, 'draw', 'text-style-name')])) {
            $this->truncated = true;
            return true;
        }
        foreach (['text', 'table', 'draw', 'presentation'] as $ns) {
            if (isset($this->hiddenStyles[self::attr($el, $ns, 'style-name')])
                || in_array(self::attr($el, $ns, 'display'), ['none', 'false', '0', 'condition', 'printer'], true)
                || in_array(self::attr($el, $ns, 'visibility'), ['hidden', 'collapse', 'filter'], true)) {
                $this->truncated = true;
                return true;
            }
        }
        return false;
    }

    private function odfText(DOMElement $p, int $depth = 0): string {
        if ($depth > 12 || $this->odfHidden($p)
            || $p->getElementsByTagNameNS(self::NS['text'], 'hidden-paragraph')->length > 0) {
            $this->truncated = true;
            return '';
        }
        if ($depth === 0) {
            for ($parent = $p->parentNode; $parent instanceof DOMElement && $parent->namespaceURI !== self::NS['office']; $parent = $parent->parentNode) {
                if ($this->odfHidden($parent)) {
                    return '';
                }
            }
        }
        $line = '';
        foreach ($p->childNodes as $child) {
            if ($child instanceof DOMText) {
                $line .= $child->nodeValue;
            } elseif ($child instanceof DOMElement && $child->namespaceURI === self::NS['text']) {
                if ($child->localName === 'span') {
                    $line .= $this->odfText($child, $depth + 1);
                } elseif (in_array($child->localName, ['s', 'tab', 'line-break'], true)) {
                    $line .= ' ';
                } else {
                    $this->truncated = true;
                }
            }
        }
        return $line;
    }
}
