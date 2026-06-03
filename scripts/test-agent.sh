#!/usr/bin/env bash
# Invoke the AgentCore Runtime directly, bypassing API Gateway + Cognito.
#
# Usage:
#   ./scripts/test-agent.sh                              # default prompt
#   ./scripts/test-agent.sh "What is the weather?"       # custom prompt
#
# Continue an existing conversation (memory test):
#   SESSION_ID=<prior-session-id> ./scripts/test-agent.sh "And in Madrid?"
#
# Env overrides:
#   AWS_PROFILE  — default: dinocloud-workshop
#   AWS_REGION   — default: us-east-1
#   STACK_NAME   — default: HandsOnKiroStack
#   SESSION_ID   — default: new UUID (≥33 chars required by AgentCore)
#   ACTOR_ID     — default: test-user

set -euo pipefail

AWS_PROFILE="${AWS_PROFILE:-dinocloud-workshop}"
AWS_REGION="${AWS_REGION:-us-east-2}"
STACK_NAME="${STACK_NAME:-HandsOnKiroStack}"
ACTOR_ID="${ACTOR_ID:-test-user}"
SESSION_ID="${SESSION_ID:-$(uuidgen | tr '[:upper:]' '[:lower:]')}"
PROMPT="${1:-What is the weather in Buenos Aires?}"

export AWS_PROFILE AWS_REGION

RUNTIME_ARN=$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" \
  --query "Stacks[0].Outputs[?contains(OutputKey,'AgentRuntimeArn')].OutputValue" \
  --output text)

if [ -z "$RUNTIME_ARN" ] || [ "$RUNTIME_ARN" = "None" ]; then
  echo "ERROR: AgentRuntimeArn output not found on stack '$STACK_NAME'" >&2
  echo "       (profile=$AWS_PROFILE region=$AWS_REGION)" >&2
  exit 1
fi

echo "Runtime ARN : $RUNTIME_ARN"
echo "Session ID  : $SESSION_ID"
echo "Actor ID    : $ACTOR_ID"
echo "Prompt      : $PROMPT"
echo

# We use boto3 here instead of `aws bedrock-agentcore invoke-agent-runtime`
# because the AgentCore data-plane service is only present in recent AWS CLI v2
# builds; boto3 picks it up sooner.
export RUNTIME_ARN SESSION_ID ACTOR_ID PROMPT

RESPONSE=$(python3 - <<'PYEOF'
import json
import os
import sys

import boto3

session = boto3.Session(
    profile_name=os.environ.get("AWS_PROFILE") or None,
    region_name=os.environ["AWS_REGION"],
)
client = session.client("bedrock-agentcore")

payload = json.dumps({
    "prompt": os.environ["PROMPT"],
    "sessionId": os.environ["SESSION_ID"],
    "actorId": os.environ["ACTOR_ID"],
}).encode("utf-8")

resp = client.invoke_agent_runtime(
    agentRuntimeArn=os.environ["RUNTIME_ARN"],
    runtimeSessionId=os.environ["SESSION_ID"],
    payload=payload,
    contentType="application/json",
    accept="application/json",
)

body = resp["response"].read()
sys.stdout.write(body.decode("utf-8"))
PYEOF
)

echo "Response:"
if command -v jq >/dev/null && printf '%s' "$RESPONSE" | jq -e . >/dev/null 2>&1; then
  printf '%s' "$RESPONSE" | jq .
else
  printf '%s\n' "$RESPONSE"
fi
