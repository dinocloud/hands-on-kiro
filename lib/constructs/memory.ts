import { CfnOutput, CfnResource, Stack } from 'aws-cdk-lib';
import { Construct } from 'constructs';

export interface MemoryProps {
  /** Display name of the AgentCore Memory resource. Must be unique per account/region. */
  readonly memoryName?: string;
  /** How long short-term events live (days). Default 30. */
  readonly eventExpiryDays?: number;
}

/**
 * AgentCore Memory — short-term conversational events keyed by (actorId, sessionId).
 *
 * Long-term strategies (semantic / summary / user_preference) are intentionally
 * not enabled here; add `MemoryStrategies` to the L1 properties when you need them.
 *
 * NOTE: `AWS::BedrockAgentCore::Memory` property names match the public CFN
 * schema as of 2025-2026. Verify with:
 *   aws cloudformation describe-type --type RESOURCE \
 *     --type-name AWS::BedrockAgentCore::Memory --region us-east-1
 */
export class MemoryConstruct extends Construct {
  public readonly memoryId: string;
  public readonly memoryArn: string;
  public readonly memoryName: string;

  constructor(scope: Construct, id: string, props: MemoryProps = {}) {
    super(scope, id);

    this.memoryName = props.memoryName ?? 'HandsOnKiroMemory';
    const expiryDays = props.eventExpiryDays ?? 30;

    const memory = new CfnResource(this, 'Memory', {
      type: 'AWS::BedrockAgentCore::Memory',
      properties: {
        Name: this.memoryName,
        Description: 'Short-term conversation memory for the hands-on Kiro agent',
        EventExpiryDuration: expiryDays,
      },
    });

    this.memoryId = memory.getAtt('MemoryId').toString();
    this.memoryArn = memory.getAtt('MemoryArn').toString();

    new CfnOutput(this, 'MemoryId', {
      value: this.memoryId,
      description: 'AgentCore Memory ID (passed to the runtime as AGENT_MEMORY_ID)',
    });
    new CfnOutput(this, 'MemoryArn', { value: this.memoryArn });
    new CfnOutput(this, 'MemoryName', { value: this.memoryName });

    Stack.of(this); // keep reference for downstream constructs
  }
}
