package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/ranajahanzaib/historical-book-search/services/api/internal/api"
)

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
func main() {
	root := flag.String("root", env("FOLIO_ROOT", "."), "repository root")
	addr := flag.String("listen", env("FOLIO_API_ADDR", "127.0.0.1:3020"), "listen address")
	flag.Parse()
	log := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(log)
	store, err := api.OpenStore(*root, os.Getenv("FOLIO_METADATA_DATABASE"))
	if err != nil {
		log.Error("open corpus", "error", err)
		os.Exit(1)
	}
	defer store.Close()
	search := api.NewSearchService(strings.TrimRight(env("FOLIO_SEARCH_URL", "http://127.0.0.1:3010"), "/")+"/internal/search", os.Getenv("FOLIO_SEMANTIC_URL"), os.Getenv("FOLIO_RERANK_URL"))
	rate, _ := strconv.Atoi(env("FOLIO_RATE_PER_MINUTE", "120"))
	config := api.Config{Rate: rate, Store: store, Search: search, Logger: log,
		Origins:      strings.Split(env("FOLIO_CORS_ORIGINS", "http://localhost:3006,http://localhost:3000"), ","),
		PublicOrigin: env("FOLIO_PUBLIC_ORIGIN", "http://localhost:3006")}
	server := &http.Server{Addr: *addr, Handler: api.New(config).Handler(), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 15 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdown); err != nil {
			log.Error("shutdown", "error", err)
		}
	}()
	log.Info("API listening", "address", *addr)
	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("serve", "error", err)
		os.Exit(1)
	}
}
