<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use OCP\ITempManager;
use UnexpectedValueException;
use XMLReader;
use ZipArchive;

/** Validate a bounded, macro-free Office Open XML package without extraction. */
final class OfficePackage {
    public const LIMIT = 14 * 1024 * 1024;
    private const TYPES = [
        'docx' => ['wordprocessingml.document', 'word/document.xml', 'wordprocessingml', 'document', 'body'],
        'xlsx' => ['spreadsheetml.sheet', 'xl/workbook.xml', 'spreadsheetml', 'workbook', 'sheets'],
        'pptx' => ['presentationml.presentation', 'ppt/presentation.xml', 'presentationml', 'presentation', 'sldIdLst'],
    ];
    private const RELATIONS = 'http://schemas.openxmlformats.org/package/2006/relationships';
    private const DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument';
    private const CONTENT_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';

    public static function mime(string $type): string {
        self::require(isset(self::TYPES[$type]));
        return 'application/vnd.openxmlformats-officedocument.' . self::TYPES[$type][0];
    }

    private static function require(bool $valid): void {
        if (!$valid) {
            throw new UnexpectedValueException();
        }
    }

    public static function validate(string $bytes, string $type, ITempManager $temporary): void {
        $size = strlen($bytes);
        self::require(isset(self::TYPES[$type]) && $size >= 22 && $size <= self::LIMIT
            && str_starts_with($bytes, "PK\x03\x04"));
        // Put a ceiling on the central directory before libzip allocates it.
        $end = unpack('Vmagic/vdisk/vstart/vcount/vtotal/Vsize/Voffset/vcomment', substr($bytes, -22));
        self::require($end['magic'] === 0x06054b50 && !$end['disk'] && !$end['start'] && !$end['comment']
            && $end['count'] === $end['total'] && $end['count'] >= 3 && $end['count'] <= 2048
            && $end['size'] <= 1048576 && $end['offset'] + $end['size'] === $size - 22);
        $path = $temporary->getTemporaryFile('.zip');
        self::require(is_string($path) && $path !== '' && !is_link($path));
        try {
            self::require(file_put_contents($path, $bytes) === $size);
            $zip = new ZipArchive();
            self::require($zip->open($path, ZipArchive::CHECKCONS | ZipArchive::RDONLY) === true);
            try {
                self::require($zip->numFiles === $end['count']);
                self::inspect($zip, $type);
            } finally {
                $zip->close();
            }
        } finally {
            @unlink($path);
        }
    }

    private static function inspect(ZipArchive $zip, string $type): void {
        $main = self::TYPES[$type][1];
        foreach (self::TYPES as $other => $info) {
            self::require(($zip->locateName($info[1]) !== false) === ($other === $type));
        }
        self::require($zip->locateName('[Content_Types].xml') !== false && $zip->locateName('_rels/.rels') !== false);
        $seen = [];
        $remaining = 64 * 1024 * 1024;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $part = $zip->statIndex($i);
            self::require(is_array($part));
            $name = $part['name'];
            $key = strtolower($name);
            $size = $part['size'];
            $remaining -= $size;
            self::require(strlen($name) <= 255 && !isset($seen[$key])
                && preg_match('~^[a-zA-Z0-9._ \[\]-]+(?:/[a-zA-Z0-9._ \[\]-]+)*/?$~D', $name) === 1
                && !preg_match('~(?:^|/)(?:\.{1,2}|macros?|scripts|activex|externallinks|macrosheets|querytables)(?:/|$)|vba(?:data|project)|(?:^|/)connections\.xml$|(?:^|/)embeddings/.~i', $name)
                && $part['encryption_method'] === ZipArchive::EM_NONE
                && in_array($part['comp_method'], [ZipArchive::CM_STORE, ZipArchive::CM_DEFLATE], true)
                && $size >= 0 && $remaining >= 0 && $size <= 16 * 1024 * 1024 && $size <= max(1, $part['comp_size']) * 250
                && $zip->getExternalAttributesIndex($i, $system, $attrs)
                && in_array(($attrs >> 16) & 0170000, [0, str_ends_with($name, '/') ? 0040000 : 0100000], true));
            $seen[$key] = true;
            if (str_ends_with($name, '/')) {
                self::require($size === 0);
                continue;
            }
            self::require($size > 0 && preg_match('/\.(?:xml|rels|png|jpe?g|gif|bmp|tiff?|webp|emf|wmf)$/iD', $name) === 1);
            $bytes = $zip->getFromIndex($i, $size + 1);
            self::require(is_string($bytes) && strlen($bytes) === $size && crc32($bytes) === $part['crc']);
            if (str_ends_with($key, '.xml') || str_ends_with($key, '.rels')) {
                self::xml($bytes, $name, $type, $main);
            }
            unset($bytes);
        }
    }

    private static function xml(string $bytes, string $name, string $type, string $main): void {
        self::require(!str_contains($bytes, "\0") && mb_check_encoding($bytes, 'UTF-8')
            && substr_count($bytes, '<') < 500000
            && !preg_match('~<!\s*(?:DOCTYPE|ENTITY)|<\?(?!xml\s)|<\?xml\s[^?]*encoding\s*=\s*["\'](?!utf-8["\'])~i', $bytes));
        $isTypes = $name === '[Content_Types].xml';
        $isRels = str_ends_with(strtolower($name), '.rels');
        $isRoot = $name === '_rels/.rels';
        $isMain = $name === $main;
        $expected = self::TYPES[$type];
        $namespace = 'http://schemas.openxmlformats.org/' . $expected[2] . '/2006/main';
        $xml = new XMLReader();
        $errors = libxml_use_internal_errors(true);
        try {
            libxml_clear_errors();
            self::require($xml->XML($bytes, 'UTF-8', LIBXML_NONET | LIBXML_COMPACT));
            $root = false;
            $match = 0;
            while ($xml->read()) {
                // Stop at the first parser warning, without retaining a
                // document's worth of diagnostics on malformed input.
                self::require(libxml_get_last_error() === false);
                if ($xml->nodeType !== XMLReader::ELEMENT) {
                    continue;
                }
                $local = $xml->localName;
                if (!$xml->depth) {
                    $root = true;
                    self::require((!$isTypes || $local === 'Types' && $xml->namespaceURI === self::CONTENT_TYPES)
                        && (!$isRels || $local === 'Relationships' && $xml->namespaceURI === self::RELATIONS)
                        && (!$isMain || $local === $expected[3] && $xml->namespaceURI === $namespace));
                } elseif ($isMain && $xml->depth === 1 && $local === $expected[4] && $xml->namespaceURI === $namespace) {
                    $match++;
                } elseif ($isTypes) {
                    $mime = $xml->getAttribute('ContentType');
                    self::require($xml->depth === 1 && $xml->namespaceURI === self::CONTENT_TYPES
                        && in_array($local, ['Default', 'Override'], true) && is_string($mime)
                        && !preg_match('~macro|activex|vba|oleobject|ms-excel\.sheet\.binary~i', $mime));
                    if ($xml->getAttribute('PartName') === '/' . $main) {
                        self::require($local === 'Override' && $mime === self::mime($type) . '.main+xml');
                        $match++;
                    }
                } elseif ($isRels) {
                    $rel = $xml->getAttribute('Type');
                    $target = $xml->getAttribute('Target');
                    $mode = $xml->getAttribute('TargetMode') ?? 'Internal';
                    self::require($xml->depth === 1 && $local === 'Relationship' && $xml->namespaceURI === self::RELATIONS
                        && is_string($target) && $target !== '' && is_string($rel)
                        && !preg_match('~macro|vba|activex|oleobject|attachedtemplate|externallink~i', $rel));
                    if ($mode === 'External') {
                        // Ordinary hyperlinks are inert here. Never resolve a
                        // relationship, fetch linked media or load templates.
                        self::require(str_ends_with($rel, '/hyperlink') && preg_match('~^(?:https?://|mailto:)~i', $target) === 1);
                    } else {
                        self::require($mode === 'Internal' && !preg_match('~[:\\\\]|^//~', $target));
                    }
                    if ($isRoot && $rel === self::DOCUMENT) {
                        self::require($target === $main || $target === '/' . $main);
                        $match++;
                    }
                }
            }
            self::require($root && libxml_get_last_error() === false && (!($isMain || $isTypes || $isRoot) || $match === 1));
        } finally {
            $xml->close();
            libxml_clear_errors();
            libxml_use_internal_errors($errors);
        }
    }
}
