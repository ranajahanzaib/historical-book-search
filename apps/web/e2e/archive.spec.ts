import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const hit = {
  id: "train-42-00000",
  book_id: "42",
  title: "A History of the Public Record",
  publication_date: 1812,
  split: "train",
  passage: "A public record preserves the history of a people.",
  start: 0,
  end: 52,
  score: 1.25,
};

const citation = {
  book: { book_id: "42", title: hit.title, publication_date: 1812, split: "train" },
  passage: { id: hit.id, text: hit.passage, start: 0, end: 52, paragraph: 1, reference: "p1" },
  generation: "generation-1",
  segmentation_version: "v1",
  source_checksum: "a".repeat(64),
  source_url: "https://example.org/42.txt",
  permalink: `http://127.0.0.1:3006/citations/${hit.id}?generation=generation-1`,
  formats: Object.fromEntries(["text", "markdown", "bibtex", "ris", "csl-json", "apa", "mla", "chicago"].map((key) => [key, `Citation in ${key}`])),
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    let body: unknown = {};
    if (url.pathname.endsWith("/health")) {
      body = { corpus: { profile: "dev", source: "PG-19", books: 1, passages: 1, generation: "generation-1" } };
    } else if (url.pathname.endsWith("/search")) {
      body = { corpus: { profile: "dev", source: "PG-19", books: 1, passages: 1, generation: "generation-1" }, results: [hit], total: 1, elapsed_ms: 2, warnings: [], applied_filters: { splits: ["train"], year_from: null, year_to: null, language: "en", exact: false, mode: "lexical", variants: null } };
    } else if (url.pathname.includes("/books/")) {
      body = { book: citation.book, text: hit.passage, offset: 0, start: 0, end: 52, focus_start: 0, focus_end: 6, source_length: 100 };
    } else if (url.pathname.includes("/citations/")) {
      body = citation;
    } else if (url.pathname.includes("/metadata/")) {
      body = { book_id: "42", catalog_match: 0, catalog_title: null, agents: [] };
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
});

test("searches the archive, saves a passage, and opens its source", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Search full text" }).fill("public record");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText(hit.title)).toBeVisible();
  await expect(page.getByText(hit.passage)).toBeVisible();
  await page.getByRole("button", { name: "Save passage" }).click();
  await expect(page.getByRole("button", { name: "Saved" })).toBeVisible();
  await page.getByRole("link", { name: "Read in book" }).click();
  await expect(page.getByRole("heading", { name: hit.title })).toBeVisible();
  await expect(page.locator(".source-text mark")).toHaveText("A publ");
});

test("shows and switches citation formats", async ({ page }) => {
  await page.goto(`/citations/${hit.id}`);
  await expect(page.getByRole("heading", { name: hit.title })).toBeVisible();
  await page.getByLabel("Citation format").selectOption("bibtex");
  await expect(page.locator(".citation-output")).toHaveText("Citation in bibtex");
});

test("keeps the search, reader, and citation pages within the viewport widths", async ({ page }) => {
  for (const width of [390, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("textbox", { name: "Search full text" })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(width);
    await page.goto(`/reader/42?passage=${hit.id}&offset=0&end=52`);
    await expect(page.getByRole("heading", { name: hit.title })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(width);
    await page.goto(`/citations/${hit.id}`);
    await expect(page.getByRole("heading", { name: hit.title })).toBeVisible();
    expect(await page.locator("body").evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(width);
  }
});

test("meets WCAG 2.2 AA checks on the archive routes", async ({ page }) => {
  for (const path of ["/", `/reader/42?passage=${hit.id}&offset=0&end=52`, `/citations/${hit.id}`]) {
    await page.goto(path);
    await expect(page.locator("main")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(results.violations, `${path}: ${JSON.stringify(results.violations.map(({ id, impact, nodes }) => ({ id, impact, count: nodes.length })))}`).toEqual([]);
  }
});
