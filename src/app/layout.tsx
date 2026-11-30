import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-mono",
  display: "swap",
});

const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") || "https://docdrop-bay.vercel.app";
const GA_ID = process.env.NEXT_PUBLIC_GA_ID?.trim();
const GSC_VERIFICATION = process.env.NEXT_PUBLIC_GSC_VERIFICATION?.trim();

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "DocDrop — SwasthyaFlow Clinic Voice OS",
    template: "%s | SwasthyaFlow DocDrop",
  },
  description:
    "Multilingual AI clinical voice intake, appointment pre-booking, 30-second doctor briefs, and FEFO pharmacy control built for modern Indian outpatient clinics.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    type: "website",
    siteName: "SwasthyaFlow DocDrop",
    title: "DocDrop — SwasthyaFlow Clinic Voice OS",
    description:
      "Multilingual AI clinical voice intake, appointment pre-booking, and structured English doctor handover briefs.",
    url: SITE_URL,
    images: [
      {
        url: "/og-banner.webp",
        width: 1200,
        height: 630,
        alt: "SwasthyaFlow DocDrop Clinic Voice OS Banner",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "DocDrop — SwasthyaFlow Clinic Voice OS",
    description:
      "Multilingual AI clinical voice intake, pre-booking, and structured doctor handover briefs.",
    images: ["/og-banner.webp"],
  },
  ...(GSC_VERIFICATION
    ? { verification: { google: GSC_VERIFICATION } }
    : {}),
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const ORGANIZATION_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "MedicalClinic",
  name: "SwasthyaFlow — DocDrop Clinic Voice OS",
  url: SITE_URL,
  logo: `${SITE_URL}/og-banner.webp`,
  description:
    "Outpatient clinic operating system with multilingual AI voice intake, pre-booking, deterministic safety guardrails, and pharmacy FEFO control.",
  medicalSpecialty: "PrimaryCare",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`}>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_SCHEMA) }}
        />
        {!GSC_VERIFICATION ? (
          <meta
            name="google-site-verification"
            content="configure-via-NEXT_PUBLIC_GSC_VERIFICATION"
          />
        ) : null}
      </head>
      <body className="min-h-screen font-sans text-[#243415] antialiased selection:bg-[#C2D0B1]/50 selection:text-[#243415]">
        {children}
        {GA_ID ? (
          <>
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`}
              strategy="afterInteractive"
            />
            <Script id="ga4-init" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', '${GA_ID}');`}
            </Script>
          </>
        ) : null}
      </body>
    </html>
  );
}
