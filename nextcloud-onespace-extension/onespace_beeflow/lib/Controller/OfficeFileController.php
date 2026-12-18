<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Controller;

use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCA\OneSpaceBeeFlow\Service\DocumentAccess;
use OCA\OneSpaceBeeFlow\Service\OfficePackage;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\DataDownloadResponse;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\Response;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IHomeStorage;
use OCP\Files\IRootFolder;
use OCP\Files\NotEnoughSpaceException;
use OCP\IRequest;
use OCP\ITempManager;
use OCP\IUserSession;
use OCP\Lock\ILockingProvider;
use OCP\Lock\LockedException;

/** Work on a snapshot of the saved version, never on a live editor's file. */
final class OfficeFileController extends Controller {
    private const HEADERS = ['Cache-Control' => 'private, no-store', 'X-Content-Type-Options' => 'nosniff'];

    public function __construct(
        IRequest $request,
        private IUserSession $session,
        private IRootFolder $root,
        private ITempManager $temporary,
        private ILockingProvider $locks,
        private DocumentAccess $access,
    ) {
        parent::__construct(Application::ID, $request);
    }

    #[NoAdminRequired]
    #[FrontpageRoute(verb: 'GET', url: '/documents/{fileId}/content')]
    public function content(int $fileId, string $name): Response {
        return $this->transfer($fileId, $name, null);
    }

    #[NoAdminRequired]
    #[FrontpageRoute(verb: 'POST', url: '/documents/{fileId}/copy')]
    public function copy(int $fileId, string $name, string $etag): Response {
        if (!preg_match('/^"[0-9a-f]{64}"$/D', $etag)) {
            return new DataResponse([], 400, self::HEADERS);
        }
        return $this->transfer($fileId, $name, $etag);
    }

    private function transfer(int $id, string $name, ?string $etag): Response {
        $uid = $this->session->getUser()?->getUID();
        if ($uid === null) {
            return new DataResponse([], 401, self::HEADERS);
        }
        try {
            $type = self::extension($name);
            $mime = OfficePackage::mime($type);
            $file = $this->source($uid, $id, $name);
            $file->lock(ILockingProvider::LOCK_SHARED);
            try {
                $version = $this->version($uid, $file);
                $bytes = self::read($file);
                $digest = hash('sha256', $bytes);
                $tag = hash('sha256', $version . $digest);
                if ($etag !== null && !hash_equals('"' . $tag . '"', $etag)) {
                    return new DataResponse([], 409, self::HEADERS);
                }
                OfficePackage::validate($bytes, $type, $this->temporary);
                if ($etag === null) {
                    $this->unchanged($uid, $id, $name, $version);
                    return (new DataDownloadResponse($bytes, $name, $mime, 200, self::HEADERS))->setETag($tag);
                }
                unset($bytes);
                $upload = $this->upload($type, $mime);
                OfficePackage::validate($upload, $type, $this->temporary);
                // Serialise saves of this user's copy. Never acquire an
                // exclusive editor lock or write to the source file itself.
                $lock = hash('sha256', Application::ID . '/office-copy/' . $uid . '/' . $id);
                $this->locks->acquireLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
                try {
                    $copy = $this->personalCopy($uid, $id, $name, $version, $type, $upload);
                    return new DataResponse(['name' => $copy->getName(), 'fileId' => $copy->getId()], 201, self::HEADERS);
                } finally {
                    $this->locks->releaseLock($lock, ILockingProvider::LOCK_EXCLUSIVE);
                }
            } finally {
                $file->unlock(ILockingProvider::LOCK_SHARED);
            }
        } catch (LockedException) {
            $status = 423;
        } catch (NotEnoughSpaceException) {
            $status = 507;
        } catch (\LengthException) {
            $status = 413;
        } catch (\UnexpectedValueException) {
            $status = 422;
        } catch (\OutOfBoundsException) {
            $status = 409;
        } catch (\Throwable) {
            // Neither the existence of other files nor storage paths, share
            // IDs or parser messages are part of this interface.
            $status = 404;
        }
        return new DataResponse([], $status, self::HEADERS);
    }

    private static function extension(string $name): string {
        if ($name === '' || $name[0] === '.' || strlen($name) > 255 || trim($name) !== $name
            || preg_match('~[/\\\\\p{Cc}\p{Cf}]~u', $name) !== 0) {
            throw new \UnexpectedValueException();
        }
        return strtolower(pathinfo($name, PATHINFO_EXTENSION));
    }

    private function source(string $uid, int $id, string $name): File {
        if ($uid !== $this->session->getUser()?->getUID()) {
            throw new \RuntimeException();
        }
        $file = $this->access->resolve($uid, $id, $name, wholeFile: true)['file'] ?? null;
        if (!$file) {
            throw new \RuntimeException();
        }
        $storage = $file->getStorage();
        // Do not materialise remote files to discover their local path.
        // Only use the path as a veto, all content is read via File::fopen.
        $local = $storage->isLocal() ? $storage->getLocalFile($file->getInternalPath()) : false;
        if (!$local || is_link($local) || realpath($local) !== $local || !is_file($local)) {
            throw new \RuntimeException();
        }
        if ($file->getMimeType() !== OfficePackage::mime(self::extension($name))) {
            throw new \UnexpectedValueException();
        }
        return $file;
    }

    private function version(string $uid, File $file): string {
        $tag = $file->getEtag();
        if (!is_string($tag) || $tag === '') {
            throw new \RuntimeException();
        }
        return hash('sha256', json_encode([$uid, $file->getId(), $file->getPath(), $file->getSize(), $tag], JSON_THROW_ON_ERROR));
    }

    private function unchanged(string $uid, int $id, string $name, string $version): void {
        if ($version !== $this->version($uid, $this->source($uid, $id, $name))) {
            throw new \OutOfBoundsException();
        }
    }

    private static function read(File $file): string {
        $size = (int)$file->getSize();
        if ($size > OfficePackage::LIMIT) {
            throw new \LengthException();
        }
        if ($size < 1) {
            throw new \UnexpectedValueException();
        }
        $stream = $file->fopen('rb');
        if (!is_resource($stream)) {
            throw new \RuntimeException();
        }
        try {
            $bytes = stream_get_contents($stream, $size + 1);
            if (!is_string($bytes) || strlen($bytes) !== $size) {
                throw new \OutOfBoundsException();
            }
            return $bytes;
        } finally {
            fclose($stream);
        }
    }

    private function upload(string $type, string $mime): string {
        $part = $this->request->getUploadedFile('file');
        if (in_array($part['error'] ?? null, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
            || ($part['size'] ?? 0) > OfficePackage::LIMIT) {
            throw new \LengthException();
        }
        if (($part['error'] ?? null) !== UPLOAD_ERR_OK || !is_int($part['size'] ?? null) || $part['size'] < 1
            || !is_string($part['name'] ?? null) || self::extension($part['name']) !== $type
            || !in_array($part['type'] ?? '', ['', $mime, 'application/octet-stream'], true)
            || !is_string($part['tmp_name'] ?? null) || !is_uploaded_file($part['tmp_name']) || is_link($part['tmp_name'])) {
            throw new \UnexpectedValueException();
        }
        $data = file_get_contents($part['tmp_name'], false, null, 0, $part['size'] + 1);
        if (!is_string($data) || strlen($data) !== $part['size']) {
            throw new \UnexpectedValueException();
        }
        return $data;
    }

    private function personalCopy(string $uid, int $id, string $name, string $version, string $type, string $bytes): File {
        $home = $this->root->getUserFolder($uid);
        if (!$home instanceof Folder || !$home->isCreatable() || $home->isMounted() || $home->isShared()
            || $home->getOwner()?->getUID() !== $uid || !$home->getStorage()->instanceOfStorage(IHomeStorage::class)) {
            throw new \RuntimeException();
        }
        $free = $home->getFreeSpace();
        if ($free >= 0 && $free < strlen($bytes)) {
            throw new NotEnoughSpaceException();
        }
        // A public, predictable filename plus nodeExists() would leave a
        // race before newFile(). No caller supplies or learns the new name
        // until after creation. All writes and hooks go through Nextcloud.
        $suffix = ' (Bee Flow) ' . bin2hex(random_bytes(12)) . '.' . $type;
        $stem = pathinfo($name, PATHINFO_FILENAME);
        $candidate = rtrim(mb_strcut($stem, 0, 255 - strlen($suffix), 'UTF-8')) . $suffix;
        $path = $home->getFullPath($candidate);
        if ($this->root->getMount($path)->getMountPoint() !== $home->getMountPoint()->getMountPoint()
            || $home->nodeExists($candidate)) {
            throw new \OutOfBoundsException();
        }
        $this->unchanged($uid, $id, $name, $version);
        $created = $home->newFile($candidate, $bytes);
        $copy = $home->get($candidate);
        if (!$copy instanceof File || $copy->getId() < 1 || $copy->getId() === $id
            || $copy->getId() !== $created->getId() || $copy->getPath() !== $path
            || $copy->getName() !== $candidate || $copy->getSize() !== strlen($bytes)
            || !$copy->getStorage()->instanceOfStorage(IHomeStorage::class)
            || $copy->isShared() || $copy->isMounted() || $copy->getOwner()?->getUID() !== $uid) {
            throw new \OutOfBoundsException();
        }
        return $copy;
    }
}
