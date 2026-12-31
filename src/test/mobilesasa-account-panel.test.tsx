import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MobileSasaAccountPanel } from "@/components/admin/MobileSasaAccountPanel";
import { supabase } from "@/integrations/supabase/client";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: vi.fn() } },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("MobileSasaAccountPanel", () => {
  const invoke = vi.mocked(supabase.functions.invoke);

  beforeEach(() => {
    invoke.mockReset();
    window.confirm = vi.fn(() => true);
  });

  it("loads all Mobile Sasa balances and the paybill reference", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "mobilesasa-account-2026-12-v1",
        success: true,
        balance: {
          smsBalance: 15200,
          walletBalance: 3450,
          emailBalance: 20,
          internationalBalance: 4,
          accountNumber: "MBS1234",
        },
      },
      error: null,
    });
    render(<MobileSasaAccountPanel />);

    expect(await screen.findByText("15,200")).toBeVisible();
    expect(screen.getByText("KES 3,450.00")).toBeVisible();
    expect(screen.getByText("20")).toBeVisible();
    expect(screen.getByText("4")).toBeVisible();
    expect(screen.getByText("MBS1234")).toBeVisible();
    expect(invoke).toHaveBeenCalledWith("mobilesasa-account", {
      body: { action: "balance" },
    });
  });

  it("sends an M-Pesa prompt to buy SMS units", async () => {
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "mobilesasa-account-2026-12-v1",
        success: true,
        balance: {
          smsBalance: 15200,
          walletBalance: 3450,
          emailBalance: 20,
          internationalBalance: 4,
          accountNumber: "MBS1234",
        },
      },
      error: null,
    });
    render(<MobileSasaAccountPanel />);
    await screen.findByText("15,200");
    fireEvent.change(screen.getByLabelText("Amount (KES)"), { target: { value: "500" } });
    fireEvent.change(screen.getByLabelText("Safaricom M-Pesa phone number"), {
      target: { value: "0712345678" },
    });
    invoke.mockResolvedValueOnce({
      data: {
        functionVersion: "mobilesasa-account-2026-12-v1",
        success: true,
        message: "STK push sent.",
      },
      error: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Send M-Pesa prompt" }));

    await waitFor(() =>
      expect(invoke).toHaveBeenNthCalledWith(2, "mobilesasa-account", {
        body: { action: "stk-push", phone: "0712345678", amount: 500, target: "units" },
      }),
    );
    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining("KES 500"));
  });
});
