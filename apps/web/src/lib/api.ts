export async function getJSON<T extends object>(
  path: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, { signal });
  const body = (await response.json()) as T | { error?: string };
  if (!response.ok)
    throw new Error(
      "error" in body && body.error
        ? body.error
        : `Request failed (${response.status}).`,
    );
  return body as T;
}

export type BookRecord = {
  book_id: string;
  title: string;
  publication_date: number | null;
  split: string;
  authors?: string[];
  source_characters: number;
  passage_count?: number;
};
export type BookList = {
  results: BookRecord[];
  total: number;
  next_cursor?: string;
};
