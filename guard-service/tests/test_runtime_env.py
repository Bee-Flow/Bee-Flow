"""onnxruntime's switches are set when the ``app`` package is imported, before
the model stack can load the library (app/__init__.py, app/cpu.py).

    python -m unittest tests.test_runtime_env
"""

from __future__ import annotations

import importlib
import os
import unittest
from unittest import mock

import app
from app.cpu import ORT_TELEMETRY_ENV, apply_runtime_env


class RuntimeEnv(unittest.TestCase):
    def test_switch_is_on_when_the_environment_does_not_set_it(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=True):
            apply_runtime_env()
            self.assertEqual(os.environ[ORT_TELEMETRY_ENV], "1")

    def test_a_value_from_the_environment_does_not_turn_it_back_on(self) -> None:
        for given in ("0", "false", ""):
            with mock.patch.dict(os.environ, {ORT_TELEMETRY_ENV: given}, clear=True):
                apply_runtime_env()
                self.assertEqual(os.environ[ORT_TELEMETRY_ENV], "1")

    def test_importing_the_package_sets_it(self) -> None:
        # Every entry point imports ``app`` before gliner or onnxruntime.
        with mock.patch.dict(os.environ, {}, clear=True):
            importlib.reload(app)
            self.assertEqual(os.environ[ORT_TELEMETRY_ENV], "1")


if __name__ == "__main__":
    unittest.main()
