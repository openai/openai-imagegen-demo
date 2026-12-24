import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import type { Metadata } from "next";
import { PendingRequestProvider } from "@/components/photobooth/pending-request";
import { APP_NAME } from "@/lib/constants";
import "./globals.css";

export const metadata: Metadata = {
  title: APP_NAME,
  description:
    "Capture or upload a photo, apply multiple imagegen styles, and stream results in real time.",
  icons: {
    icon: "/icon.png",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // Browser extensions can add attributes to <html> before React hydrates.
    <html lang="en" className="h-full" suppressHydrationWarning>
      <body
        className={`${GeistSans.variable} ${GeistMono.variable} antialiased h-full bg-background text-foreground`}
      >
        <PendingRequestProvider>{children}</PendingRequestProvider>
      </body>
    </html>
  );
}
