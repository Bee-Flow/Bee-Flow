"""Guard service.

Importing the package sets onnxruntime's switches first (see ``app/cpu.py``):
every entry point, the server, the eval harness and the scripts alike, imports
``app`` before the model stack.
"""

from app.cpu import apply_runtime_env

apply_runtime_env()
