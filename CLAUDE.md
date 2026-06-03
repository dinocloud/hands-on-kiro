# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Reusable template that deploys a Strands-based AI agent on **AWS Bedrock AgentCore Runtime**, fronted by API Gateway (HTTP API) + Cognito JWT. Conversation state lives in **AgentCore Memory** (not DynamoDB). A Cognito + CloudFront + S3 frontend will be added later — out of scope for the current backend work.

## The `app/` vs `lib/` split is the load-bearing architectural decision

- `app/` is the Python agent container. Independently deployable. **Never imported by `lib/`.**
- `lib/` is CDK TypeScript infra. References `app/` only as a Docker build context (no symbol-level coupling).
- Two GitHub workflows reflect the split: `infra-deploy.yml` on `bin/**`/`lib/**`, `app-deploy.yml` on `app/**`. The whole point is that adding/changing a tool only triggers `app-deploy.yml` and never re-runs CDK.

Adding a tool domain: drop a module under `app/tools/`, import + append to `ALL_TOOLS` in `app/tools/__init__.py`. That's the only edit.

## Deployment context (assumed by every command)

- AWS profile: `dinocloud-workshop`
- Region: `us-east-2` (not us-east-1 — model access and AgentCore are both in us-east-2 for this account)
- Stack name: `HandsOnKiroStack`
- Model: `us.anthropic.claude-haiku-4-5-20251001-v1:0` (cross-region US inference profile — needs Bedrock model access in us-east-1/us-east-2/us-west-2)

Set once per session:
```bash
export AWS_PROFILE=dinocloud-workshop AWS_REGION=us-east-2 CDK_DEFAULT_REGION=us-east-2
```

## Two-phase first deploy (chicken-and-egg)

AgentCore Runtime validates the ECR image exists at create time, but the ECR repo is created by the same stack. The `skipRuntime` CDK context flag exists for this:

```bash
npx cdk deploy -c skipRuntime=true --require-approval never   # phase 1: ECR + Memory + Cognito
# push image to ECR (see below)
npx cdk deploy --require-approval never                       # phase 2: Runtime + API
```

`lib/hands-on-kiro-stack.ts` reads the flag and skips both the Runtime resource AND the `ApiConstruct` (which depends on the Runtime ARN). Don't try to deploy the Runtime without an image — it fails with `InvalidRequest`.

## Common commands

```bash
npm install
npx tsc --noEmit                           # type-check CDK
npx cdk synth                              # synth without deploy
npx cdk deploy --require-approval never    # apply infra changes
npx cdk destroy --force                    # teardown

./scripts/test-agent.sh                                  # direct AgentCore Runtime invoke (bypasses API+Cognito)
./scripts/test-agent.sh "prompt..."
SESSION_ID=<uuid> ./scripts/test-agent.sh "follow-up"    # reuse sessionId to verify Memory is working
```

App-only redeploy (no CDK):
```bash
ECR_URI=$(aws cloudformation describe-stacks --stack-name HandsOnKiroStack \
  --query "Stacks[0].Outputs[?contains(OutputKey,'EcrRepoUri')].OutputValue" --output text)
aws ecr get-login-password | docker login --username AWS --password-stdin "$ECR_URI"
docker buildx build --platform linux/arm64 -t "$ECR_URI:latest" --push ./app
# then call update-agent-runtime — see .github/workflows/app-deploy.yml for the full command shape
```

## CFN output naming — must use `contains`, not `ends_with`

CDK appends an 8-char hash suffix to every `CfnOutput` logical ID (e.g. `AgentRuntimeAgentRuntimeArn6932C03A`). Every `describe-stacks --query` in this repo uses `contains(OutputKey, '...')`. `ends_with` silently returns empty and looks like the output is missing.

## AgentCore CFN schema gotchas (encoded in the constructs)

Verify against the live schema if you change these:
```bash
aws cloudformation describe-type --type RESOURCE --type-name AWS::BedrockAgentCore::Runtime --region us-east-2
aws cloudformation describe-type --type RESOURCE --type-name AWS::BedrockAgentCore::Memory  --region us-east-2
```

Known quirks:
- `Runtime.ProtocolConfiguration` is a plain enum **string** (`HTTP` | `MCP` | `A2A` | `AGUI`), not a nested object.
- `Memory` read-only attributes are `MemoryArn` / `MemoryId`, not `Arn` / `Id`. Use `getAtt('MemoryArn')`.
- `Runtime` read-only attributes are `AgentRuntimeArn` / `AgentRuntimeId`.

## `update-agent-runtime` replaces the FULL spec

`bedrock-agentcore-control update-agent-runtime` does not patch — it replaces. Every call must re-supply `--role-arn`, `--network-configuration`, `--environment-variables`, etc., or the runtime drops them. `app-deploy.yml` already does this; keep it in sync if you add/remove env vars in `AgentRuntimeConstruct`.

## Region pinning matters

The container reads `AWS_REGION` to decide which regional endpoint to call. `AgentRuntimeConstruct` injects `AWS_REGION = stack.region` into the runtime's `EnvironmentVariables` for this reason. Without it, the agent's boto3 defaults to us-east-1 and AgentCore Memory calls 404 silently (failures are swallowed in `app/memory.py` by design).

## Persistence shape (AgentCore Memory, not DDB)

`actorId` = Cognito `sub` (set server-side in the Lambda, never trust the client). `sessionId` = opaque to the server, owned by the client. `app/memory.py` is the only code that talks to AgentCore Memory; it degrades to stateless on any failure (warnings to stderr).

There is **no** REST surface for list/rename/delete conversations. If/when that's needed, layer DDB on top — don't try to derive it from AgentCore Memory's APIs.

## Tooling version floors

- `boto3 >= 1.35` and AWS CLI v2 `>= 2.18` for the `bedrock-agentcore` + `bedrock-agentcore-control` services. Older versions fail with `UnknownServiceError` (boto3) or `Invalid choice: 'bedrock-agentcore'` (CLI). `app-deploy.yml` assumes a current CLI on the runner.
- Docker `buildx` with `--platform linux/arm64`. AgentCore Runtime requires ARM64 images.

## What's not in scope (don't add unless asked)

- Unit tests. The `test/` directory and `jest.config.js` are `cdk init` boilerplate left intact; this is deliberate per the project brief.
- A "Conversations" or "Messages" REST API.
- DynamoDB.
- The frontend stack (planned, separate work).
