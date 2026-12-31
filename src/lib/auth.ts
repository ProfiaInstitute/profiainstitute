import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export type AppRole =
  | "super_admin"
  | "system_owner"
  | "system_auditor"
  | "admissions_admin"
  | "academic_admin"
  | "content_admin"
  | "student"
  | "facilitator";

export const ROLE_LABELS: Record<AppRole, string> = {
  super_admin: "Super Admin",
  system_owner: "System Owner",
  system_auditor: "System Auditor",
  admissions_admin: "Admissions Admin",
  academic_admin: "Academic Admin",
  content_admin: "Content Admin",
  student: "Student",
  facilitator: "Facilitator",
};

export function requiresStaffMfa(roles: AppRole[] | undefined) {
  return roles?.some((role) => role !== "student") ?? false;
}

export function hasStaffEmailMfaVerification(verified: boolean | null | undefined) {
  return verified === true;
}

export function extractEmailMfaCode(text: string) {
  const labeledCode = text.match(/(?:one-time|verification|otp|code)[^\d]{0,50}(\d{6})/i);
  const standaloneCode = text.match(/^\s*(\d{6})\s*$/);
  return labeledCode?.[1] ?? standaloneCode?.[1] ?? null;
}

export function extractSmsMfaCode(text: string) {
  const labeledCode = text.match(
    /(?:staff\s+sign-in|verification|sign-in|otp|code)[^\d]{0,50}(\d{6})/i,
  );
  const standaloneCode = text.match(/^\s*(\d{6})\s*$/);
  return labeledCode?.[1] ?? standaloneCode?.[1] ?? null;
}

export function useUser() {
  const [user, setUser] = useState<User | null>(null);
  const userRef = useRef<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  useEffect(() => {
    let mounted = true;
    let authStateVersion = 0;
    const initialAuthStateVersion = authStateVersion;
    const updateUser = (nextUser: User | null) => {
      userRef.current = nextUser;
      setUser(nextUser);
    };
    const resolveSession = async (session: Session, version: number) => {
      let activeSession: boolean | null = null;
      let sessionError: Error | null = null;
      try {
        const result = await supabase.rpc("register_student_device_session");
        activeSession = result.data;
        sessionError = result.error;
      } catch (reason) {
        if (!mounted || version !== authStateVersion) return;
        setError(
          reason instanceof Error ? reason : new Error("Could not verify this student session."),
        );
        updateUser(null);
        setLoading(false);
        return;
      }
      if (!mounted || version !== authStateVersion) return;
      if (sessionError) {
        setError(sessionError);
        updateUser(null);
        setLoading(false);
        return;
      }
      if (activeSession !== true) {
        void supabase.auth
          .signOut({ scope: "local" })
          .then(({ error: signOutError }) => {
            if (signOutError) {
              console.error("Could not end the replaced student session:", signOutError);
            }
          })
          .catch((reason: unknown) => {
            console.error("Could not end the replaced student session:", reason);
          });
        updateUser(null);
        setError(null);
        setLoading(false);
        return;
      }
      updateUser(session.user);
      setError(null);
      setLoading(false);
    };
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === "INITIAL_SESSION") return;
      authStateVersion += 1;
      setError(null);
      if (event === "SIGNED_OUT" || !session) {
        updateUser(null);
        setLoading(false);
        return;
      }
      if (event === "SIGNED_IN") {
        const sameUser = userRef.current?.id === session.user.id;
        if (!sameUser) {
          updateUser(null);
          setLoading(true);
        }
        const version = authStateVersion;
        window.setTimeout(() => void resolveSession(session, version), 0);
        return;
      }
      updateUser(session.user);
      setLoading(false);
    });

    void supabase.auth
      .getSession()
      .then(async ({ data: sessionData, error: sessionError }) => {
        if (!mounted) return;
        if (authStateVersion !== initialAuthStateVersion) return;
        if (sessionError) {
          setError(sessionError);
          updateUser(null);
          setLoading(false);
          return;
        }
        if (!sessionData.session) {
          updateUser(null);
          setError(null);
          setLoading(false);
          return;
        }
        const { data: userData, error: userError } = await supabase.auth.getUser(
          sessionData.session.access_token,
        );
        if (!mounted) return;
        if (authStateVersion !== initialAuthStateVersion) return;
        if (userError) {
          setError(userError);
          updateUser(null);
          return;
        }
        await resolveSession(
          { ...sessionData.session, user: userData.user },
          initialAuthStateVersion,
        );
      })
      .catch((reason: unknown) => {
        if (!mounted) return;
        if (authStateVersion !== initialAuthStateVersion) return;
        setError(
          reason instanceof Error ? reason : new Error("Could not read the sign-in session."),
        );
        updateUser(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return { user, loading, error };
}

export function useRoles(userId?: string | null) {
  return useQuery({
    queryKey: ["my_roles", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId!);
      if (error) throw error;
      return (data ?? []).map((r) => r.role as AppRole);
    },
  });
}

export function can(roles: AppRole[] | undefined, allowed: AppRole[]) {
  if (!roles) return false;
  return (
    roles.includes("super_admin") ||
    roles.includes("system_owner") ||
    roles.some((r) => allowed.includes(r))
  );
}

export async function signOutWithAudit(
  scope: "global" | "local" | "others" = "global",
): Promise<{ error: Error | null; signedOut: boolean }> {
  const [auditResult, presenceResult] = await Promise.allSettled([
    supabase.rpc("log_auth_event", { _event: "sign_out" }),
    supabase.rpc("remove_my_presence"),
  ]);
  const { error: signOutError } = await supabase.auth.signOut({ scope });
  if (signOutError) return { error: signOutError, signedOut: false };

  const loggingErrors = [auditResult, presenceResult].flatMap((result) => {
    if (result.status === "rejected") {
      return [result.reason instanceof Error ? result.reason.message : String(result.reason)];
    }
    return result.value.error ? [result.value.error.message] : [];
  });
  return {
    error: loggingErrors.length
      ? new Error(`Could not fully record sign-out activity: ${loggingErrors.join("; ")}`)
      : null,
    signedOut: true,
  };
}
