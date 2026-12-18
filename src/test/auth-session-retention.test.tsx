import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Session, User } from "@supabase/supabase-js";
import { useUser } from "@/lib/auth";
import { resetSameUserAccessQueries } from "@/lib/auth-session";

const authMocks = vi.hoisted(() => ({
  listener: null as ((event: string, session: unknown) => void) | null,
  onAuthStateChange: vi.fn(),
  getSession: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: authMocks.onAuthStateChange,
      getSession: authMocks.getSession,
      getUser: authMocks.getUser,
    },
    rpc: authMocks.rpc,
  },
}));

function createUser(id: string): User {
  return {
    id,
    aud: "authenticated",
    role: "authenticated",
    email: `${id}@example.com`,
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: {},
    created_at: "2026-01-01T00:00:00.000Z",
  };
}

function createSession(user: User): Session {
  return {
    access_token: `token-${user.id}`,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 1_893_456_000,
    refresh_token: `refresh-${user.id}`,
    user,
  };
}

function SessionStatus() {
  const { user, loading } = useUser();
  return <div>{loading ? "Loading session" : (user?.id ?? "Signed out")}</div>;
}

describe("useUser cross-tab session restoration", () => {
  beforeEach(() => {
    authMocks.listener = null;
    authMocks.onAuthStateChange.mockReset().mockImplementation((callback) => {
      authMocks.listener = callback;
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    });
    authMocks.getSession.mockReset();
    authMocks.getUser.mockReset();
    authMocks.rpc.mockReset().mockResolvedValue({ data: true, error: null });
  });

  it("keeps the active user's workspace mounted while the same account signs in on another tab", async () => {
    const user = createUser("staff-1");
    const session = createSession(user);
    authMocks.getSession.mockResolvedValue({ data: { session }, error: null });
    authMocks.getUser.mockResolvedValue({ data: { user }, error: null });

    render(<SessionStatus />);
    await waitFor(() => expect(screen.getByText("staff-1")).toBeVisible());

    let finishSessionCheck: ((result: { data: boolean; error: null }) => void) | undefined;
    authMocks.rpc.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSessionCheck = resolve;
      }),
    );
    act(() => authMocks.listener?.("SIGNED_IN", session));
    await waitFor(() => expect(authMocks.rpc).toHaveBeenCalledTimes(2));

    expect(screen.getByText("staff-1")).toBeVisible();
    expect(screen.queryByText("Loading session")).not.toBeInTheDocument();

    await act(async () => finishSessionCheck?.({ data: true, error: null }));
    expect(screen.getByText("staff-1")).toBeVisible();
  });

  it("hides the previous account while verifying a different account", async () => {
    const originalUser = createUser("staff-1");
    const originalSession = createSession(originalUser);
    authMocks.getSession.mockResolvedValue({ data: { session: originalSession }, error: null });
    authMocks.getUser.mockResolvedValue({ data: { user: originalUser }, error: null });

    render(<SessionStatus />);
    await waitFor(() => expect(screen.getByText("staff-1")).toBeVisible());

    let finishSessionCheck: ((result: { data: boolean; error: null }) => void) | undefined;
    authMocks.rpc.mockReturnValueOnce(
      new Promise((resolve) => {
        finishSessionCheck = resolve;
      }),
    );
    act(() => authMocks.listener?.("SIGNED_IN", createSession(createUser("staff-2"))));
    await waitFor(() => expect(authMocks.rpc).toHaveBeenCalledTimes(2));

    expect(screen.getByText("Loading session")).toBeVisible();
    expect(screen.queryByText("staff-1")).not.toBeInTheDocument();

    await act(async () => finishSessionCheck?.({ data: true, error: null }));
    await waitFor(() => expect(screen.getByText("staff-2")).toBeVisible());
  });
});

describe("same-user access refresh", () => {
  it("clears cached role-sensitive facilitator evaluation access and results", async () => {
    const queryClient = new QueryClient();
    const accessKey = ["admin", "facilitator-evaluation-access", "staff-1"];
    const resultsKey = ["admin", "facilitator-evaluations", "staff-1", false];
    queryClient.setQueryData(accessKey, true);
    queryClient.setQueryData(resultsKey, { results: ["cached private result"] });

    await resetSameUserAccessQueries(queryClient, "staff-1");

    expect(queryClient.getQueryData(accessKey)).toBeUndefined();
    expect(queryClient.getQueryData(resultsKey)).toBeUndefined();
    queryClient.clear();
  });
});
