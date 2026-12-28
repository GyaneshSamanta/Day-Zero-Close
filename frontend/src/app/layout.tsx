import { headers } from "next/headers";
import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { AppProvider } from "@/components/AppProvider";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Lenskart · Day-Zero Close — Invoice Reco & Vendor Scoring",
  description:
    "Standalone AP Reconciliation, Vendor Scoring, and 38-Entity Group Close Platform with Mandatory HITL Payment Release.",
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const host = (await headers()).get("host") || "";
  const hosted = process.env.DZC_HOSTED === "true" || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return (
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans antialiased">
        <AppProvider hosted={hosted}>{children}</AppProvider>
      </body>
    </html>
  );
}
