import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommunicationsPanel } from "@/components/admin/CommunicationsPanel";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("CommunicationsPanel", () => {
  const invoke = vi.mocked(supabase.functions.invoke);

  beforeEach(() => {
    invoke.mockReset();
    window.confirm = vi.fn(() => true);
  });

  it("requires a recipient preview and confirmation before sending the New Year message", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        recipientCount: 2,
        recipients: [
          { id: "staff-1", email: "one@example.com", name: "Staff One" },
          { id: "staff-2", email: "two@example.com", name: "Staff Two" },
        ],
        skippedCount: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    render(<CommunicationsPanel />);

    const sendButton = screen.getByRole("button", { name: "Send campaign" });
    expect(sendButton).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));
    await screen.findByText(/2 of 2 recipients selected\s+· Function v6/);
    expect(screen.getByText("Staff One")).toBeVisible();
    expect(screen.getByText("one@example.com")).toBeVisible();
    expect(sendButton).toBeEnabled();

    invoke.mockResolvedValueOnce({
      data: {
        sent: 2,
        failed: 0,
        uncertain: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    fireEvent.click(sendButton);

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("2 selected recipients"));
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      "send-bulk-emails",
      expect.objectContaining({
        body: expect.objectContaining({
          action: "send",
          audience: "staff",
          expectedRecipientCount: 2,
          recipientIds: ["staff-1", "staff-2"],
          theme: "school",
          subject: "January 2027 Trimester Opening — Tuesday, 5th January 2027",
          message: expect.stringContaining("Yours sincerely,\nManagement\nProfia Institute"),
        }),
      }),
    );
  });

  it("reports when the deployed edge function is older than the frontend", async () => {
    const { toast } = await import("sonner");
    invoke.mockResolvedValueOnce({
      data: { recipientCount: 0, skippedCount: 0 },
      error: null,
    });
    render(<CommunicationsPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "Could not preview recipients",
        expect.objectContaining({
          description: expect.stringContaining("deployed bulk email function is outdated"),
        }),
      );
    });
  });

  it("passes the selected individual addresses to the preview", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        recipientCount: 2,
        recipients: [
          { id: "one@example.com", email: "one@example.com", name: "" },
          { id: "two@example.com", email: "two@example.com", name: "" },
        ],
        skippedCount: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    render(<CommunicationsPanel />);

    fireEvent.change(screen.getByLabelText("Audience"), { target: { value: "custom" } });
    fireEvent.change(screen.getByPlaceholderText(/name@example\.com/), {
      target: { value: "one@example.com; two@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));

    await screen.findByText(/2 of 2 recipients selected\s+· Function v6/);
    expect(invoke).toHaveBeenCalledWith(
      "send-bulk-emails",
      expect.objectContaining({
        body: {
          action: "preview",
          audience: "custom",
          emails: ["one@example.com", "two@example.com"],
        },
      }),
    );
  });

  it("warns against retrying when the provider delivery result is uncertain", async () => {
    const { toast } = await import("sonner");
    invoke.mockResolvedValueOnce({
      data: {
        recipientCount: 1,
        recipients: [{ id: "staff-1", email: "staff@example.com", name: "Staff Member" }],
        skippedCount: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    render(<CommunicationsPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));
    await screen.findByText(/1 of 1 recipients selected\s+· Function v6/);
    invoke.mockResolvedValueOnce({
      data: {
        sent: 0,
        failed: 0,
        uncertain: 1,
        errors: [{ email: "staff@example.com", message: "Provider timed out." }],
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Send campaign" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "1 email delivery status is uncertain",
        expect.objectContaining({
          description: expect.stringContaining("Do not resend yet."),
        }),
      );
    });
  });

  it("sends only recipients that remain selected after preview", async () => {
    const { toast } = await import("sonner");
    invoke.mockResolvedValueOnce({
      data: {
        recipientCount: 2,
        recipients: [
          { id: "staff-1", email: "one@example.com", name: "Staff One" },
          { id: "staff-2", email: "two@example.com", name: "Staff Two" },
        ],
        skippedCount: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    render(<CommunicationsPanel />);

    fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));
    await screen.findByText(/2 of 2 recipients selected\s+· Function v6/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Staff Two" }));
    invoke.mockResolvedValueOnce({
      data: {
        sent: 1,
        failed: 0,
        uncertain: 0,
        functionVersion: "bulk-email-2026-12-13-v6",
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Send campaign" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      "send-bulk-emails",
      expect.objectContaining({
        body: expect.objectContaining({
          action: "send",
          recipientIds: ["staff-1"],
          expectedRecipientCount: 1,
        }),
      }),
    );
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("1 selected recipient"));
    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "1 email accepted by the provider",
        expect.objectContaining({
          description: "Final inbox delivery depends on the recipient's mail system.",
        }),
      );
    });
  });
});
