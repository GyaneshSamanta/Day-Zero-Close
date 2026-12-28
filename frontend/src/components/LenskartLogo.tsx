"use client";

import React from "react";
import { cn } from "@/lib/format";

interface LenskartLogoProps {
  variant?: "dark" | "light";
  size?: "sm" | "md" | "lg";
  showSubtitle?: boolean;
  className?: string;
}

/**
 * Clean geometric vector mark capturing Lenskart's iconic twin-circle eyewear
 * silhouette and crisp lowercase wordmark.
 */
export function LenskartLogo({
  variant = "dark",
  size = "md",
  showSubtitle = false,
  className,
}: LenskartLogoProps) {
  const isLight = variant === "light";
  const fg = isLight ? "#FFFFFF" : "#000042";
  const accent = isLight ? "#72C7C0" : "#00BAC6";

  const iconW = size === "sm" ? 42 : size === "lg" ? 64 : 50;
  const iconH = size === "sm" ? 18 : size === "lg" ? 28 : 22;
  const textCls =
    size === "sm"
      ? "text-[17px]"
      : size === "lg"
        ? "text-[26px]"
        : "text-[20px]";

  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <svg
        width={iconW}
        height={iconH}
        viewBox="0 0 64 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Minimalist spectacles emblem */}
        <circle cx="16" cy="14" r="10.2" stroke={fg} strokeWidth="3.2" />
        <circle cx="48" cy="14" r="10.2" stroke={fg} strokeWidth="3.2" />
        <path
          d="M26.2 12.2C28.8 9.2 35.2 9.2 37.8 12.2"
          stroke={accent}
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <circle cx="16" cy="14" r="2.1" fill={accent} />
        <circle cx="48" cy="14" r="2.1" fill={accent} />
        <path d="M2 12.5H6" stroke={fg} strokeWidth="3" strokeLinecap="round" />
        <path d="M58 12.5H62" stroke={fg} strokeWidth="3" strokeLinecap="round" />
      </svg>
      <div className="flex flex-col leading-none">
        <span
          className={cn(
            "font-bold tracking-[-0.04em] lowercase",
            textCls,
            isLight ? "text-white" : "text-[#000042]"
          )}
        >
          lenskart
        </span>
        {showSubtitle && (
          <span
            className={cn(
              "mt-0.5 text-[9px] font-semibold uppercase tracking-[0.14em]",
              isLight ? "text-[#72C7C0]" : "text-[#0099A3]"
            )}
          >
            Day-Zero Close
          </span>
        )}
      </div>
    </div>
  );
}
