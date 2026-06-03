"""Pydantic models for the AgentCore agent payloads.

These describe the contract between the proxy Lambda and the
BedrockAgentCoreApp entrypoint. Durable conversation/message storage is
delegated to AgentCore Memory — see ``app/memory.py``.

Mapping to the reference DDB-backed models:

- ``ConversationCreate`` / ``ConversationResponse``  →  ``sessionId`` + ``actorId``
  (AgentCore Memory groups events by (memoryId, actorId, sessionId); there is
  no separate ``Conversation`` row to create).
- ``MessageCreate``        →  ``ChatRequest``
- ``MessageResponse``      →  ``ChatResponse``
- ``TokenUsage``           →  ``TokenUsage`` (kept; populated best-effort from
  Strands' result metrics).
"""
from datetime import datetime
from typing import Any, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ChatRequest(BaseModel):
    """Payload the proxy Lambda forwards to the agent."""

    prompt: str = Field(..., min_length=1, max_length=10_000)
    session_id: str = Field(..., alias="sessionId", description="Conversation identifier")
    actor_id: str = Field(..., alias="actorId", description="Stable user identifier (Cognito sub)")

    model_config = ConfigDict(populate_by_name=True)


class TokenUsage(BaseModel):
    input_tokens: int = Field(0, alias="inputTokens")
    output_tokens: int = Field(0, alias="outputTokens")
    total_tokens: int = Field(0, alias="totalTokens")

    model_config = ConfigDict(populate_by_name=True)


class ToolCallTrace(BaseModel):
    name: str
    input: dict[str, Any] = Field(default_factory=dict)


class ChatResponse(BaseModel):
    """What the agent returns. Lambda forwards this as the API Gateway body."""

    response: str
    session_id: str = Field(..., alias="sessionId")
    actor_id: str = Field(..., alias="actorId")
    model_id: str = Field(..., alias="modelId")
    tokens: Optional[TokenUsage] = None
    tool_calls: List[ToolCallTrace] = Field(default_factory=list, alias="toolCalls")
    latency_ms: int = Field(..., alias="latencyMs")
    created_at: datetime = Field(..., alias="createdAt")

    # protected_namespaces=() lets us keep ``model_id`` as a field name.
    model_config = ConfigDict(populate_by_name=True, protected_namespaces=())
