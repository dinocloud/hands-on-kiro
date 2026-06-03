"""Thin wrapper around AgentCore Memory (short-term events).

We use the data-plane client to:
- ``load_short_term`` — fetch recent conversational events for an
  (actorId, sessionId) pair and convert them into Bedrock-Converse-style
  messages that we hand to Strands' ``Agent`` at construction time.
- ``record_turn``     — persist the new user/assistant exchange after each
  invocation so the next request has the full history.

If ``AGENT_MEMORY_ID`` is not set, the helpers no-op and the agent runs
stateless — useful for local dev.

NOTE: the AgentCore Memory event payload schema (``conversational`` wrapper,
role casing, ``content.text``) follows the public SDK as of 2025-2026.
Verify with ``boto3.client('bedrock-agentcore').create_event`` before the
first deploy if the runtime errors at memory time.
"""
from __future__ import annotations

import logging
import os
from datetime import datetime, timezone
from typing import Any

import boto3

_log = logging.getLogger(__name__)

MEMORY_ID = os.environ.get("AGENT_MEMORY_ID")
REGION = os.environ.get("AWS_REGION", "us-east-1")

_client = boto3.client("bedrock-agentcore", region_name=REGION) if MEMORY_ID else None


def memory_enabled() -> bool:
    return _client is not None and bool(MEMORY_ID)


def load_short_term(actor_id: str, session_id: str, max_events: int = 20) -> list[dict[str, Any]]:
    """Return prior turns as Strands-compatible message dicts."""
    if not memory_enabled():
        return []
    try:
        resp = _client.list_events(  # type: ignore[union-attr]
            memoryId=MEMORY_ID,
            actorId=actor_id,
            sessionId=session_id,
            maxResults=max_events,
            includePayloads=True,
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning("memory.list_events failed: %s", exc)
        return []

    messages: list[dict[str, Any]] = []
    for evt in resp.get("events", []):
        for item in evt.get("payload", []):
            conv = item.get("conversational")
            if not conv:
                continue
            role = (conv.get("role") or "").lower()
            text = (conv.get("content") or {}).get("text", "")
            if role in {"user", "assistant"} and text:
                messages.append({"role": role, "content": [{"text": text}]})
    return messages


def record_turn(actor_id: str, session_id: str, user_msg: str, assistant_msg: str) -> None:
    """Persist a single (user, assistant) turn. Failures are swallowed."""
    if not memory_enabled():
        return
    try:
        _client.create_event(  # type: ignore[union-attr]
            memoryId=MEMORY_ID,
            actorId=actor_id,
            sessionId=session_id,
            eventTimestamp=datetime.now(timezone.utc),
            payload=[
                {"conversational": {"role": "USER", "content": {"text": user_msg}}},
                {"conversational": {"role": "ASSISTANT", "content": {"text": assistant_msg}}},
            ],
        )
    except Exception as exc:  # noqa: BLE001
        _log.warning("memory.create_event failed: %s", exc)
