"""Quick Amazon Bedrock connectivity test (reads AWS_BEARER_TOKEN_BEDROCK from ../.env)."""
from __future__ import annotations

import os
from pathlib import Path

import boto3
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

region = os.getenv("AWS_REGION", "us-east-1")
model_id = os.getenv("BEDROCK_TEST_MODEL", "openai.gpt-oss-120b-1:0")

client = boto3.client("bedrock-runtime", region_name=region)

response = client.converse(
    modelId=model_id,
    messages=[{"role": "user", "content": [{"text": "In one sentence, what is Amazon Bedrock?"}]}],
    inferenceConfig={"maxTokens": 512},
)

blocks = response["output"]["message"]["content"]
text_out = "\n".join(b["text"] for b in blocks if "text" in b)
print(f"Model: {model_id} (region={region})")
print(text_out)
usage = response["usage"]
print(f"\n[{usage['inputTokens']} in, {usage['outputTokens']} out]")
