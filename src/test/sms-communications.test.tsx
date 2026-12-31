import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SmsCommunicationsPanel } from "@/components/admin/SmsCommunicationsPanel";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("SmsCommunicationsPanel", () => {
  const invoke = vi.mocked(supabase.functions.invoke);

  beforeEach(() => {
    invoke.mockReset();
    window.confirm = vi.fn(() => true);
  });

  it("previews masked, opted-in recipients and sends only the selected audience", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "sms-campaign-2027-01-v1",
        recipientCount: 2,
        skippedCount: 3,
        recipients: [
          { id: "student-1", name: "Student One", phoneHint: "+254******1122" },
          { id: "student-2", name: "Student Two", phoneHint: "+254******3344" },
        ],
      },
      error: null,
    });
    render(<SmsCommunicationsPanel />);

    fireEvent.change(screen.getByLabelText("SMS message"), {
      target: { value: "Hello {recipient_name}, please review your account." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview opted-in recipients" }));
    await screen.findByText(/2 of 2 recipients selected/);
    expect(screen.getByText("+254******1122")).toBeVisible();
    expect(screen.queryByText("254710221122")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "Include Student Two" }));
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "sms-campaign-2027-01-v1",
        accepted: 1,
        failed: 0,
        bulkId: "provider-bulk-id",
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Send SMS campaign" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenNthCalledWith(
      2,
      "send-sms-campaigns",
      expect.objectContaining({
        body: {
          action: "send",
          audience: "students",
          message: "Hello {recipient_name}, please review your account.",
          recipientIds: ["student-1"],
          expectedRecipientCount: 1,
        },
      }),
    );
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("1 opted-in recipient"));
  });

  it("previews custom numbers and requires consent confirmation for the selected recipients", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "sms-campaign-2027-01-v1",
        recipientCount: 2,
        skippedCount: 0,
        recipients: [
          { id: "custom-0", name: "Custom number 1", phoneHint: "+254******1122" },
          { id: "custom-1", name: "Custom number 2", phoneHint: "+254******3344" },
        ],
      },
      error: null,
    });
    render(<SmsCommunicationsPanel />);

    fireEvent.change(screen.getByLabelText("Audience"), { target: { value: "custom" } });
    fireEvent.change(screen.getByLabelText("Custom mobile numbers"), {
      target: { value: "07123451122,\n+254712345679" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Preview custom numbers" }));
    await screen.findByText(/2 of 2 recipients selected/);
    expect(screen.getByText("+254******1122")).toBeVisible();
    expect(screen.getByRole("button", { name: "Send SMS campaign" })).toBeDisabled();

    const consent = screen.getByRole("checkbox", {
      name: /each selected recipient agreed to receive this SMS/i,
    });
    fireEvent.click(consent);
    expect(screen.getByRole("button", { name: "Send SMS campaign" })).toBeEnabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Custom number 2" }));
    expect(consent).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Send SMS campaign" })).toBeDisabled();

    fireEvent.click(consent);
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "sms-campaign-2027-01-v1",
        accepted: 1,
        failed: 0,
        bulkId: "provider-custom-bulk-id",
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Send SMS campaign" }));

    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenNthCalledWith(1, "send-sms-campaigns", {
      body: {
        action: "preview",
        audience: "custom",
        phoneNumbers: ["07123451122", "+254712345679"],
      },
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "send-sms-campaigns", {
      body: {
        action: "send",
        audience: "custom",
        message: "Dear {recipient_name}, ",
        recipientIds: ["custom-0"],
        expectedRecipientCount: 1,
        phoneNumbers: ["07123451122", "+254712345679"],
        consentConfirmed: true,
      },
    });
    expect(window.confirm).toHaveBeenCalledWith(
      "Send this SMS to 1 manually entered number whose owners confirmed SMS consent?",
    );
  });
});
