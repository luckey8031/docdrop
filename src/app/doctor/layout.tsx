import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Doctor Clinical Dashboard & Priority Queue",
  description:
    "Review 30-second English clinical handover briefs, urgent red-flag alerts, and waiting patients in priority order.",
  alternates: { canonical: "/doctor" },
  robots: { index: false, follow: false },
};

export default function DoctorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
