import { Award, BarChart3, FileBarChart2, FileCheck2, Home, Layers, Settings, Users } from "lucide-react";

export const tourVendorId = "VEND-LK-204";

// The sidebar and the guided walk use the same tabs. Only these local routes can enter the tour.
export const tourSteps = [
  {
    group: "Work", href: "/home", label: "Home", icon: Home,
    title: "Prioritize the queue",
    why: "A staged invoice has passed the checks. A hold signals a conflict. A request for information means evidence is missing.",
    ap: "Start with holds and missing receipts. Follow one invoice into review.",
    finance: "Check the value on hold before reviewing the staged batch.",
  },
  {
    group: "Work", href: "/reconcile", label: "Invoice Reco", icon: FileCheck2,
    title: "Catch a split overbill",
    why: "Compare invoices to the purchase order (PO) and goods receipts (GRNs). Three invoices bill 10,300 units against 10,000 received. The extra 300 put this invoice on hold.",
    ap: "Check Fields and the linked receipts, then request review. These fields are synthetic.",
    finance: "Check the evidence. Only a Controller can correct amounts and record a decision with comments. The original stays on file.",
  },
  {
    group: "Work", href: "/batch", label: "Batch Approve", icon: Layers,
    title: "Separate ready invoices from exceptions",
    why: "Ready requires a verified sample, a receipt, a positive amount and a passing guard check. The overbill stays in Needs fixing. Approved records simulated sign-offs only.",
    ap: "Check the list and take exceptions back to Invoice Reco. AP has view-only access here.",
    finance: "Review the selected invoices and total before simulated sign-off. Uploads and reviewed cases stay blocked.",
  },
  {
    group: "Insights", href: "/vendors", label: "Vendors", icon: Award,
    title: "Understand vendor scoring",
    why: "Al-Noor’s sample score fell from 81.2 to 61.5. The score and tier are precomputed. The indicators highlight a three-way match rate below 90%, tax accuracy below 95% or more than one issue.",
    ap: "Investigate the six issues here, four price flags and two duplicate or fraud flags.",
    finance: "Compare the quarterly trend to the group average. A score helps prioritize follow-up and never clears an invoice.",
  },
  {
    group: "Insights", href: "/analytics", label: "Analytics", icon: BarChart3,
    title: "Find recurring exceptions",
    why: "AP operations groups the same queue by decision and cause. A concentration of missing receipts points to a process problem. Saved AI evaluations describe earlier tests.",
    ap: "Look for repeated exceptions and trace them back to the affected invoices.",
    finance: "Compare blocked and staged work before group close. Saved benchmarks do not prove live model access.",
  },
  {
    group: "Insights", href: "/reports", label: "Reports", icon: FileBarChart2,
    title: "Reconcile the close report",
    why: "The period, entity, vendor and status filters determine which invoices appear in the ledger. Check the rows behind the totals before sharing a report.",
    ap: "Trace each open item to its invoice number and check its status.",
    finance: "Verify the period and scope before exporting a PDF or DOCX outside the tour.",
  },
  {
    group: "System", href: "/users", label: "Users", icon: Users,
    title: "Separate review from sign-off",
    why: "The sample directory shows who can work on each entity. Changes here are local simulations. They cannot invite real users or grant access.",
    ap: "Identify the reviewer for your entity. Requesting review keeps the payment blocked.",
    finance: "Check who can review, correct and sign off. Only a Controller can simulate batch approval in this demo.",
  },
  {
    group: "System", href: "/settings", label: "Settings", icon: Settings,
    title: "Check what is connected",
    why: "Controls are local drafts. Integrations shows connection evidence. This tour never calls Bedrock, reads S3, contacts an ERP or sends a payment.",
    ap: "Check the source in Fields. Live extraction requires an explicit request and a successful model response.",
    finance: "Verify service access separately. A saved model result or a configured bucket alone cannot verify a live read.",
  },
];

export type TourStep = (typeof tourSteps)[number];

export function tourHref(step: TourStep) {
  return step.href + "?tour=platform" + (step.href === "/reconcile" ? "&invoice=LK-INV-9000-ZH" : "");
}
