import type { GroupEntity, InvoiceRecord, VendorScorecard } from "@/types";
import { formatINR } from "./format";

export interface ReportPayload {
  title: string;
  period: string;
  vendorFilter: string;
  entityFilter: string;
  statusFilter: string;
  generatedAt: string;
  approverName: string;
  invoices: InvoiceRecord[];
  vendors: VendorScorecard[];
  entities: GroupEntity[];
  icLocked: boolean;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The PDF standard font lacks INR and Indic/CJK glyphs. Use the English
// display name in the PDF and preserve the complete source strings in DOCX.
function pdfLabel(text: string, fallback: string) {
  const value = text.replaceAll("₹", "INR ").replace(/\s*\([^()]*[^\x00-\x7F][^()]*\)/g, "").trim();
  return value && /^[\x20-\x7E]+$/.test(value) ? value : fallback;
}

function pdfAmount(value: number, compact = false) {
  return formatINR(value, compact).replace("₹", "INR ");
}

export async function exportReportPDF(payload: ReportPayload) {
  const { default: jsPDF } = await import("jspdf");
  const { default: autoTable } = await import("jspdf-autotable");

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Lenskart navy header band
  doc.setFillColor(0, 0, 66);
  doc.rect(0, 0, pageWidth, 30, "F");
  doc.setFillColor(0, 186, 198);
  doc.rect(0, 30, pageWidth, 2, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text("lenskart  |  Day-Zero Close Report  /  Demo", 14, 15);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(
    doc.splitTextToSize(`${payload.period}  |  ${pdfLabel(payload.vendorFilter, "Selected vendor")}  |  ${pdfLabel(payload.entityFilter, "Selected entity")}`, pageWidth - 28),
    14,
    23
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(8.5);
  doc.text(
    `Generated: ${payload.generatedAt}   |   Filter: ${payload.statusFilter}   |   Prepared for: ${payload.approverName}`,
    14,
    40
  );

  const totalAmt = payload.invoices.reduce((a, i) => a + i.inr_equivalent, 0);
  const released = payload.invoices.filter((i) => i.decision === "PAYMENT_RELEASED");
  const ready = payload.invoices.filter((i) => i.decision === "READY_FOR_PAYMENT");
  const holds = payload.invoices.filter((i) => i.decision === "HOLD");
  const asks = payload.invoices.filter((i) => i.decision === "ASK");

  autoTable(doc, {
    startY: 46,
    head: [["KPI Metric", "Value", "Status / Control"]],
    body: [
      ["Total Invoices in Scope", `${payload.invoices.length}`, `${pdfAmount(totalAmt, true)} total value`],
      ["Ready for Payment (HITL Staged)", `${ready.length}`, "Simulated approval requires a controller"],
      ["Approved in demo", `${released.length}`, `${pdfAmount(released.reduce((a, i) => a + i.inr_equivalent, 0), true)} approved`],
      ["Blocked Exceptions (HOLD)", `${holds.length}`, `${pdfAmount(holds.reduce((a, i) => a + i.inr_equivalent, 0), true)} on hold`],
      ["Pending Clarification (ASK)", `${asks.length}`, "Awaiting GRN / legible copy"],
      ["38-Entity Group Close", payload.icLocked ? "LOCKED" : "IN REVIEW", "Illustrative group close"],
    ],
    headStyles: { fillColor: [0, 0, 66], textColor: 255, fontSize: 9 },
    styles: { fontSize: 8.5, cellPadding: 3 },
    alternateRowStyles: { fillColor: [245, 247, 251] },
  });

  const yAfterKpi = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 66);
  doc.text("Reference vendor scores", 14, yAfterKpi);

  autoTable(doc, {
    startY: yAfterKpi + 3,
    head: [["Vendor", "Tier", "Score", "3-Way %", "Tax %", "Flags", "Issues"]],
    body: payload.vendors.map((v) => [
      pdfLabel(v.vendor_name, v.vendor_id),
      v.tier,
      v.performance_score.toFixed(1),
      `${v.three_way_match_pct.toFixed(1)}%`,
      `${v.tax_compliance_pct.toFixed(1)}%`,
      `${v.duplicate_fraud_count + v.price_variance_count}`,
      pdfLabel(v.issue_summary, "See DOCX for full vendor name"),
    ]),
    headStyles: { fillColor: [0, 128, 138], textColor: 255, fontSize: 8 },
    styles: { fontSize: 7.5, cellPadding: 2.5 },
  });

  const yAfterVendors = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 66);
  doc.text("Invoice reconciliation ledger", 14, yAfterVendors);

  autoTable(doc, {
    startY: yAfterVendors + 3,
    head: [["Invoice #", "Vendor", "Entity", "INR Value", "Decision", "Category"]],
    body: payload.invoices.map((inv) => [
      pdfLabel(inv.invoice_number, "See DOCX"),
      pdfLabel(inv.vendor_name, "See DOCX"),
      inv.entity_id,
      pdfAmount(inv.inr_equivalent),
      inv.decision === "PAYMENT_RELEASED" ? "Demo approval" : inv.decision.replaceAll("_", " "),
      inv.invoice_id.startsWith("LK-REAL-") && inv.category === "QTY_ABOVE_GRN" ? "Returned sale" : inv.category.replaceAll("_", " "),
    ]),
    headStyles: { fillColor: [0, 0, 66], textColor: 255, fontSize: 8 },
    styles: { fontSize: 7.2, cellPadding: 2.2 },
    rowPageBreak: "avoid",
    margin: { bottom: 22 },
  });

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(203, 213, 225);
    doc.line(14, 280, pageWidth - 14, 280);
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text("Local simulation  |  No funds transferred or journals posted.", 14, 286);
    doc.text(`${page} / ${pages}`, pageWidth - 14, 286, { align: "right" });
  }

  const safePeriod = payload.period.replace(/\s+/g, "_");
  doc.save(`Lenskart_DayZeroClose_${safePeriod}.pdf`);
}

export async function exportReportDOCX(payload: ReportPayload) {
  const {
    Document,
    Packer,
    Paragraph,
    Table,
    TableRow,
    TableCell,
    TextRun,
    HeadingLevel,
    WidthType,
    BorderStyle,
    ShadingType,
  } = await import("docx");

  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
    left: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
    right: { style: BorderStyle.SINGLE, size: 1, color: "CBD5E1" },
  };

  const makeCell = (text: string, header = false) =>
    new TableCell({
      borders: cellBorder,
      shading: header ? { type: ShadingType.CLEAR, fill: "000042" } : undefined,
      children: [
        new Paragraph({
          children: [
            new TextRun({
              text,
              bold: header,
              size: header ? 18 : 17,
              color: header ? "FFFFFF" : "0F172A",
            }),
          ],
        }),
      ],
    });

  const released = payload.invoices.filter((i) => i.decision === "PAYMENT_RELEASED");
  const ready = payload.invoices.filter((i) => i.decision === "READY_FOR_PAYMENT");
  const holds = payload.invoices.filter((i) => i.decision === "HOLD");
  const asks = payload.invoices.filter((i) => i.decision === "ASK");

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.TITLE,
            children: [
              new TextRun({
                text: "Lenskart — Day-Zero Close Quarterly Report · Demo",
                bold: true,
                color: "000042",
                size: 34,
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: `Period: ${payload.period}   |   Vendor: ${payload.vendorFilter}   |   Entity: ${payload.entityFilter}   |   Generated: ${payload.generatedAt}`,
                color: "475569",
                size: 19,
              }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 120, after: 100 },
            children: [new TextRun({ text: "1. Executive Summary", color: "000042", bold: true })],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({ tableHeader: true, children: [makeCell("Metric", true), makeCell("Count", true), makeCell("Control Note", true)] }),
              new TableRow({ children: [makeCell("Total Invoices in Scope"), makeCell(String(payload.invoices.length)), makeCell("Filtered demo queue")] }),
              new TableRow({ children: [makeCell("Ready for Payment (Staged)"), makeCell(String(ready.length)), makeCell("Manual approval only")] }),
              new TableRow({ children: [makeCell("Approved in demo"), makeCell(String(released.length)), makeCell(formatINR(released.reduce((a, i) => a + i.inr_equivalent, 0), true))] }),
              new TableRow({ children: [makeCell("Blocked Exceptions (HOLD)"), makeCell(String(holds.length)), makeCell(formatINR(holds.reduce((a, i) => a + i.inr_equivalent, 0), true) + " on hold")] }),
              new TableRow({ children: [makeCell("Clarifications (ASK)"), makeCell(String(asks.length)), makeCell("Pending GRN / vendor confirmation")] }),
              new TableRow({ children: [makeCell("Group Close Status"), makeCell(payload.icLocked ? "LOCKED" : "IN REVIEW"), makeCell("Illustrative group close")] }),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 100 },
            children: [new TextRun({ text: "2. Reference vendor scores", color: "000042", bold: true })],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell("Vendor", true),
                  makeCell("Tier", true),
                  makeCell("Score", true),
                  makeCell("3-Way %", true),
                  makeCell("Tax %", true),
                ],
              }),
              ...payload.vendors.map(
                (v) =>
                  new TableRow({
                    cantSplit: true,
                    children: [
                      makeCell(v.vendor_name),
                      makeCell(v.tier),
                      makeCell(v.performance_score.toFixed(1)),
                      makeCell(`${v.three_way_match_pct.toFixed(1)}%`),
                      makeCell(`${v.tax_compliance_pct.toFixed(1)}%`),
                    ],
                  })
              ),
            ],
          }),
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 100 },
            children: [new TextRun({ text: "3. Invoice reconciliation ledger", color: "000042", bold: true })],
          }),
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: `Prepared by ${payload.approverName}. Local simulation. No funds transferred or journals posted.`,
                size: 19,
                color: "334155",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  makeCell("Invoice #", true),
                  makeCell("Vendor", true),
                  makeCell("Amount (INR)", true),
                  makeCell("Status", true),
                  makeCell("Category", true),
                ],
              }),
              ...payload.invoices.map(
                (inv) =>
                  new TableRow({
                    cantSplit: true,
                    children: [
                      makeCell(inv.invoice_number),
                      makeCell(inv.vendor_name),
                      makeCell(formatINR(inv.inr_equivalent)),
                      makeCell(inv.decision === "PAYMENT_RELEASED" ? "Demo approval" : inv.decision.replaceAll("_", " ")),
                      makeCell(inv.invoice_id.startsWith("LK-REAL-") && inv.category === "QTY_ABOVE_GRN" ? "Returned sale" : inv.category.replaceAll("_", " ")),
                    ],
                  })
              ),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const safePeriod = payload.period.replace(/\s+/g, "_");
  downloadBlob(blob, `Lenskart_DayZeroClose_${safePeriod}.docx`);
}
