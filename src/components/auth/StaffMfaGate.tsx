import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { supabase } from "@/integrations/supabase/client";
import {
  extractEmailMfaCode,
  extractSmsMfaCode,
  hasStaffEmailMfaVerification,
  requiresStaffMfa,
  signOutWithAudit,
  useRoles,
  useUser,
} from "@/lib/auth";

type MfaChannel = "email" | "sms";

export function StaffMfaGate({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const rolesQuery = useRoles(user?.id);
  const staffRequired = requiresStaffMfa(rolesQuery.data);
  const [loading, setLoading] = useState(true);
  const [verifiedUserId, setVerifiedUserId] = useState<string | null>(null);
  const [channel, setChannel] = useState<MfaChannel>("email");
  const [sentChannel, setSentChannel] = useState<MfaChannel | null>(null);
  const [code, setCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [destinationHint, setDestinationHint] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mfaCheckId = useRef(0);
  const persistedMfaKey = user?.id ? `profia:staff-mfa:${user.id}` : null;

  useEffect(() => {
    if (!persistedMfaKey) return;
    try {
      const stored = window.sessionStorage.getItem(persistedMfaKey);
      if (!stored) return;
      const state = JSON.parse(stored) as {
        sentChannel?: MfaChannel;
        codeSent?: boolean;
        destinationHint?: string;
        code?: string;
      };
      if (state.codeSent && (state.sentChannel === "email" || state.sentChannel === "sms")) {
        setSentChannel(state.sentChannel);
        setCodeSent(true);
        setDestinationHint(state.destinationHint ?? "");
        setCode(typeof state.code === "string" ? state.code.replace(/\D/g, "").slice(0, 6) : "");
      }
    } catch {
      window.sessionStorage.removeItem(persistedMfaKey);
    }
  }, [persistedMfaKey]);

  useEffect(() => {
    if (!persistedMfaKey) return;
    if (!codeSent || !sentChannel) {
      window.sessionStorage.removeItem(persistedMfaKey);
      return;
    }
    window.sessionStorage.setItem(
      persistedMfaKey,
      JSON.stringify({ sentChannel, codeSent, destinationHint, code }),
    );
  }, [code, codeSent, destinationHint, persistedMfaKey, sentChannel]);

  const refreshMfaState = useCallback(async () => {
    const checkId = ++mfaCheckId.current;
    if (!user || !staffRequired) {
      setVerifiedUserId(null);
      setLoading(false);
      return;
    }
    if (!codeSent) {
      setLoading(true);
      setError(null);
      setVerifiedUserId(null);
    }
    try {
      const { data: verified, error: verifyError } = await supabase.rpc("staff_email_mfa_verified");
      if (checkId !== mfaCheckId.current) return;
      if (verifyError) throw verifyError;
      if (codeSent) return;
      setVerifiedUserId(hasStaffEmailMfaVerification(verified) ? user.id : null);
    } catch (reason) {
      if (checkId !== mfaCheckId.current) return;
      if (!codeSent) {
        setVerifiedUserId(null);
        setError(reason instanceof Error ? reason.message : "Could not verify your MFA status.");
      }
    } finally {
      if (checkId === mfaCheckId.current && !codeSent) setLoading(false);
    }
  }, [codeSent, staffRequired, user]);

  useEffect(() => {
    void refreshMfaState();
  }, [refreshMfaState]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        mfaCheckId.current += 1;
        setLoading(false);
        setVerifiedUserId(null);
        setChannel("email");
        setSentChannel(null);
        setCode("");
        setCodeSent(false);
        setDestinationHint("");
        setError(null);
        return;
      }
      if (event === "SIGNED_IN") {
        setError(null);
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
        body: { action: "send", channel },
      });
      if (sendError) throw sendError;
      if (
        !data ||
        data.success !== true ||
        data.channel !== channel ||
        typeof data.destination_hint !== "string"
      ) {
        throw new Error("The verification code could not be sent.");
      }
      setSentChannel(channel);
      setDestinationHint(data.destination_hint);
      setCode("");
      setCodeSent(true);
    } catch (reason) {
      setError(await functionErrorMessage(reason, "Could not send the verification code."));
    } finally {
      setBusy(false);
    }
  }, [channel]);

  async function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sentChannel || code.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: verifyError } = await supabase.functions.invoke("staff-email-mfa", {
        body: { action: "verify", channel: sentChannel, code },
      });
      if (verifyError) throw verifyError;
      if (!data || data.success !== true) {
        throw new Error("That code was not accepted. Request a new code and try again.");
      }
      setCode("");
      await refreshMfaState();
      setCodeSent(false);
      setSentChannel(null);
      setDestinationHint("");
      if (persistedMfaKey) window.sessionStorage.removeItem(persistedMfaKey);
    } catch (reason) {
      setError(await functionErrorMessage(reason, "The verification code was not accepted."));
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
            Choose where to receive your one-time code. Only the code from your selected channel is
            required.
          </p>
        </div>

        {codeSent ? (
          <>
            <p className="text-sm text-muted-foreground">
              A code was sent by {sentChannel === "email" ? "email" : "SMS"} to{" "}
              <span className="font-medium">{destinationHint}</span>. It expires in 10 minutes.
            </p>
            <form onSubmit={(event) => void verifyCode(event)} className="space-y-3">
              <label htmlFor="staff-mfa-code" className="text-sm font-medium">
                6-digit {sentChannel === "email" ? "email" : "SMS"} code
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
                onPaste={(event) => {
                  const pastedText = event.clipboardData.getData("text");
                  const pastedCode =
                    sentChannel === "email"
                      ? extractEmailMfaCode(pastedText)
                      : extractSmsMfaCode(pastedText);
                  if (pastedCode) {
                    event.preventDefault();
                    setCode(pastedCode);
                  }
                }}
                required
              />
              <p className="text-xs text-muted-foreground">
                Use only this code. Never share it with anyone.
              </p>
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
            <Button
              className="w-full"
              type="button"
              variant="outline"
              onClick={() => {
                setCodeSent(false);
                setSentChannel(null);
                setDestinationHint("");
                setCode("");
                setError(null);
              }}
              disabled={busy}
            >
              Change delivery method
            </Button>
          </>
        ) : (
          <div className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Send code by</legend>
              <RadioGroup
                aria-label="Verification delivery method"
                value={channel}
                disabled={busy}
                onValueChange={(value) => {
                  if (value === "email" || value === "sms") setChannel(value);
                }}
                className="grid grid-cols-2 gap-3"
              >
                {(["email", "sms"] as const).map((option) => (
                  <label
                    key={option}
                    htmlFor={`staff-mfa-channel-${option}`}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm"
                  >
                    <RadioGroupItem id={`staff-mfa-channel-${option}`} value={option} />
                    {option === "email" ? "Email" : "SMS"}
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
            <Button
              className="w-full"
              type="button"
              onClick={() => void sendCode()}
              disabled={busy}
            >
              {busy ? "Sending verification code…" : "Send verification code"}
            </Button>
          </div>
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
          If you cannot access the selected channel, contact the institute administrator through a
          verified channel.
        </p>
      </section>
    </div>
  );
}
