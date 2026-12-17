import "@fontsource-variable/inter";
import "@fontsource-variable/source-serif-4";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/instrument-serif/400.css";
import type { Metadata } from "next";
import "./styles.css";
import "./research.css";
import { QueryProvider } from "../components/QueryProvider";

export const metadata: Metadata = {
  title: "Folio Index — Search the written past",
  description:
    "A research workstation for discovering historical books and their full texts.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><QueryProvider>{children}</QueryProvider></body>
    </html>
  );
}
