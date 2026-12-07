import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import {
  hasStaffEmailMfaVerification,
  requiresStaffMfa,
  signOutWithAudit,
  useRoles,
  useUser,
} from "@/lib/auth";

export function StaffMfaGate({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const rolesQuery = useRoles(user?.id);
  const staffRequired = requiresStaffMfa(rolesQuery.data);
  const [loading, setLoading] = useState(true);
  const [verifiedUserId, setVerifiedUserId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [emailHint, setEmailHint] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mfaCheckId = useRef(0);
  const autoSendAttemptedForUser = useRef<string | null>(null);

  const refreshMfaState = useCallback(async () => {
    const checkId = ++mfaCheckId.current;
    if (!user || !staffRequired) {
      setVerifiedUserId(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setVerifiedUserId(null);
    try {
      const { data: verified, error: verifyError } = await supabase.rpc("staff_email_mfa_verified");
      if (checkId !== mfaCheckId.current) return;
      if (verifyError) throw verifyError;
      setVerifiedUserId(hasStaffEmailMfaVerification(verified) ? user.id : null);
    } catch (reason) {
      if (checkId !== mfaCheckId.current) return;
      setVerifiedUserId(null);
      setError(reason instanceof Error ? reason.message : "Could not verify your MFA status.");
    } finally {
      if (checkId === mfaCheckId.current) setLoading(false);
    }
  }, [staffRequired, user]);

  useEffect(() => {
    void refreshMfaState();
  }, [refreshMfaState]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        mfaCheckId.current += 1;
        autoSendAttemptedForUser.current = null;
        setLoading(false);
        setVerifiedUserId(null);
        setCode("");
        setCodeSent(false);
        setEmailHint("");
        setError(null);
        return;
      }
      if (event === "SIGNED_IN") {
        autoSendAttemptedForUser.current = null;
        setCode("");
        setCodeSent(false);
        setEmailHint("");
      }
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        window.setTimeout(() => void refreshMfaState(), 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [refreshMfaState]);

  const sendCode = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const { data, error: sendError } = await supabase.functions.invoke("staff-email-mfa", {
        body: { action: "send" },
      });
      if (sendError) throw sendError;
      if (!data || data.success !== true) {
        throw new Error("The verification email could not be sent.");
      }
      setEmailHint(typeof data.email_hint === "string" ? data.email_hint : "your verified email");
      setCodeSent(true);
    } catch (reason) {
      setError(await functionErrorMessage(reason, "Could not send the verification email."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (
      !user ||
      !staffRequired ||
      loading ||
      verifiedUserId === user.id ||
      codeSent ||
      busy ||
      error ||
      autoSendAttemptedForUser.current === user.id
    ) {
      return;
    }
    autoSendAttemptedForUser.current = user.id;
    void sendCode();
  }, [busy, codeSent, error, loading, sendCode, staffRequired, user, verifiedUserId]);

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: verifyError } = await supabase.functions.invoke("staff-email-mfa", {
        body: { action: "verify", code },
      });
      if (verifyError) throw verifyError;
      if (!data || data.success !== true) {
        throw new Error("That code was not accepted. Request a new code and try again.");
      }
      setCode("");
      await refreshMfaState();
      setCodeSent(false);
      setEmailHint("");
    } catch (reason) {
      setError(await functionErrorMessage(reason, "The email verification code was not accepted."));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const result = await signOutWithAudit("global");
    if (result.error) {
      setError(
        result.signedOut
          ? `Signed out, but activity recording was incomplete: ${result.error.message}`
          : `Could not sign out: ${result.error.message}`,
      );
    }
  }

  if (!user) return <>{children}</>;
  if (rolesQuery.error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4 py-10">
        <section className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 shadow-card">
          <h1 className="text-xl font-semibold text-brand">Could not verify your staff security</h1>
          <p role="alert" className="text-sm text-muted-foreground">
            {rolesQuery.error.message}
          </p>
          <div className="flex gap-2">
            <Button type="button" onClick={() => void rolesQuery.refetch()}>
              Retry
            </Button>
            <Button type="button" variant="outline" onClick={() => void signOut()}>
              Sign out
            </Button>
          </div>
        </section>
      </div>
    );
  }

  async function functionErrorMessage(reason: unknown, fallback: string) {
    if (
      reason &&
      typeof reason === "object" &&
      "context" in reason &&
      reason.context instanceof Response
    ) {
      try {
        const body: unknown = await reason.context.clone().json();
        if (body && typeof body === "object" && "error" in body && typeof body.error === "string") {
          return body.error;
        }
      } catch {
        return reason instanceof Error ? reason.message : fallback;
      }
    }
    return reason instanceof Error ? reason.message : fallback;
  }
  if (rolesQuery.isLoading || loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-4" aria-busy="true">
        <p className="text-sm text-muted-foreground">Checking staff security…</p>
      </div>
    );
  }
  if (!staffRequired || verifiedUserId === user.id) return <>{children}</>;

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-muted/30 px-4 py-10">
      <section
        className="w-full max-w-lg space-y-5 rounded-2xl border bg-card p-6 shadow-card sm:p-8"
        aria-labelledby="staff-mfa-title"
      >
        <div>
          <p className="eyebrow">Secure staff access</p>
          <h1 id="staff-mfa-title" className="mt-2 text-2xl font-bold text-brand">
            Multi-factor authentication required
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Enter the one-time code sent to your verified staff email address.
          </p>
        </div>

        {codeSent ? (
          <>
            <p className="text-sm text-muted-foreground">
              A verification code was sent to <span className="font-medium">{emailHint}</span>. It
              expires in 10 minutes.
            </p>
            <form onSubmit={(event) => void verifyCode(event)} className="space-y-3">
              <label htmlFor="staff-mfa-code" className="text-sm font-medium">
                6-digit email code
              </label>
              <Input
                id="staff-mfa-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                required
              />
              <Button className="w-full" type="submit" disabled={busy || code.length !== 6}>
                {busy ? "Verifying…" : "Verify and continue"}
              </Button>
            </form>
            <Button
              className="w-full"
              type="button"
              variant="outline"
              onClick={() => void sendCode()}
              disabled={busy}
            >
              {busy ? "Sending…" : "Resend code"}
            </Button>
          </>
        ) : (
          <Button className="w-full" type="button" onClick={() => void sendCode()} disabled={busy}>
            {busy ? "Sending verification code…" : "Send verification code"}
          </Button>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="w-full" type="button" variant="outline" onClick={() => void signOut()}>
          Sign out
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          Never share your verification code. If you cannot access your staff email, contact the
          institute administrator through a verified channel.
        </p>
      </section>
    </div>
  );
}
