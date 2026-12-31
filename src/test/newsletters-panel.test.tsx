import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewslettersPanel } from "@/components/admin/NewslettersPanel";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  upload: vi.fn(),
  remove: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: { invoke: mocks.invoke },
    storage: {
      from: () => ({ upload: mocks.upload, remove: mocks.remove }),
    },
  },
}));
vi.mock("sonner", () => ({
  toast: {
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
  },
}));

describe("NewslettersPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invoke.mockResolvedValue({
      data: { success: true, newsletters: [] },
      error: null,
    });
  });

  it("saves a newsletter as an unpublished draft", async () => {
    render(<NewslettersPanel />);
    fireEvent.change(await screen.findByPlaceholderText("January 2027 Opening Notice"), {
      target: { value: "Opening notice" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith(
        "newsletters",
        expect.objectContaining({
          body: expect.objectContaining({
            action: "save-draft",
            title: "Opening notice",
            audience: "all",
          }),
        }),
      ),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Newsletter draft saved");
  });

  it("publishes a saved draft only after the admin selects Publish", async () => {
    mocks.invoke.mockImplementation((_name: string, { body }: { body: { action: string } }) =>
      Promise.resolve({
        data: {
          success: true,
          newsletters:
            body.action === "list"
              ? [
                  {
                    id: "draft-1",
                    title: "Opening notice",
                    body: "",
                    audience: "students",
                    file_name: null,
                    fileUrl: null,
                    published_at: null,
                  },
                ]
              : undefined,
        },
        error: null,
      }),
    );
    render(<NewslettersPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));

    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("newsletters", {
        body: { action: "publish", newsletterId: "draft-1" },
      }),
    );
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Newsletter published");
  });

  it("fills the editor from a template without publishing it", async () => {
    render(<NewslettersPanel />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use template: January–April 2027 Academic Calendar",
      }),
    );

    expect(screen.getByLabelText("Newsletter title")).toHaveValue(
      "January–April 2027 Academic Calendar",
    );
    expect(screen.getByLabelText("Target audience")).toHaveValue("all");
    expect(screen.getByLabelText("Sign-off")).toHaveValue("none");
    expect(screen.getByRole("textbox", { name: "Newsletter message" })).toHaveTextContent(
      "Weekend programmes begin — confirmed",
    );
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledWith("newsletters", {
      body: { action: "list" },
    });
  });

  it("previews the portal listing and full newsletter without publishing", async () => {
    render(<NewslettersPanel />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Use template: January 2027 Opening Notice",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview as on site" }));

    const preview = await screen.findByRole("dialog");
    expect(preview).toHaveTextContent("Website preview");
    expect(preview).toHaveTextContent("Preview only · Not published");
    expect(preview).toHaveTextContent("January 2027 Opening Notice");

    fireEvent.click(screen.getByRole("button", { name: "Open newsletter" }));
    expect(preview).toHaveTextContent("Full newsletter preview");
    expect(preview).toHaveTextContent("OFFICIAL NEWSLETTER");
    expect(preview).toHaveTextContent("Tuesday, 5th January 2027");
    expect(preview.querySelector('img[alt="CPA Winnie Ndirangu original signature"]')).toBeTruthy();
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
  });

  it("requires CPA Kelvin Otieno’s original signature image before saving", async () => {
    render(<NewslettersPanel />);
    fireEvent.change(await screen.findByLabelText("Sign-off"), {
      target: { value: "kelvin" },
    });

    expect(screen.getByText(/No CPA Kelvin signature was present/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Save as draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Publish now/ })).toBeDisabled();
  });
});
