# Day-Zero Close public simulation

The preview opens directly on Home. The eight-step tour covers Home, Invoice Reco, Batch Approve, Vendors, Analytics, Reports, Users and Settings. The Demo tab is a chapter picker. The walkthrough uses invented records and role descriptions. It does not assign a role or create a session.

## Release boundary

Publish **only the reviewed `day-zero-public-demo.zip`**, containing a single `index.html` at its root. The source of this artifact is `public-demo/build.py` plus `public-demo/theme.css`. The build reads no environment settings, app modules, invoice archives, contact directory, evaluation results, private assets or backend stores. `public-demo/audit.py` separately checks the output against legacy identifiers in the local frontend source.

- The only navigation is by same-document fragments, including `#demo` and `#tour-home`. The page uses native disclosures and CSS `:has()`. Use a current browser. A direct request for `/demo` is intentionally outside the public site.
- Examples show a split overbill, missing receipt, price variance and clean match. All confidence values, statuses, scores, roles and metrics are illustrative. The Approved bucket contains one fictional past review. Visitors cannot change a decision, upload, save, export, invite, authenticate or pay.
- There are no scripts, JavaScript bundles, forms, API handlers, remote images, web fonts or embedded frames. A metadata Content Security Policy denies connections, scripts, form actions and external resources. It permits the inline stylesheet by SHA-256. A change to CSS requires a fresh build.
- Treat every byte as public, including hidden tabs. A robots directive requests no indexing and provides no access control. Hosting and browser history may retain request metadata. Never put private data or tokens into the URL.
- Keep the authenticated Next.js app, its domain and its FastAPI service separate. Its client bundles include legacy contacts and fixtures. Sign-in protects access to the workspace and API, but downloaded JavaScript is inspectable. Never deploy that build, its source tree, the repository or a shared output directory as this preview.

## Local QA

From the repository root with Python 3.9+, the existing Playwright installation in `qa/browser` and Brave installed, use a new destination outside the repository.

```sh
OUT="$(mktemp -d)/release"
python3 -I -B public-demo/build.py "$OUT"
python3 -I -B public-demo/audit.py "$OUT"
DZC_PUBLIC_SITE="$OUT/site" \
DZC_BRAVE_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" \
node --test qa/browser/public-demo.test.cjs
```

The first five browser tests run against the generated site on a temporary loopback server. For the two separate authentication regression tests, also set `DZC_PRIVATE_TEST_BUILD` to a disposable production build of `frontend/` with its dependencies and no local environment files. Build that copy with `DZC_HOSTED=true`, `DZC_LOCAL_SCANS=false`, `DZC_DEMO_AUTH=false`, `DZC_ALLOW_INFERENCE=false` and `npm run build`. The harness supplies disconnected and synthetic provider configurations for local denial checks. It never signs in or contacts a live identity provider. The public build itself needs no Node dependencies.

## Proposed Amplify Gen 3 publication

These are review instructions only. No deployment is part of the build or test commands.

1. Have the administrator verify an **existing, separately approved public static app** and exact environment under the intended account in `us-east-1`. Use a dedicated HTTPS origin with no shared cookies, service worker, backend, Cognito callback, API proxy, connector, Git auto-build or private app history. Keep the real app's access controls and the Organizations denial intact. If a suitable target does not already exist, pause for administrator review.
2. Confirm public anonymous access is approved for this static target alone. Confirm root `./`, entry `index.html`, no environment variables, no SSR adapter, no install/build command, no backend branch and no rewrites or `spa_fallback`. Host unknown paths as missing. Review [Amplify configuration](https://docs.aws.amazon.com/amplify/latest/userguide/yml-specification-syntax.html) and [static response header limitations](https://docs.aws.amazon.com/amplify/latest/userguide/custom-headers.html). A meta policy cannot enforce `frame-ancestors`. If additional edge headers are required, defer release until an administrator approves a hosting arrangement that supplies them.
3. Check the release SHA-256 against the review evidence. Re-run the audit and confirm the ZIP has one root entry. Use the [prebuilt ZIP path](https://docs.aws.amazon.com/amplify/latest/userguide/manual-deploys.html), from an empty operator directory with no inherited app configuration. The [Gen 3 CLI](https://docs.aws.amazon.com/cli/latest/reference/amplifygen3/deploy.html) can create an app and IAM roles if the target name is missing or wrong. Require an existing deployment identity limited to the confirmed target and unable to create apps or roles. Stop on a mismatch, permission request, denial, role creation or backend prompt.

   Proposed operator command **after separate approval only**, with all three placeholders replaced and verified.

   ```sh
   aws amplifygen3 deploy --region us-east-1 \
     --app '<verified-existing-public-app-name>' \
     --env '<verified-existing-public-environment>' \
     --prebuilt '/absolute/path/to/day-zero-public-demo.zip'
   ```

4. Before sharing, use a clean Brave profile to verify a direct 200 response at `/`, compare the decoded HTML digest, confirm no redirects, cookies, external assets or API calls, and finish `/#tour-home`. Verify that `/api/workspace/invoices`, `/api/signin/start`, `/reconcile` and `/_next/static/` are missing, and that mutations such as `POST /api/workspace/approve` are denied. Check the real app separately for unchanged sign-in and anonymous denial. If any check fails, withhold the URL and have the operator revert the isolated deployment to its previously reviewed version or withdraw it.
