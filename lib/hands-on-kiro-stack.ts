import * as cdk from 'aws-cdk-lib/core';
import { Construct } from 'constructs';
import { AgentRuntimeConstruct } from './constructs/agent-runtime';
import { ApiConstruct } from './constructs/api';
import { AuthConstruct } from './constructs/auth';
import { MemoryConstruct } from './constructs/memory';

const HAIKU_4_5_INFERENCE_PROFILE = 'us.anthropic.claude-haiku-4-5-20251001-v1:0';

export class HandsOnKiroStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // Phase 1 of bootstrap: skip Runtime + API so the ECR repo can be created
    // and an image pushed to it before AgentCore validates the image at create.
    // Toggle: `cdk deploy -c skipRuntime=true`
    const skipRuntime = this.node.tryGetContext('skipRuntime') === 'true'
      || this.node.tryGetContext('skipRuntime') === true;

    const auth = new AuthConstruct(this, 'Auth');

    const memory = new MemoryConstruct(this, 'Memory');

    const runtime = new AgentRuntimeConstruct(this, 'AgentRuntime', {
      modelId: HAIKU_4_5_INFERENCE_PROFILE,
      memoryId: memory.memoryId,
      memoryArn: memory.memoryArn,
      skipRuntime,
    });

    if (!skipRuntime && runtime.runtimeArn) {
      new ApiConstruct(this, 'Api', {
        agentRuntimeArn: runtime.runtimeArn,
        issuerUrl: auth.issuerUrl,
        userPoolClientId: auth.userPoolClient.userPoolClientId,
      });
    }
  }
}
