<?php

declare(strict_types=1);

namespace OCA\BeeflowLink\AppInfo;

use OCP\AppFramework\App;

use OCA\BeeflowLink\Listener\FilesListener;
use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IRegistrationContext;

final class Application extends App implements IBootstrap {
    public function register(IRegistrationContext $context): void {
        $context->registerEventListener(LoadAdditionalScriptsEvent::class, FilesListener::class);
    }

    public function boot(IBootContext $context): void {
    }

    public const APP_ID = 'beeflow_link';

    public function __construct(array $urlParams = []) {
        parent::__construct(self::APP_ID, $urlParams);
    }
}
