import { CfnOutput, CfnParameter, CfnResource, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as ecr from 'aws-cdk-lib/aws-ecr';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface AgentRuntimeProps {
  /** Bedrock inference profile / model ID the agent will call. */
  readonly modelId: string;
  /** AgentCore Memory ID to expose to the container as AGENT_MEMORY_ID. */
  readonly memoryId: string;
  /** AgentCore Memory ARN — used for IAM scoping on data-plane calls. */
  readonly memoryArn: string;
  /** Logical name of the AgentCore runtime. Must be unique per account/region. */
  readonly runtimeName?: string;
  /**
   * Skip the AgentCore::Runtime CFN resource (still creates ECR + exec role).
   * Used for the first-deploy bootstrap when no image has been pushed yet:
   * AgentCore validates the image exists at create time.
   */
  readonly skipRuntime?: boolean;
}

/**
 * ECR repo + IAM exec role + AgentCore Runtime.
 *
 * The runtime image tag is exposed as a CFN parameter (`ImageTag`, default
 * `latest`) so the app-deploy workflow can update the runtime by changing
 * the tag without re-running `cdk deploy`.
 *
 * NOTE: AWS::BedrockAgentCore::Runtime is a recent CFN resource. Property
 * names below match the public schema as of 2025-2026; verify with
 * `aws cloudformation describe-type --type RESOURCE --type-name AWS::BedrockAgentCore::Runtime`
 * before the first deploy.
 */
export class AgentRuntimeConstruct extends Construct {
  public readonly repository: ecr.Repository;
  public readonly executionRole: iam.Role;
  public readonly runtimeArn?: string;
  public readonly runtimeId?: string;
  public readonly runtimeName: string;

  constructor(scope: Construct, id: string, props: AgentRuntimeProps) {
    super(scope, id);

    const stack = Stack.of(this);
    this.runtimeName = props.runtimeName ?? 'HandsOnKiroAgent';

    this.repository = new ecr.Repository(this, 'Repo', {
      repositoryName: 'hands-on-kiro-agent',
      imageScanOnPush: true,
      lifecycleRules: [{ maxImageCount: 10 }],
      removalPolicy: RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    });

    const imageTag = new CfnParameter(this, 'ImageTag', {
      type: 'String',
      default: 'latest',
      description: 'ECR image tag for the agent container. Updated by the app-deploy workflow.',
    });

    this.executionRole = new iam.Role(this, 'ExecRole', {
      roleName: 'hands-on-kiro-agent-exec',
      assumedBy: new iam.ServicePrincipal('bedrock-agentcore.amazonaws.com'),
      description: 'Execution role assumed by AgentCore Runtime',
    });

    this.repository.grantPull(this.executionRole);

    this.executionRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
        resources: [
          `arn:aws:bedrock:*::foundation-model/*`,
          `arn:aws:bedrock:*:${stack.account}:inference-profile/${props.modelId}`,
        ],
      }),
    );

    this.executionRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'logs:CreateLogGroup',
          'logs:CreateLogStream',
          'logs:PutLogEvents',
          'logs:DescribeLogStreams',
        ],
        resources: [`arn:aws:logs:${stack.region}:${stack.account}:log-group:/aws/bedrock-agentcore/*`],
      }),
    );

    // AgentCore Memory data-plane access scoped to this memory.
    this.executionRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'bedrock-agentcore:CreateEvent',
          'bedrock-agentcore:ListEvents',
          'bedrock-agentcore:GetEvent',
          'bedrock-agentcore:RetrieveMemoryRecords',
        ],
        resources: [props.memoryArn, `${props.memoryArn}/*`],
      }),
    );

    new CfnOutput(this, 'EcrRepoUri', { value: this.repository.repositoryUri });
    new CfnOutput(this, 'ExecRoleArn', { value: this.executionRole.roleArn });

    if (props.skipRuntime) {
      // Phase 1 of bootstrap: caller will push an image, then redeploy without skipRuntime.
      return;
    }

    const runtime = new CfnResource(this, 'Runtime', {
      type: 'AWS::BedrockAgentCore::Runtime',
      properties: {
        AgentRuntimeName: this.runtimeName,
        Description: 'Strands agent for the hands-on Kiro demo',
        RoleArn: this.executionRole.roleArn,
        AgentRuntimeArtifact: {
          ContainerConfiguration: {
            ContainerUri: `${this.repository.repositoryUri}:${imageTag.valueAsString}`,
          },
        },
        NetworkConfiguration: { NetworkMode: 'PUBLIC' },
        ProtocolConfiguration: 'HTTP',
        EnvironmentVariables: {
          AGENT_MEMORY_ID: props.memoryId,
          BEDROCK_MODEL_ID: props.modelId,
          // Pin the SDK region inside the container to the stack's region so
          // Bedrock + AgentCore Memory calls hit the same regional endpoint
          // the resources live in.
          AWS_REGION: stack.region,
        },
      },
    });
    runtime.node.addDependency(this.executionRole);

    this.runtimeArn = runtime.getAtt('AgentRuntimeArn').toString();
    this.runtimeId = runtime.getAtt('AgentRuntimeId').toString();

    new CfnOutput(this, 'AgentRuntimeArn', { value: this.runtimeArn });
    new CfnOutput(this, 'AgentRuntimeId', { value: this.runtimeId });
    new CfnOutput(this, 'AgentRuntimeName', { value: this.runtimeName });
  }
}
