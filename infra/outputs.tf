# Lenskart Day-Zero Close — Terraform Outputs
# Output names match the exact root .env keys defined in Plan/human.md.

output "AWS_REGION" {
  description = "Locked AWS region for all Day-Zero Close services."
  value       = var.aws_region
}

output "DZC_S3_BUCKET" {
  description = "S3 bucket name for raw invoices, ERP drops, and immutable audit artifacts."
  value       = aws_s3_bucket.dzc_data.bucket
}

output "BEDROCK_GUARDRAIL_ID" {
  description = "Amazon Bedrock Guardrail ID backing the AP Guard."
  value       = aws_bedrock_guardrail.dzc.guardrail_id
}

output "BEDROCK_GUARDRAIL_VERSION" {
  description = "Published Amazon Bedrock Guardrail version number."
  value       = aws_bedrock_guardrail_version.dzc_v1.version
}

output "COGNITO_USER_POOL_ID" {
  description = "Amazon Cognito User Pool ID for real login and RBAC groups."
  value       = aws_cognito_user_pool.dzc_users.id
}

output "COGNITO_APP_CLIENT_ID" {
  description = "Amazon Cognito App Client ID (public SPA client, no secret)."
  value       = aws_cognito_user_pool_client.dzc_web.id
}

output "DZC_STORAGE_BACKEND" {
  description = "Storage backend selector for backend/app/db/repository.py."
  value       = "dynamodb"
}

output "DZC_DYNAMO_PREFIX" {
  description = "Prefix applied to all four DynamoDB tables."
  value       = var.dynamo_prefix
}

# Helpful operational outputs (non-secret)
output "app_role_arn" {
  description = "Least-privilege runtime IAM role ARN."
  value       = aws_iam_role.dzc_app.arn
}

output "app_policy_arn" {
  description = "Least-privilege managed IAM policy ARN."
  value       = aws_iam_policy.dzc_app.arn
}

output "secrets_manager_arn" {
  description = "Secrets Manager placeholder container ARN (populate values out-of-band)."
  value       = aws_secretsmanager_secret.dzc_prod.arn
}

output "dynamodb_table_names" {
  description = "Names of provisioned DynamoDB On-Demand tables."
  value = [
    aws_dynamodb_table.dzc_invoices.name,
    aws_dynamodb_table.dzc_po_grn_links.name,
    aws_dynamodb_table.dzc_audit_log.name,
    aws_dynamodb_table.dzc_vendors.name,
  ]
}

output "env_file_snippet" {
  description = "Copy-paste block for root .env (never commit .env)."
  value = <<-EOT
    AWS_REGION=${var.aws_region}
    DZC_S3_BUCKET=${aws_s3_bucket.dzc_data.bucket}
    BEDROCK_GUARDRAIL_ID=${aws_bedrock_guardrail.dzc.guardrail_id}
    BEDROCK_GUARDRAIL_VERSION=${aws_bedrock_guardrail_version.dzc_v1.version}
    COGNITO_USER_POOL_ID=${aws_cognito_user_pool.dzc_users.id}
    COGNITO_APP_CLIENT_ID=${aws_cognito_user_pool_client.dzc_web.id}
    DZC_STORAGE_BACKEND=dynamodb
    DZC_DYNAMO_PREFIX=${var.dynamo_prefix}
  EOT
}
