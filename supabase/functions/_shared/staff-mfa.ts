import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StaffMfaClient = ReturnType<typeof createClient<any>>;

export type StaffMfaCheck =
  { allowed: true } | { allowed: false; status: 403 | 500; error: string };

export async function checkStaffMfa(
  supabase: StaffMfaClient,
  userId: string,
  accessToken: string,
): Promise<StaffMfaCheck> {
  try {
    const { data: roles, error: rolesError } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId);

    if (rolesError) {
      console.error("Could not verify staff roles for MFA enforcement:", rolesError.message);
      return {
        allowed: false,
        status: 500,
        error: "Could not verify staff security requirements.",
      };
    }

    if (!roles?.some((role) => role.role !== "student")) return { allowed: true };

    const { data, error } = await supabase.auth.getClaims(accessToken);
    if (error) {
      console.error("Could not verify the staff email MFA session:", error.message);
      return {
        allowed: false,
        status: 500,
        error: "Could not verify staff security requirements.",
      };
    }
    const sessionId = data.claims?.session_id;
    if (typeof sessionId !== "string" || !sessionId) {
      return {
        allowed: false,
        status: 403,
        error: "Staff accounts must complete multi-factor authentication before continuing.",
      };
    }

    const { data: verifiedSession, error: sessionError } = await supabase
      .from("staff_email_mfa_sessions")
      .select("verified_until")
      .eq("user_id", userId)
      .eq("session_id", sessionId)
      .gt("verified_until", new Date().toISOString())
      .maybeSingle();
    if (sessionError) {
      console.error("Could not verify the staff email MFA record:", sessionError.message);
      return {
        allowed: false,
        status: 500,
        error: "Could not verify staff security requirements.",
      };
    }
    if (!verifiedSession) {
      return {
        allowed: false,
        status: 403,
        error: "Staff accounts must complete email verification before continuing.",
      };
    }
    return { allowed: true };
  } catch (error) {
    console.error(
      "Could not verify staff MFA requirements:",
      error instanceof Error ? error.message : String(error),
    );
    return {
      allowed: false,
      status: 500,
      error: "Could not verify staff security requirements.",
    };
  }
}
