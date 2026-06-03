"""Strands agent hosted on Bedrock AgentCore Runtime.

This module is the container entrypoint. AgentCore Runtime invokes the
HTTP server exposed by ``BedrockAgentCoreApp`` on port 8080.

DinoCloud Internal - Confidential
"""
import logging
import os
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from bedrock_agentcore.runtime import BedrockAgentCoreApp
from pydantic import ValidationError
from strands import Agent
from strands.models import BedrockModel

from memory import load_short_term, record_turn
from models import ChatRequest, ChatResponse, TokenUsage, ToolCallTrace
from tools import get_all_tools

logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
_log = logging.getLogger(__name__)

MODEL_ID = os.environ.get(
    "BEDROCK_MODEL_ID",
    "us.anthropic.claude-haiku-4-5-20251001-v1:0",
)
REGION = os.environ.get("AWS_REGION", "us-east-1")

SYSTEM_PROMPT = (
    "You are a concise, helpful assistant. "
    "When the user's request fits one of the available tools, call it; "
    "otherwise answer directly. Keep replies short."
)

app = BedrockAgentCoreApp()

# Model + tools are immutable across requests; the Agent is rebuilt per
# invocation so concurrent requests don't share mutable conversation state.
_model = BedrockModel(model_id=MODEL_ID, region_name=REGION)
_tools = get_all_tools()


def _extract_metrics(result: Any) -> tuple[TokenUsage | None, list[ToolCallTrace]]:
    """Best-effort extraction of usage + tool calls from a Strands result.

    Strands' result schema varies by version; we degrade gracefully.
    """
    tokens: TokenUsage | None = None
    tool_calls: list[ToolCallTrace] = []
    try:
        metrics = getattr(result, "metrics", None)
        if metrics is not None:
            usage = getattr(metrics, "accumulated_usage", None) or {}
            if usage:
                tokens = TokenUsage(
                    input_tokens=int(usage.get("inputTokens", 0) or 0),
                    output_tokens=int(usage.get("outputTokens", 0) or 0),
                    total_tokens=int(usage.get("totalTokens", 0) or 0),
                )
            tool_metrics = getattr(metrics, "tool_metrics", {}) or {}
            for name in tool_metrics:
                tool_calls.append(ToolCallTrace(name=str(name)))
    except Exception as exc:  # noqa: BLE001
        _log.debug("metric extraction failed: %s", exc)
    return tokens, tool_calls


@app.entrypoint
def invoke(payload: dict) -> dict:
    try:
        request = ChatRequest.model_validate(payload or {})
    except ValidationError as exc:
        return {"error": "invalid payload", "details": exc.errors()}

    session_id = request.session_id or str(uuid.uuid4())

    history = load_short_term(actor_id=request.actor_id, session_id=session_id)

    agent = Agent(
        model=_model,
        tools=_tools,
        system_prompt=SYSTEM_PROMPT,
        messages=history,
    )

    started = time.perf_counter()
    result = agent(request.prompt)
    latency_ms = int((time.perf_counter() - started) * 1000)

    response_text = str(result)
    record_turn(request.actor_id, session_id, request.prompt, response_text)

    tokens, tool_calls = _extract_metrics(result)

    return ChatResponse(
        response=response_text,
        session_id=session_id,
        actor_id=request.actor_id,
        model_id=MODEL_ID,
        tokens=tokens,
        tool_calls=tool_calls,
        latency_ms=latency_ms,
        created_at=datetime.now(timezone.utc),
    ).model_dump(by_alias=True, mode="json")


if __name__ == "__main__":
    app.run()
