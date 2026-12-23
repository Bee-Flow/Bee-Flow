<?php
declare(strict_types=1);

use OCA\BeeflowLink\Service\Workspace;
use OCA\BeeflowLink\Settings\Admin;
use OCP\IUserManager;
use OCP\Server;

if (PHP_SAPI !== 'cli' || __DIR__ !== '/fixture' || !is_file('/launcher.tar.gz')) {
    exit(1);
}
require 'lib/base.php';
restore_exception_handler();
$workspace = Server::get(Workspace::class);
$users = Server::get(IUserManager::class);
if (!$workspace->isPaired() || Server::get(Admin::class)->getForm()->getParams()['files']) {
    throw new RuntimeException('Unexpected pairing or Files defaults');
}
foreach (['alice' => true, 'bob' => false] as $uid => $expected) {
    $user = $users->get($uid);
    if ($workspace->allowed($user) !== $expected ||
        ($workspace->issue($user, bin2hex(random_bytes(32))) !== null) !== $expected) {
        throw new RuntimeException('Unexpected membership result');
    }
}
