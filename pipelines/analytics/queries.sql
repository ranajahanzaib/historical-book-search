-- Run from the generated analytics directory with DuckDB.
SELECT * FROM read_parquet('distributions.parquet')
WHERE metric IN ('split', 'publication_period', 'language')
ORDER BY metric, count DESC;

SELECT value AS subject, count(DISTINCT book_id) AS books
FROM read_parquet('book_subjects.parquet')
GROUP BY value ORDER BY books DESC, subject LIMIT 25;

SELECT split, count(*) AS passages, avg(segmentation_confidence) AS mean_confidence,
       count(*) FILTER (WHERE NOT offset_valid) AS invalid_offsets
FROM read_parquet('passages.parquet') GROUP BY split ORDER BY split;

SELECT text_sha256, count(*) AS occurrences, count(DISTINCT book_id) AS books
FROM read_parquet('passages.parquet')
GROUP BY text_sha256 HAVING count(DISTINCT book_id) > 1
ORDER BY occurrences DESC;
