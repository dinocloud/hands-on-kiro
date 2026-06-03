#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib/core';
import { HandsOnKiroStack } from '../lib/hands-on-kiro-stack';

const app = new cdk.App();

new HandsOnKiroStack(app, 'HandsOnKiroStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
  },
  description: 'Hands-on Kiro: Strands agent on Bedrock AgentCore + API Gateway + Cognito',
});
