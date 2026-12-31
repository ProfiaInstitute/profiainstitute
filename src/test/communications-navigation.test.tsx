import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CommunicationsManagementPanel } from "@/components/admin/CommunicationsManagementPanel";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    functions: {
      invoke: vi.fn(() =>
        Promise.resolve({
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
        }),
      ),
    },
  },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

describe("CommunicationsManagementPanel", () => {
  it("opens communication areas from the navigation", async () => {
    render(<CommunicationsManagementPanel />);

    expect(screen.getByRole("heading", { name: "Communications" })).toBeVisible();
    expect(await screen.findByText("Account balances")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Top Up" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Top up via M-Pesa" })).toBeVisible(),
    );

    fireEvent.click(screen.getByRole("button", { name: "SMS" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "SMS communications" })).toBeVisible(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Emails" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Email communications" })).toBeVisible(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Sent" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Sent communications" })).toBeVisible(),
    );
  });
});
