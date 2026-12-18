<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\AppInfo;

use OCA\OneSpace\Event\RegisterPanelEvent;
use OCA\OneSpaceBeeFlow\Listener\RegisterPanelListener;
use OCA\OneSpaceBeeFlow\Middleware\PanelAccess;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

final class Application extends App implements IBootstrap {
    public const ID = 'onespace_beeflow';

    public function __construct(array $urlParams = []) {
        parent::__construct(self::ID, $urlParams);
    }

    public function register(IRegistrationContext $context): void {
        // Class names only. A missing or disabled host never triggers the listener.
        $context->registerEventListener(RegisterPanelEvent::class, RegisterPanelListener::class);
        $context->registerMiddleware(PanelAccess::class);
    }

    public function boot(IBootContext $context): void {
    }
}
