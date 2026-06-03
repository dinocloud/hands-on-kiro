import * as path from 'path';
import { CfnOutput, Duration } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpJwtAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Construct } from 'constructs';

export interface ApiProps {
  readonly agentRuntimeArn: string;
  readonly issuerUrl: string;
  readonly userPoolClientId: string;
}

export class ApiConstruct extends Construct {
  public readonly apiUrl: string;
  public readonly invokeFn: NodejsFunction;

  constructor(scope: Construct, id: string, props: ApiProps) {
    super(scope, id);

    this.invokeFn = new NodejsFunction(this, 'InvokeAgentFn', {
      functionName: 'hands-on-kiro-invoke-agent',
      entry: path.join(__dirname, '..', 'lambda', 'invoke-agent', 'index.ts'),
      runtime: lambda.Runtime.NODEJS_20_X,
      handler: 'handler',
      architecture: lambda.Architecture.ARM_64,
      timeout: Duration.seconds(60),
      memorySize: 512,
      environment: {
        AGENT_RUNTIME_ARN: props.agentRuntimeArn,
      },
      bundling: {
        minify: true,
        sourceMap: false,
        target: 'node20',
      },
    });

    this.invokeFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['bedrock-agentcore:InvokeAgentRuntime'],
        resources: [props.agentRuntimeArn, `${props.agentRuntimeArn}/*`],
      }),
    );

    const authorizer = new HttpJwtAuthorizer('CognitoAuth', props.issuerUrl, {
      jwtAudience: [props.userPoolClientId],
      identitySource: ['$request.header.Authorization'],
    });

    const api = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'hands-on-kiro-api',
      corsPreflight: {
        allowOrigins: ['*'],
        allowMethods: [apigwv2.CorsHttpMethod.POST, apigwv2.CorsHttpMethod.OPTIONS],
        allowHeaders: ['authorization', 'content-type'],
        maxAge: Duration.hours(1),
      },
    });

    api.addRoutes({
      path: '/chat',
      methods: [apigwv2.HttpMethod.POST],
      integration: new HttpLambdaIntegration('LambdaIntegration', this.invokeFn),
      authorizer,
    });

    this.apiUrl = api.apiEndpoint;

    new CfnOutput(this, 'ApiUrl', {
      value: this.apiUrl,
      description: 'POST {ApiUrl}/chat with Bearer JWT to talk to the agent',
    });
  }
}
