# Lenskart Day-Zero Close — AWS Infrastructure (`us-east-1`)

Terraform equivalent of every AWS resource in [`Plan/human.md`](../Plan/human.md). All resources are **region-locked to `us-east-1`** with zero hardcoded secrets, keys, or AWS account IDs.

## What Gets Provisioned

- **S3 (`lenskart-dzc-data-<suffix>`)**: Versioning ON, SSE-AES256, all 4 Public Access Block flags ON, CORS for `http://localhost:3000` (override via `allowed_origins`), lifecycle rule expiring `tmp/` uploads after 7 days.
- **Bedrock Guardrail (`lenskart-dzc-guardrail` + version)**: `PROMPT_ATTACK` input filter `HIGH` (`output_strength = NONE`), denied topics (`unverified_bank_account_override`, `bypass_human_payment_approval`), PII anonymization for `INTERNATIONAL_BANK_ACCOUNT_NUMBER`, `US_BANK_ACCOUNT_NUMBER`, `SWIFT_CODE`, plus custom regexes for Indian PAN (`IN_PAN`) and labeled bank account numbers (`IN_BANK_ACCOUNT_NUMBER`).
- **DynamoDB (4 On-Demand `PAY_PER_REQUEST` tables with PITR & SSE)**:
  - `dzc_invoices` (GSI: `decision-index` on `decision` + `updated_at`)
  - `dzc_po_grn_links` (`po_number` + `doc_id`)
  - `dzc_audit_log` (`entity_id` + `event_ts`)
  - `dzc_vendors` (`vendor_id`)
- **Cognito User Pool + App Client + 4 RBAC Groups**: `GroupCFO`, `FinanceController`, `APOperator`, `Auditor`.
- **IAM Role & Least-Privilege Policy**: Scoped S3 bucket access, Bedrock invoke + Guardrail ARN, DynamoDB `dzc_*` (+ `decision-index`), Textract `AnalyzeExpense` / `DetectDocumentText`, and read-only access to the Secrets Manager container.
- **Secrets Manager Container (`lenskart-dzc/prod`)**: Empty placeholder container — **zero secret values stored in Terraform state**.

> **Provider Version Note:** `required_providers` specifies `hashicorp/aws ~> 5.0` (`required_version >= 1.5`). Because `aws_bedrock_guardrail` and `aws_bedrock_guardrail_version` require **`hashicorp/aws >= 5.60`**, ensure `terraform init` resolves at least `5.60.0` (the default with `~> 5.0`).

## 3-Command Deploy

```bash
cd infra
terraform init
terraform apply -var="s3_bucket_suffix=<your-unique-suffix>"
```

Copy the resulting `.env` block (never commit `.env`!):

```bash
terraform output -raw env_file_snippet >> ../.env
chmod 600 ../.env
```

Optional: populate `lenskart-dzc/prod` **out-of-band** (never via Terraform) if using live Dynamics 365 credentials:

```bash
aws secretsmanager put-secret-value \
  --region us-east-1 \
  --secret-id lenskart-dzc/prod \
  --secret-string '{"D365_TENANT_ID":"...","D365_CLIENT_ID":"...","D365_CLIENT_SECRET":"...","D365_BASE_URL":"..."}'
```

Optional: create demo Cognito users in `FinanceController` and `APOperator` groups to demonstrate live server-side RBAC enforcement.

## Cleanup

If the S3 bucket has objects or versions, empty it first (unless you intentionally pass `-var="s3_force_destroy=true"`), then run:

```bash
cd infra
terraform destroy
```

> **Note:** `aws_bedrock_guardrail_version` sets `skip_destroy = true` to avoid accidentally removing an active immutable guardrail version in production; remove old versions manually in the Bedrock console if needed.
