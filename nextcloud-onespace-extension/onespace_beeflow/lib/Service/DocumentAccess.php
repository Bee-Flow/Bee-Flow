<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use OCP\Constants;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IHomeStorage;
use OCP\Files\IRootFolder;
use OCP\Files\Storage\ISharedStorage;
use OCP\IGroupManager;
use OCP\Share\IManager;
use OCP\Share\IShare;

/** Re-resolve the file and applicable download rights at each handoff. */
final class DocumentAccess {
    private const DIRECT = [IShare::TYPE_USER, IShare::TYPE_GROUP];
    private const MOUNTS = [...self::DIRECT, IShare::TYPE_CIRCLE, IShare::TYPE_ROOM, IShare::TYPE_DECK];

    public function __construct(private IRootFolder $root, private IManager $shares, private IGroupManager $groups) {
    }

    /**
     * Only the editor discovery request omits the name and asks for write
     * access. Excerpts and copies always require a matching name and are
     * read-only operations on the source, including for the file owner.
     * @return array{file: File, editable: bool}|null
     */
    public function resolve(string $uid, int $id, ?string $name = null, bool $wholeFile = false): ?array {
        if ($uid === '' || $id <= 0 || ($name !== null && ($name === '' || strlen($name) > 255 || preg_match('~[/\\\\\x00-\x1f]~', $name)))) {
            return null;
        }
        $home = $this->root->getUserFolder($uid);
        $file = $home->getFirstNodeById($id);
        if (!$file instanceof File || $file->getId() !== $id || ($name !== null && $file->getName() !== $name)
            || !$home->isSubNode($file) || !$file->isReadable() || ($wholeFile && $file->isMounted())) {
            return null;
        }
        $relative = $home->getRelativePath($file->getPath());
        if (!$relative || preg_match('~(?:^|/)\.~', $relative)) {
            return null;
        }
        $storage = $file->getStorage();
        $editable = $name === null && $file->isUpdateable();
        if ($storage->instanceOfStorage(ISharedStorage::class)) {
            /** @var ISharedStorage $storage */
            $permissions = $this->permissions($storage->getShare(), $uid, $home, $file, $wholeFile, $editable);
            if (($permissions & Constants::PERMISSION_READ) === 0) {
                return null;
            }
            $editable = $editable && ($permissions & Constants::PERMISSION_UPDATE) !== 0;
        } elseif ($file->isShared() || ($wholeFile && (!$storage->instanceOfStorage(IHomeStorage::class)
            || $file->getOwner()?->getUID() !== $uid))) {
            return null;
        }
        return ['file' => $file, 'editable' => $editable];
    }

    private static function downloadable(IShare $share): bool {
        return $share->getStatus() === IShare::STATUS_ACCEPTED && !$share->isExpired()
            && $share->canDownload() && !$share->getHideDownload();
    }

    private function permissions(IShare $mounted, string $uid, Folder $home, File $file, bool $wholeFile, bool $edit): int {
        // NC35 combines shares in a mount. Only the underlying grants carry
        // the recipient, expiration and individual download restrictions.
        $types = $wholeFile ? self::DIRECT : self::MOUNTS;
        if (!in_array($mounted->getShareType(), $types, true) || !self::downloadable($mounted)) {
            return 0;
        }
        $base = $home->getFirstNodeById($mounted->getNodeId());
        if (!$base || $base->getId() !== $mounted->getNodeId() || !$home->isSubNode($base) || !$base->isReadable()
            || ($base->getId() !== $file->getId() && !($base instanceof Folder && $base->isSubNode($file)))) {
            return 0;
        }
        $permissions = 0;
        foreach ($types as $type) {
            // The share provider checks membership of circles, rooms and
            // Deck boards. Ask for all grants on this single node.
            foreach ($this->shares->getSharedWith($uid, $type, $base, -1) as $share) {
                if ($share->getShareType() !== $type || $share->getNodeId() !== $base->getId() || !self::downloadable($share)) {
                    continue;
                }
                $recipient = $share->getSharedWith();
                if (!is_string($recipient) || $recipient === '' || ($type === IShare::TYPE_USER && $recipient !== $uid)
                    || ($type === IShare::TYPE_GROUP && !$this->groups->isInGroup($uid, $recipient))) {
                    continue;
                }
                $permissions |= $share->getPermissions() & $mounted->getPermissions();
                if (($permissions & Constants::PERMISSION_READ) && (!$edit || ($permissions & Constants::PERMISSION_UPDATE))) {
                    return $permissions;
                }
            }
        }
        return $permissions;
    }
}
