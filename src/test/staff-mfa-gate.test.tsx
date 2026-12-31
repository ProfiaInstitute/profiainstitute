import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StaffMfaGate } from "@/components/auth/StaffMfaGate";

const mocks = vi.hoisted(() => ({
  listener: null as ((event: string) => void) | null,
  rpc: vi.fn(),
  invoke: vi.fn(),
  user: { id: "staff-user", email: "staff@example.com" },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: mocks.rpc,
    auth: {
      onAuthStateChange: (listener: (event: string) => void) => {
        mocks.listener = listener;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    functions: { invoke: mocks.invoke },
  },
}));

vi.mock("@/lib/auth", () => ({
  extractEmailMfaCode: () => null,
  extractSmsMfaCode: (text: string) => text.match(/\b\d{6}\b/)?.[0] ?? null,
  hasStaffEmailMfaVerification: (value: unknown) => value === true,
  requiresStaffMfa: () => true,
  signOutWithAudit: vi.fn(),
  useRoles: () => ({
    data: ["super_admin"],
    error: null,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useUser: () => ({ user: mocks.user, loading: false }),
}));

describe("StaffMfaGate", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mocks.listener = null;
    mocks.rpc.mockReset().mockResolvedValue({ data: false, error: null });
    mocks.invoke.mockReset().mockResolvedValue({
      data: {
        success: true,
        channel: "email",
        destination_hint: "s***@example.com",
      },
      error: null,
    });
  });

  it("keeps the selected channel's OTP entry form visible during a token refresh", async () => {
    render(
      <StaffMfaGate>
        <p>Protected staff portal</p>
      </StaffMfaGate>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Send verification code" }));
    expect(await screen.findByLabelText("6-digit email code")).toBeInTheDocument();
    expect(screen.queryByLabelText("6-digit SMS code")).not.toBeInTheDocument();
    expect(mocks.invoke).toHaveBeenCalledWith("staff-email-mfa", {
      body: { action: "send", channel: "email" },
    });
    const callsBeforeRefresh = mocks.rpc.mock.calls.length;

    await act(async () => {
      mocks.listener?.("TOKEN_REFRESHED");
    });

    expect(screen.getByLabelText("6-digit email code")).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledTimes(callsBeforeRefresh);
  });

  it("sends and verifies one code through the selected SMS channel", async () => {
    mocks.invoke.mockResolvedValue({
      data: {
        success: true,
        channel: "sms",
        destination_hint: "+254******1122",
      },
      error: null,
    });
    render(
      <StaffMfaGate>
        <p>Protected staff portal</p>
      </StaffMfaGate>,
    );

    fireEvent.click(await screen.findByLabelText("SMS"));
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    const codeInput = await screen.findByLabelText("6-digit SMS code");
    expect(screen.queryByLabelText("6-digit email code")).not.toBeInTheDocument();
    fireEvent.change(codeInput, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));

    await screen.findByRole("button", { name: "Send verification code" });
    expect(mocks.invoke).toHaveBeenNthCalledWith(1, "staff-email-mfa", {
      body: { action: "send", channel: "sms" },
    });
    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "staff-email-mfa", {
      body: { action: "verify", channel: "sms", code: "123456" },
    });
  });

  it("preserves the delivery choice across auth state refreshes", async () => {
    render(
      <StaffMfaGate>
        <p>Protected staff portal</p>
      </StaffMfaGate>,
    );

    fireEvent.click(await screen.findByLabelText("SMS"));
    expect(screen.getByRole("radio", { name: "SMS" })).toHaveAttribute("aria-checked", "true");

    await act(async () => {
      mocks.listener?.("SIGNED_IN");
    });

    expect(screen.getByRole("radio", { name: "SMS" })).toHaveAttribute("aria-checked", "true");
  });
});
