import type { Metadata } from "next";
import { PatientPortal } from "@/components/PatientPortal";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Patient Portal — Clinic Voice OS (DocDrop)",
  description:
    "Self check-in, live OPD queue token, multilingual voice symptom intake, digital prescriptions, mother-tongue care guide, and UPI payment.",
};

export default function PatientPage() {
  return <PatientPortal />;
}
