<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Middleware;

use OCA\OneSpaceBeeFlow\Service\Availability;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Middleware;
use OCP\IUserSession;

/** Recheck access for each document request, including requests from old tabs. */
final class PanelAccess extends Middleware {
    public function __construct(
        private Availability $availability,
        private IUserSession $session,
    ) {
    }

    public function beforeController(Controller $controller, string $methodName): void {
        if ($this->availability->panelFor($this->session->getUser()) === null) {
            throw new PanelUnavailable();
        }
    }

    public function afterException(Controller $controller, string $methodName, \Exception $exception): DataResponse {
        if ($exception instanceof PanelUnavailable) {
            return new DataResponse([], 404, ['Cache-Control' => 'private, no-store']);
        }
        throw $exception;
    }
}
