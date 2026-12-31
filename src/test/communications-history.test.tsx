import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CommunicationsHistoryPanel } from "@/components/admin/CommunicationsHistoryPanel";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("CommunicationsHistoryPanel", () => {
  const invoke = vi.mocked(supabase.functions.invoke);

  beforeEach(() => {
    invoke.mockReset();
  });

  it("shows sent SMS and email history and expands the original content", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "communications-history-2026-12-v1",
        success: true,
        entries: [
          {
            id: "sms-1",
            channel: "sms",
            action: "bulk_sms_campaign",
            subject: null,
            message: "Dear recipient, your account has been updated.",
            audience: "students",
            recipientCount: 2,
            status: "queued",
            sentCount: 2,
            failedCount: 0,
            uncertainCount: 0,
            recipient: null,
            actorName: "Admin",
            createdAt: "2026-12-31T06:00:00.000Z",
          },
          {
            id: "email-1",
            channel: "email",
            action: "bulk_email_campaign",
            subject: "School notice",
            message: "Dear recipient, school resumes tomorrow.",
            audience: "staff",
            recipientCount: 1,
            status: "sent",
            sentCount: 1,
            failedCount: 0,
            uncertainCount: 0,
            recipient: null,
            actorName: "Admin",
            createdAt: "2026-12-31T05:00:00.000Z",
          },
        ],
      },
      error: null,
    });
    render(<CommunicationsHistoryPanel />);

    expect(await screen.findByText("SMS campaign")).toBeVisible();
    expect(screen.getByText("School notice")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /SMS campaign/i }));
    expect(await screen.findByText("Dear recipient, your account has been updated.")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Email" }));
    await waitFor(() => expect(screen.queryByText("SMS campaign")).not.toBeInTheDocument());
    expect(screen.getByText("School notice")).toBeVisible();
  });
});
