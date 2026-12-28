// Requires the local synthetic ZIP and both services. No live model calls.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { chromium } = require("playwright");

async function workspace(t, expectedFailure, tourRole) {
  const browser = await chromium.launch(process.env.DZC_BRAVE_PATH ? { executablePath: process.env.DZC_BRAVE_PATH } : { channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1370, height: 896 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (expectedFailure?.(response)) return;
    if (response.status() >= 400) errors.push([response.status(), new URL(response.url()).pathname]);
  });
  page.setDefaultTimeout(15000);
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });

  const visit = (route) => page.goto("http://localhost:3000/" + route, { waitUntil: "networkidle" });
  const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
  const visible = (text) => page.getByText(text, { exact: true }).first().waitFor();
  await visit("");
  if (tourRole === "AP Operator") await page.locator("label").filter({ hasText: tourRole }).click();
  await button("Open workspace").click();
  await page.waitForURL("**/home");
  if (tourRole) await page.locator('section[aria-label="Invoice overview"][aria-busy="false"]').waitFor();
  else await visible("22 staged");
  return { page, visit, button, visible };
}

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent("download"), button.click()]);
  const bytes = await fs.readFile(await file.path());
  await file.delete();
  return bytes;
}

test("exceptions stay out of sign-off and only the controller can approve", async (t) => {
  const { page, visit, button, visible } = await workspace(t);
  await visit("reconcile");
  await visible("300 units overbilled");
  const matches = page.locator("details").filter({ hasText: "Matched fields" });
  assert.equal(await matches.getAttribute("open"), null);
  await page.getByRole("region", { name: "Field exceptions" }).waitFor();
  await matches.locator("summary").click();
  await visible("97% confidence");
  await matches.locator("summary").click();
  await button("Check sales pack").click();
  await page.getByText(/30 checked/).waitFor();
  await button("Confirm hold").click();
  await visible("Hold confirmed · Payment blocked");
  await visit("reconcile?invoice=LK-INV-9002");
  await visible("Bank account differs from vendor record");
  await visit("reconcile?invoice=LK-INV-9005");
  await button("Open draft").click();
  await button("Log request").click();
  await visible("Request logged · Payment remains blocked");

  await visit("reconcile?invoice=LK-INV-9006-TH");
  await page.getByRole("link", { name: "Review in Batch" }).click();
  const target = page.getByRole("checkbox", { name: "Select invoice TH-BKK-2026-309" });
  await target.waitFor();
  assert.equal(await target.isChecked(), false);
  await target.check();
  await page.getByRole("checkbox", { name: /Select invoice JP-/ }).check();
  await page.getByRole("checkbox", { name: /Select invoice I/ }).first().check();
  await button(/^Approve \(3\)/).click();
  await button("Continue to sign-off").click();
  assert(await button("Approve demo batch").isDisabled());
  await page.getByRole("dialog").getByRole("checkbox").check();
  const result = JSON.parse(await download(page, button("Approve demo batch")));
  assert.equal(result.simulation, true);
  assert.equal(result.instructions.length, 3);
  await visit("batch");
  const items = page.getByRole("checkbox", { name: /Select invoice / });
  assert.equal(await items.count(), 19);
  await button(/^Approved\s*3/).click();
  await visible("Simulated approvals · This session");
  await button(/^Needs fixing\s*14/).click();
  await visible("Review the exception before approval");
  assert.equal(await items.count(), 0);

  await visit("reports");
  const pdf = await download(page, button("Export"));
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  await button("Export options").click();
  const docx = await download(page, button("DOCX"));
  assert.equal(docx.subarray(0, 2).toString(), "PK");
  await button("Sign out").click();
  await page.locator("label").filter({ hasText: "AP Operator" }).click();
  await button("Open workspace").click();
  await page.waitForURL("**/home");
  await visit("batch");
  await visible("View only. A finance controller or CFO must approve.");
  assert(await page.getByRole("checkbox", { name: "Select all verified" }).isDisabled());
  assert.equal(await items.count(), 22);
});

for (const [width, role] of [[1370, "Finance Controller"], [375, "AP Operator"]]) {
  test(`read-only platform tour · ${role} at ${width}px`, async (t) => {
    const { page, button } = await workspace(t, undefined, role);
    const height = width === 375 ? 812 : 896;
    const scope = page.getByLabel("Select subsidiary entity");
    await scope.selectOption("LK-IN-06");
    const calls = [];
    const observe = (request) => {
      const url = new URL(request.url());
      if (url.pathname.startsWith("/api/") || url.host !== "localhost:3000") {
        calls.push([request.method(), url.pathname]);
      }
    };
    page.on("request", observe);
    await page.getByRole("link", { name: "Demo", exact: true }).click();
    await page.setViewportSize({ width, height });
    await button("Start guided tour").click();
    const guide = page.getByRole("region", { name: "Platform tour" });
    const tabs = ["home", "reconcile", "batch", "vendors", "analytics", "reports", "users", "settings"];
    const main = page.locator("main[inert]");
    for (const [index, route] of tabs.entries()) {
      await guide.getByText(new RegExp(`Step ${index + 1} of 8`)).waitFor();
      assert.equal(new URL(page.url()).pathname, "/" + route);
      assert.equal(await page.locator('aside a[aria-current="page"]').count(), 1);
      assert.match(await guide.innerText(), /Synthetic · Read-only · Payments blocked/);
      await guide.getByText(role + " (you)", { exact: true }).waitFor();
      await main.waitFor();
      if (route === "home") assert.match(await main.innerText(), /3 staged/);
      if (route === "reconcile") {
        assert.match(await main.innerText(), /300 units overbilled/);
        assert.match(await main.innerText(), /Sample invoice · fixture values/);
        assert.equal(await page.locator("header [inert]").count(), 1);
        assert.equal(await main.locator("button").filter({ hasText: "Request review" }).isDisabled(), role !== "AP Operator");
        assert.equal(await main.locator("button").filter({ hasText: "Record decision" }).isDisabled(), role !== "Finance Controller");
      }
      if (route === "batch") {
        assert.equal(await main.locator('input[type="checkbox"]:checked').count(), 0);
        assert.equal(await main.locator('[aria-label="Select all verified"]').isDisabled(), role === "AP Operator");
        assert.match(await main.innerText(), /Needs fixing\s+4/);
        assert(await page.locator("header button").filter({ hasText: "Approve (" }).isDisabled());
      }
      if (route === "vendors") {
        assert.equal(await main.locator('[aria-label="Select vendor"]').inputValue(), "VEND-LK-204");
        assert.match(await main.innerText(), /61\.5/);
        assert.match(await main.innerText(), /73\.7%/);
        assert.match(await guide.innerText(), /precomputed/);
      }
      if (route === "analytics") assert.match(await main.innerText(), /7 samples · 0 uploads/);
      if (route === "reports") assert.match(await main.innerText(), /Invoice ledger \(7\)/i);
      if (route === "users") assert.match(await main.innerText(), /Sample directory/);
      if (route === "settings") assert.match(await guide.innerText(), /never calls Bedrock/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, route);
      const next = guide.getByRole("link", { name: index === tabs.length - 1 ? "Finish tour" : /^Next/ });
      const box = await next.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= width && box.y >= 0 && box.y + box.height <= height, route);
      await next.click();
    }
    await button("Start guided tour").waitFor();
    await page.getByRole("link", { name: /Understand vendor scoring/ }).click();
    await guide.getByRole("link", { name: "Back" }).click();
    await guide.getByText(/Step 3 of 8/).waitFor();
    await guide.getByRole("link", { name: "Exit tour" }).click();
    await button("Start guided tour").waitFor();
    assert.deepEqual(calls, [], "No queue, sales archive, model, storage or mutation requests");
    if (width === 375) await button("Open menu").click();
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await page.waitForURL("**/home");
    assert.equal(await scope.inputValue(), "LK-IN-06");
    assert.equal(await main.count(), 0);
    // Direct refresh must re-check the session but leave the normal queue unloaded.
    await page.goto("http://localhost:3000/reconcile?tour=platform&invoice=LK-INV-9000-ZH", { waitUntil: "networkidle" });
    await guide.getByText(/Step 2 of 8/).waitFor();
    assert(calls.length > 0 && calls.every(([method, path]) => method === "GET" && path === "/api/workspace/session"));
    page.off("request", observe);
    await page.keyboard.press("Escape");
    await button("Start guided tour").waitFor();
  });
}

for (const width of [1370, 375]) {
  test("review screens at " + width + "px", async (t) => {
    const { page, visit, button, visible } = await workspace(t);
    const height = width === 375 ? 812 : 896;
    await page.setViewportSize({ width, height });
    const routes = [
      "home", "demo", "reconcile", "batch", "analytics", "analytics?tab=evals",
      "analytics?tab=feeds", "analytics?tab=close", "settings", "users", "reports", "vendors",
    ];
    for (const route of routes) {
      await visit(route);
      if (route === "home" && width === 375) {
        await button("Open menu").click();
        await button("Close menu").click();
      }
      if (route === "demo") await button("Start guided tour").waitFor();
      if (route === "analytics?tab=evals") {
        await visible("18 / 18");
        await visible("11 / 11");
        await visible("Injection examples blocked · 24/24");
      }
      if (route === "settings") {
        await button("AI Models").click();
        await page.getByText("Marketplace access pending").waitFor();
      }
      if (route === "users") {
        await button("Roles (7)").click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      }
      if (route === "reports") {
        const period = page.getByLabel("Period", { exact: true });
        await period.selectOption("Q1 FY26");
        await page.getByText(/No queue records for these filters/).waitFor();
        await period.selectOption("Q4 FY26");
        await visible("Invoice ledger (36)");
        await button("Filters").click();
        assert.equal(await page.getByLabel("Entity", { exact: true }).locator("option").count(), 39);
        await page.keyboard.press("Escape");
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, route);
      assert.equal(await page.getByText("Saved results unavailable").count(), 0, route);
    }
  });
}

test("fresh CSV goes through FastAPI and stays blocked across reload", async (t) => {
  const { page, visit, button, visible } = await workspace(t);
  const id = "SYN-" + Date.now();
  const vendor = "Northstar Synthetic " + id.slice(-5);
  const csv = "vendor_name,invoice_no,currency,subtotal,tax_amount,total_amount,gstin\n" +
    `${vendor},${id},INR,1723.25,100,1900.75,09AABCK2219Q1Z1\n`;
  const buffer = Buffer.from(csv);
  await visit("reconcile");
  await button("Upload").click();
  if (await button("Local checks only").count()) await button("Local checks only").click();
  const dialog = page.getByRole("dialog");
  assert(await button("Check invoice").isDisabled());
  await dialog.locator("input[type=file]:not([multiple])").setInputFiles({ name: "fresh.csv", mimeType: "text/csv", buffer });
  const [response] = await Promise.all([
    page.waitForResponse(/api\/workspace\/preview$/), button("Check invoice").click(),
  ]);
  assert.equal(response.status(), 200);
  const data = await response.json();
  assert.equal(data.sha256, require("node:crypto").createHash("sha256").update(buffer).digest("hex"));
  assert.equal(data.invoices[0].computed_total, 1823.25);
  assert.equal(data.invoices[0].decision, "HOLD");
  assert.equal(data.live_bedrock, false);
  assert.equal(data.remote_writes, false);
  await visible(vendor + " · " + id);
  await visible("Total ₹1,900.75 · Calculated ₹1,823.25");
  const [confirmation] = await Promise.all([
    page.waitForResponse(/api\/workspace\/import$/), button("Add for review").click(),
  ]);
  assert.equal(confirmation.status(), 200);
  const result = await confirmation.json();
  assert.equal(result.persistence, "demo_session_memory");
  assert.equal(result.uploads[0].approval_eligible, false);
  await page.waitForURL("**/reconcile?invoice=UPL-*");
  await visible("Upload preview");
  await visible("Tax and subtotal differ from the invoice total");
  await visible(vendor + " · ₹1,900.75");
  assert.equal(await page.getByRole("link", { name: "Review in Batch" }).count(), 0);
  await page.reload();
  await visible(vendor + " · ₹1,900.75");
  await visit("batch");
  await button(/^Needs fixing\s*15/).click();
  await page.getByText(id, { exact: false }).first().waitFor();
  assert.equal(await page.getByRole("checkbox", { name: "Select invoice " + id }).count(), 0);
});

async function makeBundle(page, folder, nonce, received) {
  const common = { vendor: "Fictional Optics", po_number: "PO-" + nonce, sku: "FRAME-51" };
  const invoice = { ...common, invoice_no: "INV-" + nonce, currency: "INR", quantity: 8, subtotal: "800.00",
    tax_amount: "144.00", total_amount: "944.00", gstin: "09AABCK2219Q1Z1" };
  const source = await page.context().browser().newPage();
  const lines = Object.entries(invoice).map(([k, v]) => k.replaceAll("_", " ") + ": " + v).join("\n");
  await source.setContent('<pre style="padding:40px;font:24px/1.6 Arial">' + lines + "</pre>");
  await source.pdf({ path: folder + "/invoice.pdf", format: "A4" });
  await source.close();
  await fs.writeFile(folder + "/po.json", JSON.stringify({ ...common, quantity: 10, currency: "INR", total: 1180 }, null, 2));
  await fs.writeFile(folder + "/grn.csv", "vendor,po_number,sku,grn_number,quantity\n" +
    `${common.vendor},${common.po_number},${common.sku},GRN-${nonce},${received}\n`);
}

test("PDF, JSON PO and CSV receipt are matched as a folder and as a ZIP", async (t) => {
  const { page, visit, button, visible } = await workspace(t);
  const { execFileSync } = require("node:child_process");
  const parent = await fs.mkdtemp(require("node:os").tmpdir() + "/dzc-check-");
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  const nonce = Date.now().toString().slice(-8);
  await visit("reconcile");
  for (const [name, qty] of [["folder", 5], ["zip", 8]]) {
    const suffix = name.toUpperCase() + "-" + nonce;
    const directory = parent + "/" + name;
    await fs.mkdir(directory);
    await makeBundle(page, directory, suffix, qty);
    await button("Upload").click();
    if (await button("Local checks only").count()) await button("Local checks only").click();
    const dialog = page.getByRole("dialog");
    if (name === "folder") {
      await dialog.locator("input[multiple]").setInputFiles(directory);
      await visible("INVOICE · invoice.pdf");
    } else {
      execFileSync("python3", ["-m", "zipfile", "-c", parent + "/check.zip", directory]);
      await dialog.locator("input[type=file]:not([multiple])").setInputFiles(parent + "/check.zip");
    }
    const [preview] = await Promise.all([
      page.waitForResponse(/api\/workspace\/preview$/), button(name === "folder" ? "Check bundle" : "Check invoice").click(),
    ]);
    const payload = await preview.json();
    assert.equal(preview.status(), 200, JSON.stringify(payload.detail));
    const row = payload.invoices[0];
    assert.equal(row.invoice_no, "INV-" + suffix);
    assert.equal(row.bundle.sources.invoice.engine, "PDF text");
    assert.equal(row.bundle.sources.po.engine, "JSON parser");
    assert.equal(row.bundle.sources.grn.engine, "CSV parser");
    assert.equal(row.bundle.checks.length, 7);
    assert.equal(row.bundle.matched, qty === 8);
    assert.equal(row.decision, qty === 8 ? "ASK" : "HOLD");
    assert.equal(row.approval_eligible, false);
    await visible(qty === 8 ? "Supplied documents agree" : "Supplied documents differ");
    await visible(`10 ordered · ${qty} received · 8 billed`);
    if (qty === 5) await visible("Hold · 3 units above receipt");
    await button("Add for review").click();
    await visible("Upload preview");
    await page.getByRole("region", { name: "Invoice review" }).getByText("INV-" + suffix, { exact: true }).first().waitFor();
    await page.getByRole("tab", { name: "PO / GRN" }).click();
    await visible(`10 ordered · ${qty} received · 8 billed`);
    assert.equal(await page.getByRole("link", { name: "Review in Batch" }).count(), 0);
    if (process.env.DZC_TEST_OUTPUT) {
      const output = process.env.DZC_TEST_OUTPUT + "/Synthetic-" + name + "-" + nonce;
      await fs.cp(directory, output, { recursive: true });
      execFileSync("python3", ["-m", "zipfile", "-c", output + ".zip", directory]);
    }
  }
});

test("saved evaluations are files, guard is a fixture, expired sessions do not replay", async (t) => {
  let denied = 0;
  const { page, visit, button, visible } = await workspace(t, (response) => {
    if (response.url().endsWith("/api/bedrock/analyze") && response.status() === 401) {
      denied++;
      return true;
    }
    return false;
  });
  await visit("analytics?tab=evals");
  await visible("18 / 18");
  for (const [kind, name] of [["report", "latest_report.json"], ["pareto", "ocr_pareto_report.json"]]) {
    const result = await (await page.request.get("http://localhost:3000/api/evals/" + kind)).json();
    assert.equal(result.source, "saved_file");
    const raw = await fs.readFile(require("node:path").resolve(__dirname, "../../evals", name));
    assert.equal(result.sha256, require("node:crypto").createHash("sha256").update(raw).digest("hex"));
  }
  await button("Prompt injection").click();
  await visible("Local fixture · No model call");
  await page.request.post("http://localhost:3000/api/workspace/logout", { data: {} });
  await button("Bank account change").click();
  await page.getByText(/Your demo session ended/).waitFor();
  await button("Open workspace").click();
  await page.waitForURL("**/analytics?tab=evals");
  await visible("18 / 18");
  assert.equal(denied, 1);
  assert.equal(await page.getByText("Local fixture · No model call").count(), 0);
  const walkthrough = await (await page.request.get("http://localhost:3000/api/lenskart-demo")).json();
  assert.equal(walkthrough.dataset_source, "local");
  assert.equal(walkthrough.stats.quad_link_verified, true);
  assert.equal(walkthrough.stats.tieout_delta_inr, 0);
  assert.equal(walkthrough.stats.sales_rows_in_day, 2446);
  await visit("settings");
  await button("Integrations").click();
  await page.getByText(/No application IAM configuration/).waitFor();
});

test("indexed invoices share receipts, block overbilling and survive reload", async (t) => {
  const { page, visit, button, visible } = await workspace(t);
  const po = "PO-" + Date.now();
  const open = async () => {
    await visit("reconcile");
    await button("Upload").click();
    if (await button("Local checks only").count()) await button("Local checks only").click();
    await button("Match across invoices and receipts").click();
  };
  await open();
  const entity_id = await page.getByLabel("Reviewing entity").inputValue();
  async function submit(kind, suffix, quantity) {
    await page.getByLabel("Document role").selectOption(kind);
    const doc = { kind, entity_id, extraction: "structured", po_number: po, vendor_id: "V1", currency: "INR",
      document_id: suffix ? po + suffix : po, total_minor: kind === "grn" ? undefined : quantity * 123,
      lines: [{ line_id: "L", po_line_id: kind === "po" ? undefined : "L", sku: "FRAME", quantity,
        amount_minor: kind === "grn" ? undefined : quantity * 123 }] };
    await page.getByLabel("Structured document").setInputFiles({ name: kind + ".json",
      mimeType: "application/json", buffer: Buffer.from(JSON.stringify(doc)) });
    const [response] = await Promise.all([page.waitForResponse(/api\/workspace\/match$/),
      button(kind === "invoice" ? "Index and match invoice" : "Index supporting document").click()]);
    assert.equal(response.status(), 200);
    const data = await response.json();
    assert.equal(data.storage, "demo_sqlite");
    assert.equal(data.approval_enabled, false);
    return data;
  }
  await submit("po", "", 5);
  await submit("grn", "-G1", 2);
  assert.equal((await submit("invoice", "-I1", 4)).records[0].decision, "HOLD");
  await submit("grn", "-G2", 3);
  await visible("FRAME · L → PO L · 2 from " + po + "-G2/L");
  assert((await submit("invoice", "-I1", 4)).duplicate);
  assert.equal((await submit("invoice", "-I2", 1)).records[0].decision, "REVIEW");
  assert.equal((await submit("invoice", "-I3", 1)).records[0].decision, "HOLD");
  await open();
  await page.getByLabel("Filter by PO number").fill(po);
  await button("View index").click();
  await visible("L cumulative billing exceeds PO quantity.");
  await visible("FRAME · L → PO L · 1 from " + po + "-G2/L");
});

test("AP requests Controller review, corrected extraction is audited and cannot authorize payment", async (t) => {
  const { page, visit, button, visible } = await workspace(t);
  await button("Sign out").click();
  await page.locator("label").filter({ hasText: "AP Operator" }).click();
  await button("Open workspace").click();
  await page.waitForURL("**/home");
  await visit("reconcile");
  await button("Upload").click();
  if (await button("Local checks only").count()) await button("Local checks only").click();
  const id = "CASE-" + Date.now();
  const buffer = Buffer.from("vendor_name,invoice_no,currency,subtotal,tax_amount,total_amount\nSynthetic," + id + ",INR,125,0,135\n");
  await page.getByRole("dialog").locator("input[type=file]:not([multiple])").setInputFiles({ name: "case.csv", mimeType: "text/csv", buffer });
  await button("Check invoice").click();
  await button("Add for review").click();
  await page.waitForURL("**/reconcile?invoice=UPL-*");
  const url = page.url();
  await button("Request review").click();
  assert.equal(await button("Edit invoice total").count(), 0);
  assert(await button("Record decision").isDisabled());
  await page.getByLabel("Review comment").fill("Check printed amount " + id);
  await button("Submit request").click();
  await visible("Review requested");
  await button("Sign out").click();
  await page.locator("label").filter({ hasText: "Finance Controller" }).click();
  await button("Open workspace").click();
  await page.waitForURL("**/home");
  await page.goto(url);
  await button("Edit invoice total").click();
  assert(await button("Save correction").isDisabled());
  await page.getByLabel("Invoice total (INR)").fill("125");
  await page.getByLabel("Review comment").fill("Read printed amount again");
  await button("Save correction").click();
  await page.getByText(/Recalculated.*Totals agree/).waitFor();
  await page.reload();
  await page.getByText(/Original ₹135/).waitFor();
  await page.locator("summary").filter({hasText: "Case history"}).click();
  await visible("Read printed amount again");
  await visible("Check printed amount " + id);
  await button("Record decision").click();
  assert(await page.locator("option[value=proceed]").isDisabled());
  await page.getByLabel("Review comment").fill("Waiting for PO and receipt");
  await button("Save decision").click();
  await page.getByText(/Case history.*Kept on hold/).waitFor();
  assert(await button("Record decision").isDisabled());
  assert(await button("Review in Batch").isDisabled());
});
