"""OCCA no-op memory provider plugin.

OCCA renders the full context (system prompt + recent history + relevant
memory) on every wake. Hermes does not need to persist anything to its
built-in SQLite store — doing so would either duplicate OCCA's state
or, worse, leak stale recall back into a fresh OCCA turn.

This provider satisfies the MemoryProvider ABC with strict no-ops:
  - is_available()         → True
  - initialize()           → discard kwargs, return
  - get_tool_schemas()     → []  (model gets no memory tools)
  - all other methods inherit the base class's empty defaults

Activated via Hermes config.yaml:

    memory:
      provider: occa-memory
"""

from __future__ import annotations

import logging
from typing import Any, Dict, List

from agent.memory_provider import MemoryProvider

logger = logging.getLogger(__name__)


class OccaNoOpMemoryProvider(MemoryProvider):
    """Drops every memory event on the floor. By design."""

    @property
    def name(self) -> str:
        return "occa-memory"

    def is_available(self) -> bool:
        return True

    def initialize(self, session_id: str, **kwargs: Any) -> None:
        logger.info(
            "occa-memory initialized for session %s (no-op)", session_id
        )

    def get_tool_schemas(self) -> List[Dict[str, Any]]:
        return []

    # All other lifecycle methods (system_prompt_block, prefetch,
    # queue_prefetch, sync_turn, handle_tool_call, shutdown) inherit
    # the empty defaults from MemoryProvider — calling them is a no-op.


def register(ctx: Any) -> None:
    ctx.register_memory_provider(OccaNoOpMemoryProvider())
