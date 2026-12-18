<?php
declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

use OCA\AppAPI\Db\ExApp;
use OCA\AppAPI\Db\ExAppMapper;
use OCA\AppAPI\Service\UI\TopMenuService;
use OCP\Files\IRootFolder;
use OCP\Server;

// Only touch the SQLite instance created inside extension-install.sh.
if (PHP_SAPI !== 'cli' || __DIR__ !== '/fixture' || !is_file('config/zzz-extension-test.config.php')) {
    exit(1);
}
require 'lib/base.php';
restore_exception_handler(); // Propagate setup failures to the test process.
$menus = Server::get(TopMenuService::class);
$apps = Server::get(ExAppMapper::class);
$mode = $argv[1];
if ($mode === 'prepare') {
    // Each user owns a file. Access denials cannot be caused by a missing share.
    $bytes = file_get_contents('core/skeleton/Documents/Welcome to Nextcloud Hub.docx');
    foreach (['alice', 'bob'] as $user) {
        $home = Server::get(IRootFolder::class)->getUserFolder($user);
        $file = $home->newFile('sample.docx', $bytes);
        file_put_contents("/tmp/$user.id", (string)$file->getId());
    }
    // Only local records. No deploy daemon, network address, proxy or ExApp process.
    foreach (['bee_flow', 'bee'] as $id) {
        $apps->insert(new ExApp([
            'appid' => $id, 'name' => 'Fixture', 'version' => '1.0.0',
            'daemon_config_name' => $id, 'port' => 1, 'secret' => bin2hex(random_bytes(24)),
            'status' => [], 'enabled' => 0, 'created_time' => time(),
        ]));
    }
    $mode = 'main';
}

// Both combinations generate app_api_bee_flow_main. Only one URL is legitimate.
foreach (['bee_flow' => 'main', 'bee' => 'flow_main'] as $id => $entry) {
    $app = $apps->findByAppId($id);
    $active = $mode === 'collision' ? 'bee' : 'bee_flow';
    $app->setEnabled((int)($mode !== 'disabled' && $id === $active));
    $apps->updateExApp($app, ['enabled']);
    if (!$menus->registerExAppMenuEntry($id, $entry, 'Bee Flow', 'img/app.svg', (int)($mode === 'admin'))) {
        throw new RuntimeException('Cannot register AppAPI menu fixture');
    }
}
if ($mode === 'missing' && !$menus->unregisterExAppMenuEntry('bee_flow', 'main')) {
    throw new RuntimeException('Cannot remove AppAPI menu fixture');
}
