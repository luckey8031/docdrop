"use client";

import React from "react";
import Link from "next/link";
import { LogOut } from "lucide-react";

export interface PortalStep {
  label: string;
  active?: boolean;
  done?: boolean;
  href?: string;
}

export interface PortalShellProps {
  roleLabel: string;
  clinicName?: string;
  steps?: PortalStep[];
  backHref?: string;
  backLabel?: string;
  bottomAction?: React.ReactNode;
  children: React.ReactNode;
}

export function DocDropLogo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4 11C8.5 7 14.5 7 18.5 11C22.5 15 26 14 28 11"
        stroke="#1A4126"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M4 17C8.5 13 14.5 13 18.5 17C22.5 21 26 20 28 17"
        stroke="#4D7F2B"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M4 23C8.5 19 14.5 19 18.5 23C22.5 27 26 26 28 23"
        stroke="#1A4126"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PortalShell({
  roleLabel,
  clinicName = "CareClinic Polyclinic",
  steps,
  backHref,
  backLabel = "Back",
  bottomAction,
  children,
}: PortalShellProps) {
  const handleLogout = async () => {
    await fetch("/api/auth/session", { method: "DELETE" });
    window.location.href = "/";
  };

  return (
    <div className="min-h-screen flex flex-col text-[#243415]">
      {/* Minimal Top Bar: Clinic Name + Role + Logout */}
      <header className="no-print sticky top-0 z-30 border-b border-[#243415]/12 bg-[#FCF8E5]/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-[#243415] hover:opacity-80"
            >
              <DocDropLogo className="h-7 w-7" />
              <span className="text-lg font-normal tracking-tight">
                DocDrop
              </span>
            </Link>
            <span className="hidden text-[#243415]/25 sm:inline">/</span>
            <span className="hidden text-xs font-medium text-[#5A6B4F] sm:inline">
              {clinicName}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full border border-[#243415]/15 bg-[#FEFBF0]/80 px-3 py-1 text-[11px] font-medium uppercase tracking-[0.12em] text-[#243415]">
              {roleLabel}
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#5A6B4F] hover:bg-[#243415]/5 hover:text-[#243415]"
              aria-label="Sign out"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          </div>
        </div>

        {/* Optional Step Indicator Bar */}
        {steps && steps.length > 0 ? (
          <div className="border-t border-[#243415]/10 bg-[#FEFBF0]/60">
            <div className="mx-auto flex max-w-4xl items-center gap-2 overflow-x-auto px-4 py-2.5 sm:px-6">
              {steps.map((step, idx) => {
                const content = (
                  <span
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs transition-colors ${
                      step.active
                        ? "bg-[#243B27] font-medium text-[#EDF4EC]"
                        : step.done
                        ? "bg-[#E8F4E2] font-medium text-[#1D4225]"
                        : "text-[#5A6B4F]"
                    }`}
                  >
                    <span className="font-mono text-[11px] opacity-80">
                      {idx + 1}
                    </span>
                    <span>{step.label}</span>
                  </span>
                );
                return step.href ? (
                  <Link key={step.label} href={step.href}>
                    {content}
                  </Link>
                ) : (
                  <React.Fragment key={step.label}>{content}</React.Fragment>
                );
              })}
            </div>
          </div>
        ) : null}
      </header>

      {/* Single-Column Clutter-Free Content */}
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 pb-28">
        {backHref ? (
          <div className="no-print mb-4">
            <Link
              href={backHref}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#5A6B4F] hover:text-[#243415]"
            >
              <span>← {backLabel}</span>
            </Link>
          </div>
        ) : null}
        {children}
      </main>

      {/* Sticky Bottom Action Bar for the Step's Primary Button */}
      {bottomAction ? (
        <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-[#243415]/12 bg-[#FCF8E5]/90 backdrop-blur-md">
          <div className="mx-auto flex max-w-4xl items-center justify-end gap-3 px-4 py-3.5 sm:px-6">
            {bottomAction}
          </div>
        </div>
      ) : null}
    </div>
  );
}
