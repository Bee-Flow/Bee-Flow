<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Service;

use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCP\App\IAppManager;
use OCP\Config\IUserConfig;
use OCP\INavigationManager;
use OCP\IURLGenerator;
use OCP\IUser;

final class Availability {
    public const ENTRY = 'app_api_bee_flow_main';

    public function __construct(
        private IAppManager $apps,
        private INavigationManager $navigation,
        private IUserConfig $preferences,
        private IURLGenerator $urls,
    ) {
    }

    /** AppAPI's actual per-user menu is the authority, never the display name. */
    public function iconFor(?IUser $user): ?string {
        if (!$user || !is_file(__DIR__ . '/../../js/assistant.js') || !is_file(__DIR__ . '/../../css/integrations.css')
            || !$this->apps->isEnabledForUser(Application::ID, $user)
            || !$this->apps->isEnabledForUser('onespace', $user)
            || !$this->apps->isEnabledForUser('app_api', $user)
            || !$this->preferences->getValueBool($user->getUID(), 'onespace', 'layout', true)
            || version_compare($this->apps->getAppVersion('onespace'), '2.6.0', '<')) {
            return null;
        }
        $root = rtrim($this->urls->getAbsoluteURL('/'), '/');
        $prefixes = [$root, (string)parse_url($root, PHP_URL_PATH)];
        foreach ($this->navigation->getAll() as $item) {
            if (($item['id'] ?? '') !== self::ENTRY || ($item['app'] ?? '') !== 'app_api') {
                continue;
            }
            $href = (string)($item['href'] ?? '');
            foreach ($prefixes as $prefix) {
                foreach (['/apps/app_api/', '/index.php/apps/app_api/'] as $path) {
                    $base = $prefix . $path;
                    $target = $base . 'embedded/bee_flow/main';
                    if ($href === $target || $href === $target . '/') {
                        $icon = $base . 'proxy/bee_flow/img/app';
                        return ($item['icon'] ?? '') === $icon . '-dark.svg' ? $icon . '-dark.svg' : $icon . '.svg';
                    }
                }
            }
        }
        return null;
    }
}
