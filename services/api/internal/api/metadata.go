package api

import (
	"context"
	"database/sql"
	"errors"
)

func rowsAsMaps(rows *sql.Rows) ([]map[string]any, error) {
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for rows.Next() {
		values := make([]any, len(cols))
		ptr := make([]any, len(cols))
		for i := range values {
			ptr[i] = &values[i]
		}
		if err := rows.Scan(ptr...); err != nil {
			return nil, err
		}
		row := map[string]any{}
		for i, v := range values {
			if b, ok := v.([]byte); ok {
				v = string(b)
			}
			row[cols[i]] = v
		}
		out = append(out, row)
	}
	return out, rows.Err()
}
func queryMaps(ctx context.Context, db *sql.DB, query string, args ...any) ([]map[string]any, error) {
	if db == nil {
		return nil, fail(503, "Metadata store is unavailable.")
	}
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fail(503, "Metadata store is unavailable.")
	}
	result, err := rowsAsMaps(rows)
	if err != nil {
		return nil, fail(503, "Metadata store is unavailable.")
	}
	return result, nil
}
func (s *Store) snapshot(ctx context.Context, requested string) (string, error) {
	if requested != "" && !hex64.MatchString(requested) {
		return "", fail(400, "Invalid snapshot identifier.")
	}
	if s.MetadataDB == nil {
		return "", fail(503, "Metadata store is unavailable.")
	}
	var id string
	err := s.MetadataDB.QueryRowContext(ctx, `SELECT s.id FROM dataset_snapshots s JOIN ingestion_runs r ON r.id=s.id AND r.status='complete'
	WHERE s.corpus_generation=? AND (?='' OR s.id=?) ORDER BY s.ingested_at DESC,s.id DESC LIMIT 1`, s.Corpus.Generation, requested, requested).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fail(404, "No matching metadata snapshot is available.")
	}
	if err != nil {
		return "", fail(503, "Metadata store is unavailable.")
	}
	return id, nil
}
func (s *Store) Metadata(ctx context.Context, id, requested string) (any, error) {
	if !bookID.MatchString(id) {
		return nil, fail(400, "Invalid book identifier.")
	}
	snap, err := s.snapshot(ctx, requested)
	if err != nil {
		return nil, err
	}
	rows, err := queryMaps(ctx, s.MetadataDB, `SELECT * FROM book_metadata WHERE snapshot_id=? AND book_id=?`, snap, id)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, fail(404, "Book metadata is unavailable.")
	}
	result := rows[0]
	result["snapshot_id"] = snap
	for name, query := range map[string]string{
		"agents":   `SELECT a.author_id AS id,a.role,a.name_as_recorded AS name,b.source_uri FROM book_agents a JOIN authors b ON b.id=a.author_id WHERE a.snapshot_id=? AND a.book_id=? ORDER BY a.role,a.name_as_recorded`,
		"subjects": `SELECT s.name,s.scheme FROM book_subjects b JOIN subjects s ON s.id=b.subject_id WHERE b.snapshot_id=? AND b.book_id=? ORDER BY s.scheme,s.name`,
		"dates":    `SELECT kind,value,precision,provenance FROM book_dates WHERE snapshot_id=? AND book_id=? ORDER BY kind,value`,
		"sources":  `SELECT kind,url,sha256 FROM source_records WHERE snapshot_id=? AND book_id=? ORDER BY kind`,
	} {
		result[name], err = queryMaps(ctx, s.MetadataDB, query, snap, id)
		if err != nil {
			return nil, err
		}
	}
	values, err := queryMaps(ctx, s.MetadataDB, `SELECT kind,value FROM book_values WHERE snapshot_id=? AND book_id=? ORDER BY kind,value`, snap, id)
	if err != nil {
		return nil, err
	}
	group := map[string][]string{}
	for _, v := range values {
		kind, _ := v["kind"].(string)
		value, _ := v["value"].(string)
		group[kind] = append(group[kind], value)
	}
	result["values"] = group
	return result, nil
}
func (s *Store) Directory(ctx context.Context, kind, id string, offset, limit int, query string) (any, error) {
	snap, err := s.snapshot(ctx, "")
	if err != nil {
		return nil, err
	}
	var rows []map[string]any
	switch kind {
	case "authors":
		rows, err = queryMaps(ctx, s.MetadataDB, `SELECT DISTINCT a.id,a.name,a.source_uri FROM authors a JOIN book_agents b ON b.author_id=a.id WHERE b.snapshot_id=? AND (?='' OR a.id=?) AND (?='' OR instr(lower(coalesce(a.name,'')),lower(?))>0) ORDER BY a.name,a.id`, snap, id, id, query, query)
	case "subjects":
		rows, err = queryMaps(ctx, s.MetadataDB, `SELECT s.id,s.name,s.scheme,COUNT(DISTINCT b.book_id) AS books FROM subjects s JOIN book_subjects b ON b.subject_id=s.id WHERE b.snapshot_id=? AND (?='' OR s.id=?) AND (?='' OR instr(lower(s.name),lower(?))>0) GROUP BY s.id ORDER BY CASE WHEN ?<>'' THEN COUNT(DISTINCT b.book_id) ELSE 0 END DESC,s.name,s.id`, snap, id, id, query, query, query)
	}
	if err != nil {
		return nil, err
	}
	if id != "" && len(rows) == 0 {
		return nil, fail(404, "Record not found.")
	}
	if id != "" {
		var query string
		if kind == "authors" {
			query = `SELECT DISTINCT m.book_id,m.pg19_title AS title,m.split FROM book_metadata m JOIN book_agents b ON b.snapshot_id=m.snapshot_id AND b.book_id=m.book_id WHERE m.snapshot_id=? AND b.author_id=? ORDER BY m.book_id`
		} else {
			query = `SELECT DISTINCT m.book_id,m.pg19_title AS title,m.split FROM book_metadata m JOIN book_subjects b ON b.snapshot_id=m.snapshot_id AND b.book_id=m.book_id WHERE m.snapshot_id=? AND b.subject_id=? ORDER BY m.book_id`
		}
		books, err := queryMaps(ctx, s.MetadataDB, query, snap, id)
		if err != nil {
			return nil, err
		}
		return map[string]any{"record": rows[0], "books": books, "snapshot_id": snap}, nil
	}
	total := len(rows)
	offset = min(offset, total)
	end := min(offset+limit, total)
	return map[string]any{"results": rows[offset:end], "total": total, "snapshot_id": snap}, nil
}
func (s *Store) Evaluation(ctx context.Context, id string) (any, error) {
	if id != "" && !hex64.MatchString(id) {
		return nil, fail(400, "Invalid evaluation identifier.")
	}
	rows, err := queryMaps(ctx, s.MetadataDB, `SELECT id,generation,query_set_version,judgment_version,configuration_json FROM evaluation_runs WHERE generation=? AND (?='' OR id=?) ORDER BY id`, s.Corpus.Generation, id, id)
	if err != nil {
		return nil, err
	}
	if id == "" {
		return map[string]any{"results": rows, "total": len(rows)}, nil
	}
	if len(rows) == 0 {
		return nil, fail(404, "Evaluation run not found.")
	}
	metrics, err := queryMaps(ctx, s.MetadataDB, `SELECT query_id,metric,value FROM evaluation_metrics WHERE run_id=? ORDER BY query_id,metric`, id)
	if err != nil {
		return nil, err
	}

	return map[string]any{"run": rows[0], "metrics": metrics}, nil
}
