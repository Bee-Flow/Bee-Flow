<?php

declare(strict_types=1);
// SPDX-License-Identifier: AGPL-3.0-or-later

namespace OCA\OneSpaceBeeFlow\Controller;

use OCA\OneSpaceBeeFlow\AppInfo\Application;
use OCA\OneSpaceBeeFlow\Service\DocumentAccess;
use OCA\OneSpaceBeeFlow\Service\DocumentExcerpt;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\DataResponse;
use OCP\IRequest;
use OCP\ITempManager;
use OCP\IUserSession;

final class DocumentController extends Controller {
    public function __construct(
        IRequest $request,
        private IUserSession $session,
        private DocumentAccess $access,
        private ITempManager $temporary,
    ) {
        parent::__construct(Application::ID, $request);
    }

    /** Recheck a capability of the signed-in user for the active editor.
     * Neither the file path nor its contents are needed by the integration.
     */
    #[NoAdminRequired]
    #[FrontpageRoute(verb: 'GET', url: '/editor/{id}')]
    public function editor(int $id): DataResponse {
        $headers = ['Cache-Control' => 'private, no-store'];
        $uid = $this->session->getUser()?->getUID();
        if ($uid === null || $id <= 0) {
            return new DataResponse([], 404, $headers);
        }
        try {
            $access = $this->access->resolve($uid, $id);
            if ($access && $uid === $this->session->getUser()?->getUID()) {
                return new DataResponse([
                    'name' => $access['file']->getName(),
                    'editable' => $access['editable'],
                ], 200, $headers);
            }
        } catch (\Throwable) {
            // A failed storage or share lookup cannot grant editor access.
        }
        return new DataResponse([], 404, $headers);
    }

    /** Explicit, authenticated request for the saved version of one named file. */
    #[NoAdminRequired]
    #[FrontpageRoute(verb: 'POST', url: '/document/{id}')]
    public function excerpt(int $id, string $name): DataResponse {
        $headers = ['Cache-Control' => 'private, no-store'];
        $uid = $this->session->getUser()?->getUID();
        if ($uid === null) {
            return new DataResponse([], 401, $headers);
        }
        try {
            $file = $this->access->resolve($uid, $id, $name)['file'] ?? null;
            $etag = $file?->getEtag();
            if (!$file || !is_string($etag) || !preg_match('/^[A-Za-z0-9_.-]{1,128}$/D', $etag)) {
                return new DataResponse([], 404, $headers);
            }
            $path = $file->getPath();
            $data = DocumentExcerpt::read($file, $this->temporary);
            // A save, move or revocation while parsing invalidates this result.
            $current = $this->access->resolve($uid, $id, $name)['file'] ?? null;
            if ($uid !== $this->session->getUser()?->getUID() || !$current
                || $etag !== $current->getEtag() || $path !== $current->getPath()) {
                return new DataResponse([], 404, $headers);
            }
            return new DataResponse($data + ['etag' => $etag], 200, $headers);
        } catch (\UnexpectedValueException) {
            return new DataResponse([], 422, $headers);
        } catch (\Throwable) {
            // Neither storage errors, internal paths nor parser messages are public.
            return new DataResponse([], 404, $headers);
        }
    }
}
