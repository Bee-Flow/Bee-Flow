<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCA\OneSpaceBeeFlow\Controller\DocumentController;
use OCA\OneSpaceBeeFlow\Controller\OfficeFileController;
use OCP\Constants;
use OCP\Files\IRootFolder;
use OCP\IUserManager;
use OCP\IUserSession;
use OCP\Server;
use OCP\Share\IManager;
use OCP\Share\IShare;

if (PHP_SAPI !== 'cli' || getenv('DOCUMENT_ISOLATED_TEST') !== '1' || __FILE__ !== '/grants.php') {
    exit(1);
}
require '/var/www/html/lib/base.php';

function check(bool $valid, string $test): void {
    if (!$valid) {
        throw new RuntimeException($test);
    }
}

$phase = $argv[1];
$uid = $phase === 'seed' ? 'owner' : 'reader';
Server::get(IUserSession::class)->setUser(Server::get(IUserManager::class)->get($uid));
OC_Util::setupFS($uid);
$container = (new Application())->getContainer();
$home = Server::get(IRootFolder::class)->getUserFolder($uid);
$record = '/tmp/onespace-grants.json';

if ($phase === 'seed') {
    $files = [];
    $manager = Server::get(IManager::class);
    // NC's own example document, copied to synthetic test accounts.
    $bytes = file_get_contents('/var/www/html/core/skeleton/Documents/Welcome to Nextcloud Hub.docx');
    foreach (['Direct', 'Restricted', 'Nested', 'Combined'] as $name) {
        $group = $name === 'Nested';
        $folder = $group ? $home->newFolder('Project') : $home;
        $file = $folder->newFile($name . '.docx', $bytes);
        $files[$name] = $file->getId();
        $share = $manager->newShare()->setSharedBy($uid)
            ->setShareType($group ? IShare::TYPE_GROUP : IShare::TYPE_USER)
            ->setSharedWith($group ? 'project' : 'reader')
            ->setNode($group ? $folder : $file)
            ->setPermissions(Constants::PERMISSION_READ | ($group ? Constants::PERMISSION_UPDATE : 0));
        if ($name === 'Restricted') {
            $share->setAttributes($share->newAttributes()->setAttribute('permissions', 'download', false));
        }
        $manager->createShare($share);
        if ($name === 'Combined') {
            $manager->createShare($manager->newShare()->setSharedBy($uid)
                ->setShareType(IShare::TYPE_GROUP)->setSharedWith('project')->setNode($file)
                ->setPermissions(Constants::PERMISSION_READ | Constants::PERMISSION_UPDATE));
        }
    }
    file_put_contents($record, json_encode($files, JSON_THROW_ON_ERROR));
    exit("OK NC35 direct, download-restricted and group shares created\n");
}

$document = $container->get(DocumentController::class);
$office = $container->get(OfficeFileController::class);
$files = json_decode(file_get_contents($record), true, 16, JSON_THROW_ON_ERROR);
foreach ($files as $name => $id) {
    $filename = $name . '.docx';
    $editable = $phase === 'read' && in_array($name, ['Nested', 'Combined'], true);
    $allowed = $editable || in_array($name, ['Direct', 'Combined'], true);
    $status = $allowed ? 200 : 404;
    $capability = $document->editor($id);
    check($capability->getStatus() === $status, "$phase $filename editor status");
    check($capability->getData() === ($allowed ? ['name' => $filename, 'editable' => $editable] : []),
        "$phase $filename edit permission");
    $excerpt = $document->excerpt($id, $filename);
    check($excerpt->getStatus() === $status, "$phase $filename excerpt HTTP " . $excerpt->getStatus());
    $download = $office->content($id, $filename);
    check($download->getStatus() === $status, "$phase $filename whole file HTTP " . $download->getStatus());
}
echo "OK NC35 $phase editor, excerpt and whole file permissions\n";
