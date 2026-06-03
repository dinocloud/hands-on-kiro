# hands-on-kiro

**DinoCloud Internal - Confidential**

Reusable template for a Strands-based AI agent deployed on **AWS Bedrock AgentCore Runtime**, fronted by **API Gateway (HTTP API) + Cognito JWT**. Conversation state is delegated to **AgentCore Memory** (short-term events keyed by `actorId` + `sessionId`).

```
┌──────────┐    JWT     ┌─────────────┐     ┌────────────┐     ┌──────────────────┐    ┌────────────────┐
│  Client  │ ─────────▶ │ API Gateway │ ──▶ │   Lambda   │ ──▶ │ AgentCore Runtime│ ◀▶ │ AgentCore Mem. │
└──────────┘            │ (JWT auth)  │     │  (proxy)   │     │  (Strands + ECR) │    │  (short-term)  │
                        └─────────────┘     └────────────┘     └──────────────────┘    └────────────────┘
                              ▲
                              │
                        ┌─────┴─────┐
                        │  Cognito  │
                        │ User Pool │
                        └───────────┘
```

### Chat contract

`POST /chat` body:
```json
{ "prompt": "string", "sessionId": "optional-uuid" }
```
- `actorId` is derived from the Cognito `sub` claim (never trust the client).
- `sessionId` is opaque to the server. Pass nothing on the first message, then reuse the `sessionId` from the response to keep the conversation threaded. A new `sessionId` = new conversation.

## Layout

```
app/                 # Strands agent (Python). Independently deployable container.
  agent.py           #   AgentCore entrypoint
  models.py          #   Pydantic ChatRequest / ChatResponse / TokenUsage
  memory.py          #   AgentCore Memory wrapper (list_events / create_event)
  tools/             #   One module per domain
    weather.py       #   Mocked weather tool
  Dockerfile         #   ARM64, port 8080

lib/                 # Infrastructure (CDK TypeScript)
  hands-on-kiro-stack.ts
  constructs/        #   auth (Cognito), memory (AgentCore Memory),
                     #   agent-runtime (ECR+Runtime), api (HTTP API+Lambda)
  lambda/invoke-agent/index.ts  # Lambda that calls InvokeAgentRuntime

.github/workflows/
  infra-deploy.yml   # Triggers on infra changes → cdk deploy
  app-deploy.yml     # Triggers on app changes → docker build + ECR push + runtime update
```

The split is intentional: editing `app/` rebuilds the container and swaps the running runtime without `cdk deploy`. Editing `lib/` re-runs CDK.

## One-time bootstrap

Assumes the AWS **default** profile is configured for the target account in **us-east-1**.

1. **CDK bootstrap**
   ```bash
   npx cdk bootstrap aws://$(aws sts get-caller-identity --query Account --output text)/us-east-1
   ```

2. **Bedrock model access** — enable **Claude Haiku 4.5** in the Bedrock console (us-east-1) for your account.

3. **Install JS deps**
   ```bash
   npm install
   ```

4. **First deploy** (creates ECR, runtime placeholder, Cognito, API)
   ```bash
   npx cdk deploy
   ```
   The runtime is created pointing at `<repo>:latest` but no image is pushed yet — the first push happens via `app-deploy.yml`.

5. **GitHub OIDC role** (one-time, for CI/CD)
   - Create an IAM role trusted by `token.actions.githubusercontent.com` for this repo.
   - Permissions: at minimum, the CDK deploy role policy + ECR push + `bedrock-agentcore-control:UpdateAgentRuntime`. For the demo a broad `AdministratorAccess` is acceptable; tighten before any non-demo use.
   - Set the role ARN as a GitHub repository **variable** named `AWS_DEPLOY_ROLE_ARN`.

6. **Create a demo user**
   ```bash
   USER_POOL_ID=$(aws cloudformation describe-stacks --stack-name HandsOnKiroStack \
     --query "Stacks[0].Outputs[?ends_with(OutputKey,'UserPoolId')].OutputValue" --output text)

   aws cognito-idp admin-create-user \
     --user-pool-id "$USER_POOL_ID" \
     --username demo@dinocloudconsulting.com \
     --user-attributes Name=email,Value=demo@dinocloudconsulting.com Name=email_verified,Value=true \
     --message-action SUPPRESS

   aws cognito-idp admin-set-user-password \
     --user-pool-id "$USER_POOL_ID" \
     --username demo@dinocloudconsulting.com \
     --password 'DemoPass123!' --permanent
   ```

## Invoking the agent

```bash
USER_POOL_ID=$(aws cloudformation describe-stacks --stack-name HandsOnKiroStack \
  --query "Stacks[0].Outputs[?ends_with(OutputKey,'UserPoolId')].OutputValue" --output text)
CLIENT_ID=$(aws cloudformation describe-stacks --stack-name HandsOnKiroStack \
  --query "Stacks[0].Outputs[?ends_with(OutputKey,'UserPoolClientId')].OutputValue" --output text)
API_URL=$(aws cloudformation describe-stacks --stack-name HandsOnKiroStack \
  --query "Stacks[0].Outputs[?ends_with(OutputKey,'ApiUrl')].OutputValue" --output text)

# Get an ID token
ID_TOKEN=$(aws cognito-idp admin-initiate-auth \
  --user-pool-id "$USER_POOL_ID" \
  --client-id "$CLIENT_ID" \
  --auth-flow ADMIN_USER_PASSWORD_AUTH \
  --auth-parameters USERNAME=demo@dinocloudconsulting.com,PASSWORD='DemoPass123!' \
  --query 'AuthenticationResult.IdToken' --output text)

curl -s -X POST "$API_URL/chat" \
  -H "Authorization: Bearer $ID_TOKEN" \
  -H "content-type: application/json" \
  -d '{"prompt":"What is the weather in Buenos Aires?"}'
```

## Demo flow (event)

1. Show `app/tools/weather.py` returning mocked data → curl returns "partly cloudy".
2. Edit the mock (change condition, add a field, or add a brand-new tool in `app/tools/`) → commit → push.
3. `app-deploy.yml` builds the new image (ARM64), pushes to ECR, calls `update-agent-runtime`.
4. Re-run the curl → the agent reflects the new behaviour. **No `cdk deploy` was involved.**

To add a new domain: drop a module under `app/tools/`, import it in `app/tools/__init__.py`, append to `ALL_TOOLS`.

## Conversation state (AgentCore Memory)

Persistence is delegated to AgentCore Memory, not DynamoDB. We deliberately did **not** build a `Conversations` table or `Messages` table — the equivalent is:

| Reference DDB model           | AgentCore equivalent                                     |
|-------------------------------|----------------------------------------------------------|
| `Conversation.conversationId` | `sessionId` (opaque to server, owned by the client)      |
| `Conversation.userId`         | `actorId` (Cognito `sub`, set server-side from the JWT)  |
| `Message` table rows          | Events in AgentCore Memory (`list_events` / `create_event`) |

What this gives you:
- Per-conversation history loaded on every request via `list_events` → injected into the Strands agent as prior `messages`.
- After each turn, the (user, assistant) pair is recorded with `create_event`.
- TTL on events (default 30 days, configurable in `MemoryConstruct`).

What this doesn't give you (deliberately):
- A REST surface for "list my conversations" / "rename conversation" / "delete conversation". When you need that, either (a) layer DDB on top, or (b) use AgentCore's `list_actor_sessions` / `delete_event` data-plane calls.

To run **stateless** (e.g. local Docker), unset `AGENT_MEMORY_ID` — the agent gracefully falls back to no history.

## Open items to verify before first deploy

- `AWS::BedrockAgentCore::Runtime` and `AWS::BedrockAgentCore::Memory` property names — recent CFN resources. If `cdk synth` errors, validate against:
  ```bash
  aws cloudformation describe-type --type RESOURCE \
    --type-name AWS::BedrockAgentCore::Runtime --region us-east-1
  aws cloudformation describe-type --type RESOURCE \
    --type-name AWS::BedrockAgentCore::Memory --region us-east-1
  ```
- The `bedrock-agentcore-control update-agent-runtime` CLI signature in `app-deploy.yml` — verify `--agent-runtime-artifact` / `--network-configuration` / `--environment-variables` argument shape with `aws bedrock-agentcore-control update-agent-runtime help` after the first stack deploy.
- AgentCore Memory event payload shape in `app/memory.py` (`conversational.role`, `conversational.content.text`) — the agent logs a warning on failure and degrades to stateless, but verify with `aws bedrock-agentcore create-event help` if memory isn't accumulating.
