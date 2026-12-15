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
    mocks.listener = null;
    mocks.rpc.mockReset().mockResolvedValue({ data: false, error: null });
    mocks.invoke.mockReset().mockResolvedValue({
      data: { success: true, email_hint: "s***@example.com" },
      error: null,
    });
  });

  it("keeps the OTP entry form visible during a token refresh", async () => {
    render(
      <StaffMfaGate>
        <p>Protected staff portal</p>
      </StaffMfaGate>,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Send verification code" }));
    expect(await screen.findByLabelText("6-digit email code")).toBeInTheDocument();
    const callsBeforeRefresh = mocks.rpc.mock.calls.length;

    await act(async () => {
      mocks.listener?.("TOKEN_REFRESHED");
    });

    expect(screen.getByLabelText("6-digit email code")).toBeInTheDocument();
    expect(mocks.rpc).toHaveBeenCalledTimes(callsBeforeRefresh);
  });
});
