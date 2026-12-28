// Separate opt-in smoke test. Sends exactly one hardcoded synthetic invoice to Bedrock.
// Uses an isolated Brave session and never reads a tester-supplied document.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { chromium } = require("playwright");
if (process.argv[2] !== "--synthetic-bedrock") throw Error("Explicit --synthetic-bedrock opt-in required.");
const synthetic = Buffer.from(
  "invoice_no,vendor_name,vendor_id,currency,po_number,po_line_id,sku,units,subtotal,tax_amount,total_amount\n" +
  "INV-73192-D,Cedar Test Optics,V-104,INR,PO-73192,L1,FRAME-08,1,250.00,0.00,333.00\n"
);
async function check() {
  const browser = await chromium.launch({executablePath: process.env.DZC_BRAVE_PATH ||
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"});
  try {
    const page = await browser.newPage();
    const button = (name) => page.getByRole("button", {name, exact:true});
    await page.goto("http://localhost:3000/");
    await button("Open workspace").click();
    await page.waitForURL("**/home");
    await page.goto("http://localhost:3000/reconcile", {waitUntil:"networkidle"});
    await button("Upload").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reviewing entity").selectOption("LK-IN-01");
    await dialog.getByLabel("Synthetic invoice for Bedrock").setInputFiles({
      name: "synthetic-D.csv", mimeType: "text/csv", buffer: synthetic,
    });
    assert(await button("Extract with Bedrock").isDisabled());
    await dialog.getByRole("checkbox").check();
    const [response] = await Promise.all([
      page.waitForResponse(/api\/workspace\/extract$/), button("Extract with Bedrock").click(),
    ]);
    assert.equal(response.status(), 200);
    const body = await response.json();
    assert.equal(body.mode, "bedrock_fields");
    assert.equal(body.live_bedrock, true);
    const item = body.invoices[0];
    assert.equal(item.sha256, createHash("sha256").update(synthetic).digest("hex"));
    assert.equal(item.invoice_no, "INV-73192-D");
    assert.equal(item.extraction.model, "us.amazon.nova-micro-v1:0");
    assert.equal(item.total_amount, 333);
    assert.equal(item.computed_total, 250);
    assert.equal(item.mismatch, true);
    assert.equal(item.decision, "HOLD");
    assert.equal(item.approval_eligible, false);
    await button("Add for review").click();
    await page.waitForURL("**/reconcile?invoice=UPL-*");
    await page.reload({waitUntil:"networkidle"});
    const evidence = page.getByRole("region", { name:"Live extraction evidence" });
    await evidence.getByText(new RegExp(item.extraction.reference)).waitFor();
    assert(await button("Review in Batch").isDisabled());
    console.log(JSON.stringify({ browser:"Brave", synthetic:true, invoice:item.invoice_no,
      sha256:item.sha256, printed:item.total_amount, calculated:item.computed_total,
      decision:item.decision, approval_eligible:item.approval_eligible, receipt:item.extraction }, null, 2));
  } finally {
    await browser.close();
  }
}
check().catch((err) => { console.error(err.message.slice(0,300)); process.exitCode = 1; });
