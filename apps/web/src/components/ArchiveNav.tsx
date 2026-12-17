import Link from "next/link";
import { ResearchMenu } from "./ResearchMenu";
import { BookOpen } from "lucide-react";
export function ArchiveNav({ active }: { active?: string }) {
  return (
    <header className="topbar">
      <Link className="brand" href="/">
        <span className="brand-mark">
          <BookOpen size={18} />
        </span>
        <span>
          FOLIO <b>INDEX</b>
        </span>
      </Link>
      <nav className="topnav" aria-label="Main navigation">
        {[
          ["/search", "Search"],
          ["/library", "Library"],
          ["/advanced", "Advanced"],
        ].map(([href, label]) => (
          <Link
            key={href}
            className={active === href ? "nav-active" : ""}
            href={href}
          >
            {label}
          </Link>
        ))}
        <ResearchMenu/>
      </nav>
      <span className="corpus-pill">
        <i /> PG-19 · full-text archive
      </span>
    </header>
  );
}
