import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewsletterReader } from "@/components/newsletters/NewsletterReader";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  getUser: vi.fn(),
  invoke: vi.fn(),
  upsert: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: mocks.from,
    auth: { getUser: mocks.getUser },
    functions: { invoke: mocks.invoke },
  },
}));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));

describe("NewsletterReader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "reader-1" } } });
    mocks.upsert.mockResolvedValue({ error: null });
    mocks.invoke.mockResolvedValue({
      data: { success: true, fileUrl: "https://files.example/newsletter.pdf" },
      error: null,
    });
    mocks.from.mockImplementation((table: string) => {
      if (table === "newsletters") {
        const query = {
          select: vi.fn(() => query),
          not: vi.fn(() => query),
          order: vi.fn(() =>
            Promise.resolve({
              data: [
                {
                  id: "newsletter-1",
                  title: "Opening notice",
                  body: "Classes start Tuesday.",
                  audience: "students",
                  file_path: "newsletters/opening.pdf",
                  file_name: "opening.pdf",
                  published_at: "2027-01-01T00:00:00.000Z",
                  created_at: "2027-01-01T00:00:00.000Z",
                },
              ],
              error: null,
            }),
          ),
        };
        return query;
      }
      return {
        select: vi.fn(() => Promise.resolve({ data: [], error: null })),
        upsert: mocks.upsert,
      };
    });
  });

  it("marks the newsletter read and requests an audience-checked document link", async () => {
    const documentWindow = Object.create(window) as Window;
    const documentLocation = { href: "about:blank" };
    Object.defineProperty(documentWindow, "location", {
      configurable: true,
      value: documentLocation,
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => documentWindow);
    render(<NewsletterReader role="student" />);

    expect(await screen.findByText("Opening notice")).toBeVisible();
    const openButton = screen.getByRole("button", { name: "Open document" });
    expect(openButton.closest("li")?.querySelectorAll("button")).toHaveLength(1);
    fireEvent.click(openButton);

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("newsletters", {
        body: { action: "signed-url", newsletterId: "newsletter-1" },
      }),
    );
    expect(mocks.upsert).toHaveBeenCalledWith({
      newsletter_id: "newsletter-1",
      user_id: "reader-1",
      read_at: expect.any(String),
    });
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    await waitFor(() => expect(documentLocation.href).toBe("https://files.example/newsletter.pdf"));
  });
});
