/**
 * The root layout: every page of the team app, signed in or not.
 *
 * Every page renders on request (`force-dynamic`): each carries a fresh
 * content security policy nonce, and every page but the login page is
 * per-user anyway.
 */
import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { BackGuard } from "../components/back-guard.tsx";

import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { default: "Solise Studio", template: "%s · Solise Studio" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        <BackGuard />
        {children}
      </body>
    </html>
  );
}
