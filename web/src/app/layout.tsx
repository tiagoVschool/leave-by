import type { Metadata } from "next";
import { Geist } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// "Campus Trip Times" is a working title; the final name must not use MBTA marks.
export const metadata: Metadata = {
  title: "Campus Trip Times",
  description: "When to be at the subway station so you make it to class on time, based on years of real train data.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
