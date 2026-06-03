import { randomUUID } from 'crypto';
import type {
  APIGatewayProxyEventV2WithJWTAuthorizer,
  APIGatewayProxyResultV2,
} from 'aws-lambda';
import {
  BedrockAgentCoreClient,
  InvokeAgentRuntimeCommand,
} from '@aws-sdk/client-bedrock-agentcore';

const client = new BedrockAgentCoreClient({});
const AGENT_RUNTIME_ARN = process.env.AGENT_RUNTIME_ARN!;

interface ChatBody {
  prompt?: string;
  sessionId?: string;
}

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  let body: ChatBody;
  try {
    body = JSON.parse(event.body ?? '{}');
  } catch {
    return jsonResponse(400, { error: 'invalid JSON body' });
  }

  const prompt = body.prompt?.trim();
  if (!prompt) {
    return jsonResponse(400, { error: "'prompt' is required" });
  }

  const actorId = event.requestContext.authorizer?.jwt?.claims?.sub as string | undefined;
  if (!actorId) {
    return jsonResponse(401, { error: 'missing sub claim' });
  }

  // Stable per-conversation; the client should reuse the sessionId returned
  // in the response to keep a chat threaded. We also pass it as
  // runtimeSessionId so AgentCore Runtime can pin warm container affinity.
  const sessionId = body.sessionId?.trim() || randomUUID();

  const payload = new TextEncoder().encode(
    JSON.stringify({ prompt, sessionId, actorId }),
  );

  const result = await client.send(
    new InvokeAgentRuntimeCommand({
      agentRuntimeArn: AGENT_RUNTIME_ARN,
      runtimeSessionId: sessionId,
      payload,
      contentType: 'application/json',
      accept: 'application/json',
    }),
  );

  let text = '';
  if (result.response) {
    const chunks: Uint8Array[] = [];
    const stream = result.response as AsyncIterable<Uint8Array>;
    for await (const chunk of stream) {
      chunks.push(chunk);
    }
    text = Buffer.concat(chunks).toString('utf-8');
  }

  return {
    statusCode: 200,
    headers: { 'content-type': 'application/json' },
    body: text || '{}',
  };
};

function jsonResponse(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}
