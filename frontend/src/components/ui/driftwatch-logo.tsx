import React from "react";
import { cn } from "@/lib/utils";

export function DriftWatchMark({
  className,
  size = 24,
  ...props
}: React.SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      aria-hidden="true"
      {...props}
    >
      {/* Left solid quadrant arcs */}
      <path
        d="M 28.0 9.3 A 23 23 0 0 0 10.4 24.1"
        stroke="currentColor"
        strokeWidth="3.8"
        strokeLinecap="butt"
      />
      <path
        d="M 10.4 39.9 A 23 23 0 0 0 28.0 54.7"
        stroke="currentColor"
        strokeWidth="3.8"
        strokeLinecap="butt"
      />

      {/* Right muted radar/drift arcs */}
      <path
        d="M 36.0 9.3 A 23 23 0 0 1 53.6 24.1"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="3.8"
        strokeLinecap="butt"
      />
      <path
        d="M 35.0 17.8 A 14.5 14.5 0 0 1 45.2 26.1"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="3.8"
        strokeLinecap="butt"
      />
      <path
        d="M 36.0 54.7 A 23 23 0 0 0 53.6 39.9"
        stroke="currentColor"
        strokeOpacity="0.48"
        strokeWidth="3.8"
        strokeLinecap="butt"
      />

      {/* Horizontal drift axis and three nodes */}
      <line
        x1="9"
        y1="32"
        x2="55"
        y2="32"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <circle cx="9" cy="32" r="4.8" fill="currentColor" />
      <circle cx="32" cy="32" r="5.6" fill="currentColor" />
      <circle cx="55" cy="32" r="4.8" fill="currentColor" />
    </svg>
  );
}

export function DriftWatchLogo({
  className,
  markSize = 24,
  textClassName,
}: {
  className?: string;
  markSize?: number;
  textClassName?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <DriftWatchMark size={markSize} />
      <span
        className={cn(
          "font-sans font-medium tracking-tight text-current",
          textClassName
        )}
      >
        DriftWatch
      </span>
    </span>
  );
}
