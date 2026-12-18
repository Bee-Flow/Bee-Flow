<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

// Run via ./tests/document-excerpt.sh. Load the real NC35 interfaces and
// controller classes without booting Nextcloud, connecting to a DB or using
// any existing account, installation or document.
use OCA\OneSpaceBeeFlow\Controller\DocumentController;
use OCA\OneSpaceBeeFlow\Service\DocumentAccess;
use OCA\OneSpaceBeeFlow\Service\DocumentExcerpt;
use OCP\Constants;
use OCP\Files\Node;
use OCP\Files\Storage\ISharedStorage;
use OCP\Share\IShare;

if (PHP_SAPI !== 'cli') {
    exit;
}
require '/usr/src/nextcloud/lib/composer/autoload.php';
require '/usr/src/nextcloud/3rdparty/autoload.php';
require __DIR__ . '/../onespace_beeflow/lib/AppInfo/Application.php';
require __DIR__ . '/../onespace_beeflow/lib/Controller/DocumentController.php';
require __DIR__ . '/../onespace_beeflow/lib/Service/DocumentAccess.php';
require __DIR__ . '/../onespace_beeflow/lib/Service/DocumentExcerpt.php';

function check(bool $valid, string $test): void {
    if (!$valid) {
        throw new RuntimeException($test);
    }
}

final class FixtureTemp extends OC\TempManager {
    public function __construct() {}
    public function getTemporaryFile($postFix = ''): string|false { return tempnam('/tmp', 'os-test-'); }
}
final class FixtureShare extends OC\Share20\Share {
    public bool $downloadable = true;
    public bool $hidden = false;
    public int $kind = IShare::TYPE_USER;
    public bool $accepted = true;
    public bool $expired = false;
    public int $granted = Constants::PERMISSION_READ | Constants::PERMISSION_UPDATE;
    public int $nodeId = 73;
    public ?string $recipient = null;
    public function __construct() {}
    public function getNodeId(): int { return $this->nodeId; }
    public function getSharedWith(): ?string { return $this->recipient; }
    public function getPermissions(): int { return $this->granted; }
    public function isExpired(): bool { return $this->expired; }
    public function canDownload(): bool { return $this->downloadable; }
    public function getHideDownload(): bool { return $this->hidden; }
    public function getShareType(): int { return $this->kind; }
    public function getStatus(): int { return $this->accepted ? IShare::STATUS_ACCEPTED : IShare::STATUS_REJECTED; }
}
final class FixtureShares extends OC\Share20\Manager {
    public array $grants = [];
    public function __construct() {}
    public function getSharedWith(string $userId, int $shareType, ?Node $node = null, int $limit = 50, int $offset = 0): array {
        check($userId === 'local-account' && $node !== null && $limit === -1, 'scoped grant lookup');
        return array_filter($this->grants, static fn ($g) => $g->kind === $shareType);
    }
}
final class FixtureGroups extends OC\Group\Manager {
    public bool $member = true;
    public function __construct() {}
    public function isInGroup($userId, $group): bool { return $this->member && $userId === 'local-account' && $group === 'staff'; }
}
final class FixtureStorage extends OC\Files\Storage\Local {
    public ?FixtureShare $shared = null;
    public function __construct(array $parameters = []) {}
    public function instanceOfStorage(string $class): bool { return $class === ISharedStorage::class && $this->shared !== null; }
    public function getShare(): IShare { return $this->shared; }
}
final class FixtureFile extends OC\Files\Node\File {
    public FixtureStorage $source;
    public int $reads = 0;
    public bool $readable = true;
    public bool $writable = true;
    public bool $sharedWithoutStorage = false;
    public string $tag = 'aa111bbb';
    public ?Closure $whenOpened = null;
    public string $folder = '/user/files/Local';
    public ?int $reported = null;
    public function __construct(public string $title, public string $mime, public string $bytes) {
        $this->source = new FixtureStorage();
    }
    public function isReadable(): bool { return $this->readable; }
    public function isUpdateable(): bool { return $this->writable; }
    public function isShared(): bool { return $this->sharedWithoutStorage || $this->source->shared !== null; }
    public function getId(): int { return 73; }
    public function getName(): string { return $this->title; }
    public function getMimeType(): string { return $this->mime; }
    public function getStorage(): FixtureStorage { return $this->source; }
    public function getSize($includeMounts = true): int { return $this->reported ?? strlen($this->bytes); }
    public function getPath(): string { return $this->folder . '/' . $this->title; }
    public function getEtag(): string { return $this->tag; }
    public function fopen($mode) {
        check($mode === 'rb', 'only read mode');
        $this->reads++;
        $stream = fopen('php://memory', 'w+b');
        fwrite($stream, $this->bytes);
        rewind($stream);
        if ($this->whenOpened) {
            ($this->whenOpened)();
        }
        return $stream;
    }
}
final class FixtureFolder extends OC\Files\Node\Folder {
    public bool $inside = true;
    public function __construct() {}
    public function getId(): int { return 94; }
    public function isReadable(): bool { return true; }
    public function isSubNode($node): bool { return $this->inside; }
}
final class FixtureHome extends OC\Files\Node\Folder {
    public bool $inside = true;
    public function __construct(public FixtureFile $fixture, public FixtureFolder $folder = new FixtureFolder()) {}
    public function getFirstNodeById(int $id): ?Node { return match ($id) { 99 => null, 94 => $this->folder, default => $this->fixture }; }
    public function isSubNode($node): bool { return $this->inside; }
    public function getRelativePath($path): string { return substr($path, strlen('/user/files')); }
}
final class FixtureRoot extends OC\Files\Node\Root {
    public function __construct(public FixtureHome $home) {}
    public function getUserFolder($userId): FixtureHome {
        check($userId === 'local-account', 'wrong user folder');
        return $this->home;
    }
}
final class FixtureUser extends OC\User\User {
    public function __construct() {}
    public function getUID(): string { return 'local-account'; }
}
final class FixtureSession extends OC\User\Session {
    public bool $loggedIn = true;
    public function __construct() {}
    public function getUser(): ?FixtureUser { return $this->loggedIn ? new FixtureUser() : null; }
}
final class FixtureRequest extends OC\AppFramework\Http\Request {
    public function __construct() {}
}

function package(array $entries): string {
    $out = tempnam('/tmp', 'os-pkg-');
    try {
        $zip = new ZipArchive();
        check($zip->open($out, ZipArchive::OVERWRITE) === true, 'open archive');
        foreach ($entries as $name => $entry) {
            check($zip->addFromString($name, $entry), 'write archive');
        }
        check($zip->close(), 'close archive');
        return file_get_contents($out);
    } finally {
        unlink($out);
    }
}

function excerpt(FixtureFile $file): array {
    $result = DocumentExcerpt::read($file, new FixtureTemp());
    $units = 0;
    foreach ($result['items'] as $entry) {
        $length = intdiv(strlen(mb_convert_encoding($entry, 'UTF-16LE', 'UTF-8')), 2);
        check($length > 0 && $length <= 390 && mb_check_encoding($entry, 'UTF-8'), 'unit length');
        check(!preg_match('/Private|Hidden|credential|example\.invalid|https?:|@|[<>]/i', $entry), 'private data exposed');
        $units += $length;
    }
    check($units <= 7000 && count($result['items']) <= 22, 'total size');
    check(!glob('/tmp/os-test-*'), 'temporary file left behind');
    return $result;
}
function rejects(FixtureFile $file, string $reason): void {
    try {
        DocumentExcerpt::read($file, new FixtureTemp());
    } catch (UnexpectedValueException) {
        check(!glob('/tmp/os-test-*'), 'temporary file left on error');
        return;
    }
    throw new RuntimeException("Expected rejection: $reason");
}

$txt = new FixtureFile('notes.txt', 'text/plain', "Line one\nLine two");
check(excerpt($txt) === ['items' => ['Line one', 'Line two'], 'truncated' => false], 'plain text');
$txt->bytes = str_repeat("One useful piece of text\n", 50);
$result = excerpt($txt);
check(count($result['items']) === 22 && $result['truncated'], 'item limit');
$txt->bytes = str_repeat("💡 ", 5000);
$result = excerpt($txt);
check(count($result['items']) === 18 && $result['truncated'], 'UTF16 limit');
$txt->bytes = str_repeat('One paragraph 💡 ', 100) . 'end';
$result = excerpt($txt);
check(!$result['truncated'] && implode('', $result['items']) === $txt->bytes, 'long paragraph');
$txt->bytes = "Visible\nPrivate /home/user/sample\nPrivate https://example.invalid\nPrivate \\\\server\\share\nPrivate ../file\nPrivate example.invalid";
check(excerpt($txt) === ['items' => ['Visible'], 'truncated' => true], 'paths and addresses');
$md = new FixtureFile('meeting.md', 'text/markdown', "---\nPrivate: true\n---\n# Notes\n[Link](https://example.invalid/)\n~~~\nHidden\n~~~\nKey point\nToken: credential\n");
check(excerpt($md) === ['items' => ['# Notes', 'Key point'], 'truncated' => true], 'Markdown');
rejects(new FixtureFile('x.md', 'text/markdown', '<script>Hidden</script>'), 'scripts');
rejects(new FixtureFile('x.md', 'text/markdown', "<div hidden>\nPrivate\n</div>"), 'hidden Markdown HTML');
rejects(new FixtureFile('x.md', 'text/markdown', "Text\0Hidden"), 'binary');
rejects(new FixtureFile('x.txt', 'text/plain', str_repeat('x', 524289)), 'size');
rejects(new FixtureFile('x.txt', 'text/plain', "a\xff"), 'bad encoding');
rejects(new FixtureFile('x.txt', 'image/jpeg', "Picture"), 'mime mismatch');
rejects(new FixtureFile('x.php', 'text/plain', 'raw'), 'type');
$txt->reported = 45;
rejects($txt, 'size mismatch');
echo "OK text, Markdown, redaction, UTF-16 limits and unsupported formats\n";

$txt = new FixtureFile('public.txt', 'text/plain', 'Safe text');
$home = new FixtureHome($txt);
$session = new FixtureSession();
$root = new FixtureRoot($home);
$shares = new FixtureShares();
$groups = new FixtureGroups();
$access = new DocumentAccess($root, $shares, $groups);
$controller = new DocumentController(new FixtureRequest(), $session, $access, new FixtureTemp());
$editor = static function (?bool $editable, int $id = 73) use ($controller): void {
    $response = $controller->editor($id);
    check($response->getStatus() === ($editable === null ? 404 : 200), 'editor status ' . $response->getStatus());
    check($response->getData() === ($editable === null ? [] : ['name' => 'public.txt', 'editable' => $editable]), 'editor capability');
};
$call = function (int $status, int $id = 73, string $name = 'public.txt') use ($controller): void {
    $res = $controller->excerpt($id, $name);
    check($res->getStatus() === $status, "status expected $status received " . $res->getStatus());
    check(str_contains((new ReflectionProperty(OCP\AppFramework\Http\Response::class, 'headers'))->getValue($res)['Cache-Control'] ?? '', 'no-store'), 'private cache policy');
    check($res->getData() === ($status === 200 ? ['items' => ['Safe text'], 'truncated' => false, 'etag' => 'aa111bbb'] : []), 'unexpected payload');
};
$session->loggedIn = false;
$call(401);
$editor(null);
$session->loggedIn = true;
$editor(true);
$editor(null, 72);
$txt->writable = false;
$editor(false);
$txt->writable = true;
$call(404, 0);
$call(404, 73, 'other.txt');
$call(404, 73, '../public.txt');
$call(404, 72);
$call(404, 99);
$home->inside = false;
$call(404);
$home->inside = true;
$txt->folder = '/user/files/.test';
$call(404);
$txt->folder = '/user/files/Local';
$txt->readable = false;
$call(404);
$txt->readable = true;
$txt->sharedWithoutStorage = true;
$call(404);
$editor(null);
$txt->sharedWithoutStorage = false;
$share = $txt->source->shared = new FixtureShare();
$share->hidden = true;
$call(404);
$share->hidden = false;
$share->downloadable = false;
$call(404);
$share->downloadable = true;
$share->kind = IShare::TYPE_LINK;
$call(404);
$share->kind = IShare::TYPE_GROUP;
$share->accepted = false;
$call(404);
check($txt->reads === 0, 'content read before authorisation');
$share->accepted = true;
$editor(null);
$call(404);
$grant = new FixtureShare();
$grant->kind = IShare::TYPE_GROUP;
$grant->recipient = 'staff';
$shares->grants = [$grant];
foreach ([
    [$share, 'expired', true], [$grant, 'expired', true], [$grant, 'hidden', true],
    [$grant, 'downloadable', false], [$grant, 'accepted', false], [$grant, 'granted', 0],
    [$grant, 'recipient', 'unknown'], [$groups, 'member', false], [$grant, 'nodeId', 94],
    [$share, 'kind', IShare::TYPE_EMAIL], [$share, 'kind', IShare::TYPE_LINK],
] as [$item, $field, $value]) {
    $previous = $item->$field;
    $item->$field = $value;
    $call(404);
    $editor(null);
    $item->$field = $previous;
}
check($txt->reads === 0, 'grant verified before reading');
$editor(true);
$grant->granted = Constants::PERMISSION_READ;
$editor(false);
$call(200);
$grant->granted |= Constants::PERMISSION_UPDATE;
$share->granted = Constants::PERMISSION_READ;
$editor(false);
$share->granted |= Constants::PERMISSION_UPDATE;
$grant->nodeId = $share->nodeId = 94;
$home->folder->inside = false;
$editor(null);
$call(404);
$home->folder->inside = true;
$editor(true);
$call(200);
$grant->kind = IShare::TYPE_USER;
$grant->recipient = 'different-user';
$call(404);
$editor(null);
$grant->recipient = 'local-account';
$editor(true);
$call(200);
$txt->whenOpened = static fn () => $shares->grants = [];
$call(404);
$shares->grants = [$grant];
$txt->whenOpened = static fn () => $txt->folder = '/user/files/Elsewhere';
$call(404);
$txt->folder = '/user/files/Local';
$txt->whenOpened = null;
$call(200);
$txt->whenOpened = static fn () => $share->hidden = true;
$call(404);
$txt->source->shared = null;
$txt->whenOpened = static fn () => $session->loggedIn = false;
$call(404);
$session->loggedIn = true;
$txt->whenOpened = static fn () => $txt->tag = 'different';
$call(404);
$txt->tag = 'aa111bbb';
$txt->whenOpened = null;
$call(200);
$txt->bytes = '';
$call(422);
$route = new ReflectionMethod(DocumentController::class, 'excerpt');
check(count($route->getAttributes()) === 2, 'route protections');
check($route->getAttributes(OCP\AppFramework\Http\Attribute\FrontpageRoute::class)[0]->getArguments() === ['verb' => 'POST', 'url' => '/document/{id}'], 'POST route');
check(count($route->getAttributes(OCP\AppFramework\Http\Attribute\NoAdminRequired::class)) === 1, 'user route');
echo "OK NC35 user, file id and name, scope, read permission, downloads, hidden/public shares, revocation and ETag\n";

$docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
$w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
$docx = [
    'word/document.xml' => <<<XML
    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="$w"><w:body>
            <w:p><w:r><w:t>Agenda</w:t></w:r><w:r><w:tab/><w:t>Item one</w:t></w:r></w:p>
            <w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>Hidden</w:t></w:r></w:p>
            <w:p><w:del><w:r><w:t>Hidden</w:t></w:r></w:del>
              <w:hyperlink><w:r><w:t>Private</w:t></w:r></w:hyperlink>
              <w:r><w:rPr><w:rStyle w:val="quiet"/></w:rPr><w:t>Private</w:t></w:r>
            </w:p>
            <w:p><w:pPr><w:pStyle w:val="inherits"/></w:pPr><w:r><w:t>Private</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Visible table</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:p><w:r><w:t>https://example.invalid/path</w:t></w:r></w:p>
        </w:body></w:document>
    XML,
    'word/styles.xml' => <<<XML
        <w:styles xmlns:w="$w"><w:style w:styleId="quiet"><w:rPr><w:webHidden/></w:rPr></w:style>
          <w:style w:styleId="inherits"><w:basedOn w:val="quiet"/></w:style></w:styles>
    XML,
    'word/comments.xml' => 'Private',
    'word/header1.xml' => 'Hidden',
    'word/footnotes.xml' => 'Private',
    'docProps/core.xml' => 'Private',
];
$makeWord = static fn (array $files) => new FixtureFile('agenda.docx', $docxMime, package($files));
check(excerpt($makeWord($docx)) === ['items' => ['Agenda Item one', 'Visible table'], 'truncated' => true], 'Word body');
echo "OK DOCX body, tables, hidden and inherited styles, revisions, metadata, comments and links\n";

$rel = 'http://schemas.openxmlformats.org/package/2006/relationships';
$r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
$p = 'http://schemas.openxmlformats.org/presentationml/2006/main';
$a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
$slide = static fn (string $title, string $attrs = '') => <<<XML
    <p:sld xmlns:p="$p" xmlns:a="$a" $attrs><p:cSld><p:spTree>
      <p:sp><p:txBody><a:p><a:r><a:t>$title</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr hidden="1"/></p:nvSpPr>
        <p:txBody><a:p><a:r><a:t>Hidden</a:t></a:r></a:p></p:txBody></p:sp>
      <p:grpSp><p:nvGrpSpPr><p:cNvPr hidden="1"/></p:nvGrpSpPr><p:sp>
        <p:txBody><a:p><a:r><a:t>Hidden</a:t></a:r></a:p></p:txBody></p:sp></p:grpSp>
    </p:spTree></p:cSld></p:sld>
XML;
$pptx = [
    'ppt/presentation.xml' => <<<XML
        <p:presentation xmlns:p="$p" xmlns:r="$r"><p:sldIdLst>
          <p:sldId r:id="last"/><p:sldId r:id="hidden"/><p:sldId r:id="first"/>
        </p:sldIdLst></p:presentation>
    XML,
    'ppt/_rels/presentation.xml.rels' => <<<XML
        <Relationships xmlns="$rel">
          <Relationship Id="first" Target="slides/slide1.xml" Type="$r/slide"/>
          <Relationship Id="last" Target="/ppt/slides/slide3.xml" Type="$r/slide"/>
          <Relationship Id="hidden" Target="slides/slide2.xml" Type="$r/slide"/>
        </Relationships>
    XML,
    'ppt/slides/slide1.xml' => $slide('Review'),
    'ppt/slides/slide2.xml' => $slide('Private', 'show="0"'),
    'ppt/slides/slide3.xml' => $slide('Title'),
    'ppt/slides/slide4.xml' => $slide('Private'),
    'ppt/notesSlides/notesSlide1.xml' => $slide('Private'),
    'ppt/comments/comment1.xml' => 'Private',
];
$makeSlides = static fn (array $parts) => new FixtureFile('demo.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', package($parts));
check(excerpt($makeSlides($pptx)) === ['items' => ['[1] Title', '[3] Review'], 'truncated' => true], 'presentation order');
$pptx['ppt/_rels/presentation.xml.rels'] = str_replace('Id="last"', 'Id="last" TargetMode="External"', $pptx['ppt/_rels/presentation.xml.rels']);
rejects($makeSlides($pptx), 'external reference');
echo "OK PPTX presentation order, hidden and orphaned slides, notes, hidden shapes, external references\n";

$s = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
$xlsx = [
    'xl/workbook.xml' => <<<XML
        <workbook xmlns="$s" xmlns:r="$r"><sheets>
          <sheet r:id="one" name="Numbers"/><sheet r:id="two" state="veryHidden" name="Private"/>
          <sheet r:id="three" state="hidden" name="Private"/>
        </sheets></workbook>
    XML,
    'xl/_rels/workbook.xml.rels' => <<<XML
        <Relationships xmlns="$rel">
          <Relationship Id="one" Target="worksheets/sheet1.xml" Type="$r/worksheet"/>
          <Relationship Id="two" Target="worksheets/sheet2.xml" Type="$r/worksheet"/>
          <Relationship Id="three" Target="worksheets/sheet3.xml" Type="$r/worksheet"/>
        </Relationships>
    XML,
    'xl/worksheets/sheet1.xml' => <<<XML
        <worksheet xmlns="$s">
          <cols><col min="2" max="4" hidden="1"/></cols>
          <sheetData>
            <row r="1"><c r="A1" t="s"><v>1</v></c>
             <c r="B1" t="s"><v>0</v></c><c r="C1" t="str"><v>Private</v></c>
             <c r="E1" t="inlineStr"><is><t>Q1</t></is></c><c r="G1"><v>42</v></c>
             <c r="H1" s="1" t="str"><v>Hidden</v></c><c r="I1"><f>Private</f><v>Hidden</v></c></row>
            <row r="2" hidden="1"><c r="A2" t="s"><v>0</v></c></row>
            <row r="3" ht="0"><c r="A3" t="str"><v>Hidden</v></c></row>
          </sheetData>
        </worksheet>
    XML,
    'xl/worksheets/sheet2.xml' => 'Private',
    'xl/worksheets/sheet3.xml' => 'Private',
    'xl/styles.xml' => '<styleSheet xmlns="' . $s . '"><numFmts><numFmt numFmtId="167" formatCode=";;;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="167"/></cellXfs></styleSheet>',
    'xl/sharedStrings.xml' => '<sst xmlns="' . $s . '"><si><t>Private</t></si><si><r><t>Over</t></r><r><t>view</t></r></si><si><t>Hidden</t></si></sst>',
    'xl/comments1.xml' => 'Private',
];
check(excerpt(new FixtureFile('demo.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', package($xlsx))) ===
    ['items' => ['[1] Overview · Q1 · 42'], 'truncated' => true], 'workbook visibility');
echo "OK XLSX visible rows, columns, sheets, strings, formulas and custom formats\n";

$odf = static function (string $ext, string $body): FixtureFile {
    $kind = ['odt' => 'text', 'odp' => 'presentation', 'ods' => 'spreadsheet'][$ext];
    $mime = 'application/vnd.oasis.opendocument.' . $kind;
    $xml = <<<XML
        <office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
           xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
           xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
           xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
           xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0"
           xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
           <draw:layer-set><draw:layer draw:name="hiddenLayer" draw:display="none"/></draw:layer-set>
           <office:automatic-styles>
             <style:style style:name="t1"><style:text-properties text:display="none"/></style:style>
             <style:style style:name="s1"><style:table-properties table:display="false"/></style:style>
             <style:style style:name="p1"><style:drawing-page-properties presentation:visibility="hidden"/></style:style>
           </office:automatic-styles>
           <office:body><office:$kind>$body</office:$kind></office:body>
        </office:document-content>
    XML;
    return new FixtureFile("demo.$ext", $mime, package(['mimetype' => $mime, 'content.xml' => $xml, 'meta.xml' => 'Private']));
};
check(excerpt($odf('odt', '<text:h>Minutes</text:h><text:p>Intro <text:span>details</text:span><text:span text:style-name="t1">Private</text:span>'
    . '<office:annotation><text:p>Hidden</text:p></office:annotation><text:a>Private</text:a></text:p>'
    . '<text:p><text:hidden-paragraph/>Private</text:p><text:section text:display="none"><text:p>Hidden</text:p></text:section>'))['items'] ===
    ['Minutes', 'Intro details'], 'OpenDocument paragraphs');
$shape = '<draw:frame><draw:text-box><text:p>Private</text:p></draw:text-box></draw:frame>';
check(excerpt($odf('odp', '<draw:page><draw:frame><draw:text-box><text:p>Title</text:p></draw:text-box></draw:frame>'
    . '<draw:frame draw:layer="hiddenLayer"><draw:text-box><text:p>Hidden</text:p></draw:text-box></draw:frame>'
    . '<presentation:notes>' . $shape . '</presentation:notes></draw:page>'
    . '<draw:page presentation:visibility="hidden">' . $shape . '</draw:page>'
    . '<draw:page draw:style-name="p1">' . $shape . '</draw:page>'))['items'] === ['[1] Title'], 'OpenDocument slides');
$cell = '<table:table-cell><text:p>Hidden</text:p></table:table-cell>';
check(excerpt($odf('ods', '<table:table><table:table-column table:visibility="collapse"/><table:table-column/>'
    . '<table:table-row>' . $cell . '<table:table-cell><text:p>Survey</text:p></table:table-cell>'
    . '<table:table-cell table:formula="x"><text:p>Private</text:p></table:table-cell></table:table-row>'
    . '<table:table-row table:visibility="filter">' . $cell . $cell . '</table:table-row></table:table>'
    . '<table:table table:style-name="s1"><table:table-row>' . $cell . '</table:table-row></table:table>'))['items'] === ['[1] Survey'], 'OpenDocument sheets');
echo "OK ODT ODP ODS bodies, styles, hidden content, slides, comments, notes and formulas\n";

foreach (['../entry', '/entry', 'word/../entry', 'a.zip', 'word/vbaProject.bin', 'scripts/run', 'hidden.js', 'WORD/DOCUMENT.XML'] as $name) {
    rejects($makeWord($docx + [$name => 'Private']), 'forbidden archive entry');
}
rejects($makeWord(['word/document.xml' => '<!DOCTYPE test><test/>']), 'DOCTYPE');
rejects($makeWord(['word/document.xml' => '<w:document']), 'invalid XML');
rejects($makeWord(['word/document.xml' => str_repeat('x', 180000)]), 'excessive ratio');
rejects($makeWord(['word/document.xml' => random_bytes(2 * 1024 * 1024 + 1)]), 'large XML part');
rejects($makeWord(['word/document.xml' => '<?xml version="1.0" encoding="UTF-16"?><test/>']), 'other encoding');
rejects(new FixtureFile('agenda.docx', $docxMime, 'Not a zip archive'), 'bad ZIP header');
rejects($odf('ods', '<table:table><table:table-column table:number-columns-repeated="999999999"/></table:table>'), 'excessive repeated columns');
echo "OK strict ZIP paths, bounded sizes, DTD, malformed XML and repeated cells, no leftover files\n";
