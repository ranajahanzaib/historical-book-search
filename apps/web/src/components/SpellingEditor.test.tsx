import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SpellingEditor } from "./SpellingEditor";

describe("SpellingEditor", () => {
  it("loads suggestions and applies selected alternatives", async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        groups: [{ term: "publick", alternatives: [{ term: "public", kind: "dictionary" }] }],
      }),
    });
    vi.stubGlobal("fetch", fetch);
    const onApply = vi.fn();
    render(<SpellingEditor query="publick record" applied={{}} onApply={onApply} />);

    fireEvent.click(screen.getByRole("button", { name: "Historical spellings" }));
    expect(await screen.findByText("publick →")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/search/variants?q=publick%20record");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Apply to search" }));

    expect(onApply).toHaveBeenCalledWith({ publick: ["public"] });
    expect(screen.queryByText("publick →")).not.toBeInTheDocument();
  });

  it("rejects a replacement that is not a single word", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ groups: [] }) }));
    render(<SpellingEditor query="publick" applied={{}} onApply={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Historical spellings" }));
    await waitFor(() => expect(screen.queryByText("Loading suggestions…")).not.toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Original query word"), { target: { value: "publick" } });
    fireEvent.change(screen.getByLabelText("New spelling"), { target: { value: "public record" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a word from the query");
  });
});
