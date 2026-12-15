#!/usr/bin/env python3
"""Verify source checksums and indexed passage offsets for the active corpus."""
import argparse

from citations import CitationError, CitationStore


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--id", help="Verify one passage instead of the complete index")
    args = parser.parse_args()
    store = None
    try:
        store = CitationStore()
        if args.id:
            citation = store.resolve(args.id)
            print(f"Verified {citation['passage']['id']} against its recorded source.")
            return
        count = 0
        books = set()
        for row in store.db.execute("SELECT id, book_id, split, text, start, end FROM passages ORDER BY split, book_id, start"):
            try:
                store.verify_row(row)
            except CitationError as exc:
                raise CitationError(exc.status, f"{row['id']}: {exc}") from exc
            books.add((row["split"], row["book_id"]))
            count += 1
        if not count:
            raise CitationError(409, "The index contains no passages.")
        print(f"Verified {count:,} passages across {len(books):,} books ({store.generation}).")
    except CitationError as exc:
        raise SystemExit(f"Citation verification failed: {exc}") from exc
    finally:
        if store:
            store.close()


if __name__ == "__main__":
    main()
