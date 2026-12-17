import Link from "next/link";
const links = [
  ["authors", "Authors"],
  ["subjects", "Subjects"],
  ["timeline", "Timeline"],
  ["similar", "Similar passages"],
  ["collections", "Collections"],
  ["compare", "Compare retrieval"],
  ["corpus", "Corpus"],
  ["system", "System status"],
  ["methodology", "Methodology"],
  ["about", "About"],
];
export function ResearchMenu() {
  return (
    <details className="research-menu">
      <summary>Research</summary>
      <div>
        <span className="mobile-archive-links">
          <Link href="/search">Archive search</Link>
          <Link href="/library">Library</Link>
          <Link href="/advanced">Advanced search</Link>
        </span>
        {links.map(([path, label]) => (
          <Link key={path} href={"/" + path}>
            {label}
          </Link>
        ))}
      </div>
    </details>
  );
}
