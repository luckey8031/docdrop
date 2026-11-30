"use client";

import React from "react";
import { PortalShell } from "@/components/PortalShell";
import { VoiceIntakeCall } from "@/components/VoiceIntakeCall";
import { Breadcrumbs } from "@/components/Breadcrumbs";

export default function StandaloneVoiceCallPage() {
  return (
    <PortalShell roleLabel="AI Voice Intake" backHref="/" backLabel="Home">
      <div className="space-y-4">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "AI Voice Call", href: "/call" },
          ]}
        />
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#5A6B4F]">
            MULTILINGUAL AUTO-LOCKED TRIAGE CALL
          </p>
          <h1 className="mt-1 text-3xl font-light tracking-[-0.03em]">
            Automated Clinical Voice Intake
          </h1>
        </div>

        <VoiceIntakeCall mode="standalone" />
      </div>
    </PortalShell>
  );
}
