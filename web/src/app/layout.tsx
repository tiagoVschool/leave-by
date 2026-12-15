import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// The name avoids MBTA/MassDOT marks, as the data license requires.
export const metadata: Metadata = {
  title: "Leave By",
  description: "When to be at the subway station so you make it to class on time, based on years of real train data.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">
        {children}
        {/* Vercel Web Analytics: anonymous visitor and page-view counts, no cookies.
            Sends nothing in development or until it's enabled for the project in Vercel. */}
        <Analytics />
      </body>
    </html>
  );
}
