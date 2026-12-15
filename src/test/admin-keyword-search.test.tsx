import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminKeywordSearch } from "@/components/admin/AdminKeywordSearch";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("AdminKeywordSearch", () => {
  const rpc = vi.mocked(supabase.rpc);

  beforeEach(() => {
    rpc.mockReset();
  });

  function renderSearch(onNavigate = vi.fn()) {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <AdminKeywordSearch onNavigate={onNavigate} />
      </QueryClientProvider>,
    );
    return onNavigate;
  }

  it("waits for a submitted keyword before searching and opens the selected result section", async () => {
    const onNavigate = renderSearch();
    rpc.mockResolvedValueOnce({
      data: [
        {
          kind: "student",
          record_id: "student-1",
          title: "Jordan Lee",
          subtitle: "ST-1001 · jordan@example.com",
          section: "students",
        },
      ],
      error: null,
    } as never);

    fireEvent.change(screen.getByLabelText("Search system records by keyword"), {
      target: { value: "Jordan" },
    });
    expect(rpc).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await screen.findByText("Jordan Lee");
    expect(rpc).toHaveBeenCalledWith("search_admin_records", { _keyword: "Jordan" });

    fireEvent.click(screen.getByRole("button", { name: /Jordan Lee/ }));
    expect(onNavigate).toHaveBeenCalledWith("students");
  });

  it("rejects short inputs without querying system records", async () => {
    const { toast } = await import("sonner");
    renderSearch();
    fireEvent.change(screen.getByLabelText("Search system records by keyword"), {
      target: { value: "ab" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Enter a keyword with at least three letters or numbers.",
      ),
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});
