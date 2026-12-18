<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

// Standalone NC35 CLI test. No server, database, network or real users.
namespace OCA\OneSpaceBeeFlow\Controller {
    // The CLI has no PHP upload handler. Trust only the single temp file
    // created by this test, so forged multipart paths are still rejected.
    function is_uploaded_file(string $path): bool {
        return PHP_SAPI === 'cli' && $path === ($GLOBALS['testupload'] ?? null);
    }
}

namespace {
use OCA\OneSpaceBeeFlow\Controller\OfficeFileController;
use OCA\OneSpaceBeeFlow\Service\DocumentAccess;
use OCA\OneSpaceBeeFlow\Service\OfficePackage;
use OCP\Constants;
use OCP\Files\IHomeStorage;
use OCP\Files\Mount\IMountPoint;
use OCP\Files\Node;
use OCP\Files\Storage\ISharedStorage;
use OCP\Lock\ILockingProvider;
use OCP\Share\IShare;

if (PHP_SAPI !== 'cli') {
    exit;
}
require '/usr/src/nextcloud/lib/composer/autoload.php';
require '/usr/src/nextcloud/3rdparty/autoload.php';
require __DIR__ . '/../onespace_beeflow/lib/AppInfo/Application.php';
require __DIR__ . '/../onespace_beeflow/lib/Controller/OfficeFileController.php';
require __DIR__ . '/../onespace_beeflow/lib/Service/DocumentAccess.php';
require __DIR__ . '/../onespace_beeflow/lib/Service/OfficePackage.php';

function check(bool $valid, string $test): void {
    if (!$valid) {
        throw new RuntimeException($test);
    }
}

final class FixtureTemp extends OC\TempManager {
    public function __construct() {}
    public function getTemporaryFile($postFix = ''): string|false { return tempnam('/tmp', 'os-office-'); }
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
    public ?array $upload = null;
    public function __construct() {}
    public function getUploadedFile(string $key): ?array { return $key === 'file' ? $this->upload : null; }
}
final class FixtureShare extends OC\Share20\Share {
    public bool $downloadable = true;
    public bool $hidden = false;
    public bool $accepted = true;
    public bool $expired = false;
    public int $kind = IShare::TYPE_USER;
    public int $granted = Constants::PERMISSION_READ;
    public ?string $recipient = 'local-account';
    public function __construct() {}
    public function getNodeId(): int { return 73; }
    public function getSharedWith(): ?string { return $this->recipient; }
    public function getShareType(): int { return $this->kind; }
    public function getPermissions(): int { return $this->granted; }
    public function canDownload(): bool { return $this->downloadable; }
    public function getHideDownload(): bool { return $this->hidden; }
    public function isExpired(): bool { return $this->expired; }
    public function getStatus(): int { return $this->accepted ? IShare::STATUS_ACCEPTED : IShare::STATUS_REJECTED; }
}
final class FixtureShares extends OC\Share20\Manager {
    public ?FixtureShare $grant = null;
    public function __construct() {}
    public function getSharedWith(string $userId, int $shareType, ?Node $node = null, int $limit = 50, int $offset = 0): array {
        return $this->grant?->kind === $shareType && $node?->getId() === 73 ? [$this->grant] : [];
    }
}
final class FixtureGroups extends OC\Group\Manager {
    public bool $member = true;
    public function __construct() {}
    public function isInGroup($userId, $group): bool { return $this->member && $group === 'staff'; }
}
final class FixtureLocks extends OC\Lock\NoopLockingProvider {
    public int $exclusive = 0;
    public bool $busy = false;
    public function __construct() {}
    public function acquireLock(string $path, int $type, ?string $readablePath = null): void {
        check($type === ILockingProvider::LOCK_EXCLUSIVE, 'exclusive save lock');
        if ($this->busy) {
            throw new OCP\Lock\LockedException($path);
        }
        $this->exclusive++;
    }
    public function releaseLock(string $path, int $type): void { $this->exclusive--; }
}
final class FixtureStorage extends OC\Files\Storage\Local {
    public ?FixtureShare $share = null;
    public bool $local = true;
    public string $diskPath;
    public function __construct(array $parameters) { $this->diskPath = $parameters['disk']; }
    public function getLocalFile(string $path): string|false { return $this->diskPath; }
    public function instanceOfStorage(string $class): bool {
        return $this->share ? $class === ISharedStorage::class : $class === IHomeStorage::class;
    }
    public function getShare(): IShare { return $this->share; }
    public function isLocal(): bool { return $this->local; }
}
final class FixtureFile extends OC\Files\Node\File {
    public string $folder = '/local-account/files/Work';
    public string $version = 'one';
    public bool $readable = true;
    public bool $mounted = false;
    public ?Closure $whenOpened = null;
    public ?int $reported = null;
    public int $shared = 0;
    public function __construct(public string $title, public string $mime, public string $bytes, public FixtureStorage $source, public int $number = 73) {}
    public function getId(): int { return $this->number; }
    public function getName(): string { return $this->title; }
    public function getPath(): string { return $this->folder . '/' . $this->title; }
    public function getInternalPath(): string { return $this->title; }
    public function getMimeType(): string { return $this->mime; }
    public function getSize($includeMounts = true): int { return $this->reported ?? strlen($this->bytes); }
    public function getStorage(): FixtureStorage { return $this->source; }
    public function isMounted(): bool { return $this->mounted; }
    public function isShared(): bool { return $this->source->share !== null; }
    public function isReadable(): bool { return $this->readable; }
    public function getEtag(): string { return $this->version; }
    public function getOwner(): FixtureUser { return new FixtureUser(); }
    public function lock($type): void {
        check($type === ILockingProvider::LOCK_SHARED, 'never write-lock an editor file');
        $this->shared++;
    }
    public function unlock($type): void { $this->shared--; }
    public function fopen($mode) {
        check($this->shared === 1 && $mode === 'rb', 'only read while locked');
        $fp = fopen('php://memory', 'w+b');
        fwrite($fp, $this->bytes);
        rewind($fp);
        if ($this->whenOpened) {
            ($this->whenOpened)();
        }
        return $fp;
    }
}
final class FixtureMount extends OC\Files\Mount\MountPoint {
    public function __construct(private string $prefix = '/local-account/') {}
    public function getMountPoint(): string { return $this->prefix; }
}
final class FixtureHome extends OC\Files\Node\Folder {
    public array $created = [];
    public bool $inside = true;
    public bool $creatable = true;
    public bool $collision = false;
    public int $space = PHP_INT_MAX;
    public ?Closure $beforeCreate = null;
    public function __construct(public FixtureFile $original, public FixtureLocks $locks, public FixtureStorage $homeStorage) {}
    public function getFirstNodeById(int $id): ?Node { return $id === 73 ? $this->original : null; }
    public function isSubNode($node): bool { return $this->inside; }
    public function getRelativePath($path): string { return substr($path, strlen('/local-account/files')); }
    public function getFullPath($path): string { return '/local-account/files/' . $path; }
    public function getMountPoint(): IMountPoint { return new FixtureMount(); }
    public function getStorage(): FixtureStorage { return $this->homeStorage; }
    public function isMounted(): bool { return false; }
    public function isShared(): bool { return false; }
    public function getOwner(): FixtureUser { return new FixtureUser(); }
    public function isCreatable(): bool { return $this->creatable; }
    public function getFreeSpace(): int { return $this->space; }
    public function get($path): FixtureFile { return $this->created[$path]; }
    public function nodeExists($path): bool {
        if ($this->beforeCreate) {
            ($this->beforeCreate)();
        }
        return $this->collision || isset($this->created[$path]);
    }
    public function newFile($path, $content = null): FixtureFile {
        check($this->original->shared === 1 && $this->locks->exclusive === 1, 'source and copy must both be locked');
        check(!isset($this->created[$path]) && !str_contains($path, '/') && $path !== $this->original->title, 'new personal basename');
        $file = new FixtureFile($path, $this->original->mime, $content, $this->homeStorage, 80 + count($this->created));
        $file->folder = '/local-account/files';
        return $this->created[$path] = $file;
    }
}
final class FixtureRoot extends OC\Files\Node\Root {
    public bool $otherMount = false;
    public function __construct(public FixtureHome $home) {}
    public function getUserFolder($userId): FixtureHome {
        check($userId === 'local-account', 'own home only');
        return $this->home;
    }
    public function getMount(string $mountPoint): IMountPoint {
        return $this->otherMount ? new FixtureMount('/shared/') : new FixtureMount();
    }
}


function packageParts(string $type, string $text = 'Example'): array {
    [$folder, $file, $ns, $tag, $body] = match ($type) {
        'docx' => ['word', 'document', 'wordprocessingml', 'document', '<body><p><r><t>' . $text . '</t></r></p></body>'],
        'xlsx' => ['xl', 'workbook', 'spreadsheetml', 'workbook', '<sheets><sheet name="' . $text . '" sheetId="1"/></sheets>'],
        'pptx' => ['ppt', 'presentation', 'presentationml', 'presentation', '<!--' . $text . '--><sldIdLst><sldId id="256"/></sldIdLst>'],
    };
    $main = $folder . '/' . $file . '.xml';
    return [
        '[Content_Types].xml' => '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/' . $main . '" ContentType="' . OfficePackage::mime($type) . '.main+xml"/></Types>',
        '_rels/.rels' => '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Id="R1" Target="' . $main . '"/></Relationships>',
        $main => '<' . $tag . ' xmlns="http://schemas.openxmlformats.org/' . $ns . '/2006/main">' . $body . '</' . $tag . '>',
    ];
}

function packageBytes(array $parts, ?string $symlink = null): string {
    $file = tempnam('/tmp', 'os-office-');
    try {
        $zip = new ZipArchive();
        check($zip->open($file, ZipArchive::OVERWRITE) === true, 'create test archive');
        foreach ($parts as $name => $content) {
            check($zip->addFromString($name, $content), 'add test archive part');
        }
        if ($symlink !== null) {
            check($zip->setExternalAttributesName($symlink, ZipArchive::OPSYS_UNIX, 0120777 << 16), 'ZIP symlink flag');
        }
        $zip->close();
        return file_get_contents($file);
    } finally {
        unlink($file);
    }
}

$disk = tempnam('/tmp', 'os-source-');
$GLOBALS['testupload'] = $tmp = tempnam('/tmp', 'os-upload-');
try {
    $request = new FixtureRequest();
    $session = new FixtureSession();
    $shares = new FixtureShares();
    $groups = new FixtureGroups();
    $locks = new FixtureLocks();
    $storage = new FixtureStorage(['disk' => $disk]);
    $temp = new FixtureTemp();
    foreach (['pptx', 'xlsx', 'docx'] as $type) {
        $name = 'Verslag 24.' . $type;
        $mime = OfficePackage::mime($type);
        $bytes = packageBytes(packageParts($type));
        $original = new FixtureFile($name, $mime, $bytes, $storage);
        $home = new FixtureHome($original, $locks, new FixtureStorage(['disk' => $disk]));
        $root = new FixtureRoot($home);
        $controller = new OfficeFileController($request, $session, $root, $temp, $locks, new DocumentAccess($root, $shares, $groups));
        $get = fn() => $controller->content(73, $name);
        $response = $get();
        check($response->getStatus() === 200 && $response->render() === $bytes, "$type original payload");
        $etag = '"' . $response->getETag() . '"';
        check(preg_match('/^"[0-9a-f]{64}"$/D', $etag) === 1, 'opaque ETag');
        $post = fn() => $controller->copy(73, $name, $etag);
        $upload = function(string $content) use ($request, $tmp, $type, $mime): void {
            file_put_contents($tmp, $content);
            $request->upload = [
                'name' => 'Result.' . $type, 'tmp_name' => $tmp, 'type' => $mime,
                'size' => strlen($content), 'error' => UPLOAD_ERR_OK,
            ];
        };
        $new = packageBytes(packageParts($type, 'My own version'));
        $upload($new);
        foreach ([$mime, 'application/octet-stream'] as $index => $clientMime) {
            $request->upload['type'] = $clientMime;
            $copy = $post();
            check($copy->getStatus() === 201, "$type copy response");
            $meta = $copy->getData();
            check(array_keys($meta) === ['name', 'fileId'] && $meta['fileId'] === 80 + $index, 'public response');
            check(preg_match('/^Verslag 24 \(Bee Flow\) [a-f0-9]{24}\.' . $type . '$/D', $meta['name']) === 1, 'unique basename');
            check($home->created[$meta['name']]->bytes === $new && $original->bytes === $bytes, "$type separate versions");
            check($locks->exclusive === 0 && $original->shared === 0, 'released after save');
        }
    }

    $denied = 0;
    $reject = function(int $status, string $reason, ?Closure $call = null) use ($home, $original, $locks, $post, &$denied): void {
        $count = count($home->created);
        $response = ($call ?? $post)();
        check($response->getStatus() === $status, $reason . ' got ' . $response->getStatus());
        check($response->getData() === [], 'no path disclosure');
        check(count($home->created) === $count && $locks->exclusive === 0 && $original->shared === 0, 'clean rejection');
        $denied++;
    };
    $reject(400, 'malformed token', fn() => $controller->copy(73, $name, trim($etag, '"')));
    $reject(409, 'mismatched token', fn() => $controller->copy(73, $name, '"' . str_repeat('0', 64) . '"'));
    $reject(404, 'wrong ID', fn() => $controller->content(74, $name));
    $reject(404, 'wrong filename', fn() => $controller->content(73, 'Different.docx'));
    foreach (['../X.docx', '.hidden.docx', 'folder/file.docx', 'path\file.docx', "bad\0.docx", 'file.docm', 'file.odt'] as $bad) {
        $reject(422, 'filename', fn() => $controller->content(73, $bad));
    }
    foreach ([
        [$session, 'loggedIn', false, 401],
        [$original, 'mime', OfficePackage::mime('pptx'), 422],
        [$original, 'readable', false, 404],
        [$original, 'mounted', true, 404],
        [$original, 'version', 'two', 409],
        [$original, 'folder', '/local-account/files/Moved', 409],
        [$original, 'folder', '/local-account/files/.hidden', 404],
        [$original, 'reported', OfficePackage::LIMIT + 1, 413],
        [$original, 'reported', strlen($bytes) - 1, 409],
        [$original, 'bytes', $new, 409],
        [$storage, 'local', false, 404],
        [$locks, 'busy', true, 423],
        [$home, 'inside', false, 404],
        [$home, 'space', 1, 507],
        [$home, 'creatable', false, 404],
        [$home, 'collision', true, 409],
        [$root, 'otherMount', true, 409],
    ] as [$object, $property, $value, $status]) {
        $saved = $object->$property;
        $object->$property = $value;
        $reject($status, $property);
        $object->$property = $saved;
    }
    check(symlink($disk, $disk . '-link'), 'fixture link');
    $storage->diskPath = $disk . '-link';
    $reject(404, 'source symlink', $get);
    $storage->diskPath = $disk;
    $original->whenOpened = fn() => $original->version = 'modified during read';
    $reject(409, 'stale GET', $get);
    $original->whenOpened = null;
    $original->version = 'one';
    $original->bytes[50] = chr(ord($original->bytes[50]) ^ 1);
    $reject(409, 'same size and same cache ETag but different original bytes');
    $original->bytes = $bytes;
    $home->beforeCreate = fn() => $original->readable = false;
    $reject(404, 'rights lost before create');
    $original->readable = true;
    $home->beforeCreate = null;

    // NC combines accepted mounts. Revalidate the underlying live grant.
    $storage->share = new FixtureShare();
    $storage->share->recipient = null;
    $reject(404, 'grant removed', $get);
    $grant = $shares->grant = new FixtureShare();
    check($get()->getStatus() === 200 && $post()->getStatus() === 201, 'downloadable user share');
    $home->beforeCreate = fn() => $grant->downloadable = false;
    $reject(404, 'share download right revoked just before copy');
    $home->beforeCreate = null;
    $grant->downloadable = true;
    foreach ([
        ['hidden', true], ['downloadable', false], ['accepted', false], ['expired', true],
        ['kind', IShare::TYPE_LINK], ['recipient', 'other-account'], ['kind', IShare::TYPE_ROOM],
        ['granted', Constants::PERMISSION_UPDATE],
    ] as [$key, $value]) {
        $saved = $grant->$key;
        $grant->$key = $value;
        $reject(404, 'share ' . $key, $get);
        $reject(404, 'share ' . $key);
        $grant->$key = $saved;
    }
    $grant->kind = IShare::TYPE_GROUP;
    $grant->recipient = 'staff';
    check($get()->getStatus() === 200 && $post()->getStatus() === 201, 'downloadable group share');
    $groups->member = false;
    $reject(404, 'membership revoked');
    $groups->member = true;
    $storage->share->expired = true;
    $reject(404, 'expired mount', $get);
    $storage->share->expired = false;
    $storage->share->hidden = true;
    $reject(404, 'hidden mount');
    $storage->share = null;

    foreach ([
        ['error', UPLOAD_ERR_NO_FILE, 422], ['error', UPLOAD_ERR_INI_SIZE, 413],
        ['size', OfficePackage::LIMIT + 1, 413], ['size', strlen($new) - 1, 422],
        ['type', OfficePackage::mime('xlsx'), 422], ['name', 'Other.xlsx', 422],
        ['name', '../Other.docx', 422], ['tmp_name', $disk, 422],
    ] as [$key, $value, $status]) {
        $upload($new);
        $request->upload[$key] = $value;
        $reject($status, 'multipart ' . $key);
    }

    $parts = packageParts('docx');
    $main = 'word/document.xml';
    $badTypes = str_replace('wordprocessingml.document', 'ms-word.document.macroEnabled', $parts['[Content_Types].xml']);
    $badRels = str_replace('word/document.xml', 'xl/workbook.xml', $parts['_rels/.rels']);
    $linked = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="image" TargetMode="External" Target="https://invalid.invalid/example.png"/></Relationships>';
    foreach ([
        'invalid bytes' => 'not a package',
        'truncated' => substr($bytes, 0, -3),
        'wrong format' => packageBytes(packageParts('xlsx')),
        'ambiguous' => packageBytes($parts + packageParts('pptx')),
        'macro content type' => packageBytes(['[Content_Types].xml' => $badTypes] + $parts),
        'macro payload' => packageBytes($parts + ['word/vbaProject.bin' => 'forbidden']),
        'external media' => packageBytes($parts + ['word/_rels/document.xml.rels' => $linked]),
        'wrong root' => packageBytes(['_rels/.rels' => $badRels] + $parts),
        'invalid XML' => packageBytes([$main => '<document>'] + $parts),
        'DTD' => packageBytes([$main => '<!DOCTYPE document>' . $parts[$main]] + $parts),
        'symlink' => packageBytes($parts, $main),
        'traversal' => packageBytes($parts + ['../unsafe.xml' => '<unsafe/>']),
        'duplicate' => packageBytes($parts + ['WORD/DOCUMENT.XML' => $parts[$main]]),
        'expansion limit' => packageBytes($parts + ['word/media/test.png' => str_repeat('A', 100000)]),
    ] as $reason => $bad) {
        $upload($bad);
        $reject(422, 'copy ' . $reason);
        $original->bytes = $bad;
        $reject(422, 'source ' . $reason, $get);
        $original->bytes = $bytes;
    }
    echo "Office files OK: DOCX, XLSX, PPTX, private copies, user/group shares, $denied rejections\n";
} finally {
    @unlink($disk . '-link');
    unlink($disk);
    unlink($tmp);
}
}
