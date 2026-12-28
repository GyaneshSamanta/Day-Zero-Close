# Lenskart Day-Zero Close — Terraform Variables
# Region lock: us-east-1 (N. Virginia) is enforced via validation.

variable "aws_region" {
  description = "AWS region for all Day-Zero Close resources. Locked to us-east-1."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.aws_region == "us-east-1"
    error_message = "Day-Zero Close is region-locked to us-east-1 (N. Virginia)."
  }
}

variable "project_prefix" {
  description = "Resource name prefix for Lenskart Day-Zero Close infrastructure."
  type        = string
  default     = "lenskart-dzc"
}

variable "environment" {
  description = "Deployment environment label (e.g. dev, staging, prod)."
  type        = string
  default     = "prod"
}

variable "s3_bucket_suffix" {
  description = "Optional globally unique suffix for lenskart-dzc-data-<suffix>. Leave empty to use the AWS account ID dynamically."
  type        = string
  default     = ""

  validation {
    condition     = var.s3_bucket_suffix == "" || can(regex("^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$", var.s3_bucket_suffix))
    error_message = "s3_bucket_suffix must be lowercase alphanumeric/hyphens (3-30 chars) or empty."
  }
}

variable "s3_force_destroy" {
  description = "Allow Terraform destroy to delete non-empty S3 bucket contents (keep false for immutable audit protection)."
  type        = bool
  default     = false
}

variable "allowed_origins" {
  description = "CORS allowed origins for presigned S3 invoice viewing and uploads."
  type        = list(string)
  default     = ["http://localhost:3000"]
}

variable "temp_upload_prefix" {
  description = "S3 key prefix for temporary uploads expired automatically by lifecycle policy."
  type        = string
  default     = "tmp/"
}

variable "temp_upload_expiration_days" {
  description = "Days before temporary uploads under temp_upload_prefix expire."
  type        = number
  default     = 7

  validation {
    condition     = var.temp_upload_expiration_days >= 1 && var.temp_upload_expiration_days <= 365
    error_message = "temp_upload_expiration_days must be between 1 and 365."
  }
}

variable "dynamo_prefix" {
  description = "Prefix for the four DynamoDB tables (matches DZC_DYNAMO_PREFIX in .env)."
  type        = string
  default     = "dzc_"
}

variable "guardrail_name" {
  description = "Name for the Amazon Bedrock Guardrail."
  type        = string
  default     = "lenskart-dzc-guardrail"
}

variable "cognito_deletion_protection" {
  description = "Cognito User Pool deletion protection (INACTIVE for easy hackathon cleanup, ACTIVE for production)."
  type        = string
  default     = "INACTIVE"

  validation {
    condition     = contains(["ACTIVE", "INACTIVE"], var.cognito_deletion_protection)
    error_message = "cognito_deletion_protection must be ACTIVE or INACTIVE."
  }
}

variable "secret_name" {
  description = "Secrets Manager container name (no secret values are stored in Terraform state)."
  type        = string
  default     = "lenskart-dzc/prod"
}

variable "secret_recovery_window_days" {
  description = "Secrets Manager recovery window in days (0 for immediate deletion in sandbox, 7-30 for production)."
  type        = number
  default     = 7

  validation {
    condition     = var.secret_recovery_window_days == 0 || (var.secret_recovery_window_days >= 7 && var.secret_recovery_window_days <= 30)
    error_message = "secret_recovery_window_days must be 0 or between 7 and 30."
  }
}

variable "app_role_trusted_service_principals" {
  description = "AWS service principals allowed to assume lenskart-dzc-app-role (e.g. App Runner, ECS Fargate)."
  type        = list(string)
  default = [
    "tasks.apprunner.amazonaws.com",
    "ecs-tasks.amazonaws.com",
  ]
}

variable "app_role_trusted_account_arns" {
  description = "Optional IAM principal ARNs allowed to assume lenskart-dzc-app-role. Leave empty to allow only the service principals above."
  type        = list(string)
  default     = []
}
