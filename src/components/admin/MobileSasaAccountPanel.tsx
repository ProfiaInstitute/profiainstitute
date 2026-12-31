import { useCallback, useEffect, useState, type FormEvent } from "react";
import { RefreshCw, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";

type AccountBalance = {
  smsBalance: number;
  walletBalance: number;
  emailBalance: number;
  internationalBalance: number;
  accountNumber: string | null;
};
type TopUpTarget = "units" | "wallet";

const functionVersion = "mobilesasa-account-2026-12-v1";

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isBalance(value: unknown): value is AccountBalance {
  return (
    !!value &&
    typeof value === "object" &&
    "smsBalance" in value &&
    isNonNegativeNumber(value.smsBalance) &&
    "walletBalance" in value &&
    isNonNegativeNumber(value.walletBalance) &&
    "emailBalance" in value &&
    isNonNegativeNumber(value.emailBalance) &&
    "internationalBalance" in value &&
    isNonNegativeNumber(value.internationalBalance) &&
    "accountNumber" in value &&
    (typeof value.accountNumber === "string" || value.accountNumber === null)
  );
}

function errorFromInvoke(error: unknown) {
  if (
    error &&
    typeof error === "object" &&
    "context" in error &&
    error.context instanceof Response
  ) {
    return error.context
      .clone()
      .json()
      .then((payload: unknown) => {
        if (
          payload &&
          typeof payload === "object" &&
          "functionVersion" in payload &&
          payload.functionVersion === functionVersion &&
          "error" in payload &&
          typeof payload.error === "string"
        ) {
          throw new Error(payload.error);
        }
        throw new Error(
          "The Mobile Sasa account function is outdated or returned an invalid response. Deploy the current mobilesasa-account function.",
        );
      });
  }
  throw error;
}

async function invokeAccount(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("mobilesasa-account", { body });
  if (error) await errorFromInvoke(error);
  if (
    !isRecord(data) ||
    !("functionVersion" in data) ||
    data["functionVersion"] !== functionVersion ||
    data["success"] !== true
  ) {
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : "The Mobile Sasa account function returned an invalid response.";
    throw new Error(message);
  }
  return data;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type MobileSasaAccountPanelProps = {
  view?: "all" | "balance" | "topup";
};

export function MobileSasaAccountPanel({ view = "all" }: MobileSasaAccountPanelProps) {
  const [balance, setBalance] = useState<AccountBalance | null>(null);
  const [phone, setPhone] = useState("");
  const [amount, setAmount] = useState("");
  const [target, setTarget] = useState<TopUpTarget>("units");
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [requestingPrompt, setRequestingPrompt] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadBalance = useCallback(async () => {
    setLoadingBalance(true);
    setLoadError(null);
    try {
      const result = await invokeAccount({ action: "balance" });
      if (!isBalance(result["balance"])) {
        throw new Error("Mobile Sasa returned an invalid balance.");
      }
      setBalance(result["balance"]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      setLoadError(message);
      toast.error("Could not load Mobile Sasa balances", { description: message });
    } finally {
      setLoadingBalance(false);
    }
  }, []);

  useEffect(() => {
    void loadBalance();
  }, [loadBalance]);

  async function requestPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountKes = Number(amount);
    if (!Number.isFinite(amountKes) || amountKes < 1 || amountKes > 250_000) {
      toast.error("Enter an amount between KES 1 and KES 250,000.");
      return;
    }
    const purpose = target === "units" ? "SMS units" : "wallet credit";
    if (
      !window.confirm(
        `Send a Mobile Sasa M-Pesa prompt for KES ${amountKes.toLocaleString("en-KE")} to ${phone.trim()} for ${purpose}?`,
      )
    ) {
      return;
    }

    setRequestingPrompt(true);
    try {
      await invokeAccount({ action: "stk-push", phone: phone.trim(), amount: amountKes, target });
      toast.success("M-Pesa prompt sent", {
        description:
          "The payer must approve the prompt before the balance is credited. Refresh balances after payment confirmation.",
      });
    } catch (error) {
      toast.error("Could not request M-Pesa prompt", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setRequestingPrompt(false);
    }
  }

  const formatUnits = (value: number) => new Intl.NumberFormat("en-KE").format(value);
  const formatKes = (value: number) =>
    `KES ${new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;

  return (
    <section className="space-y-5 rounded-xl border bg-card p-5 shadow-card">
      {view !== "topup" && (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-brand">
              {view === "balance" ? "Account balances" : "Mobile Sasa account"}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Current SMS, wallet, email, and international messaging credit.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={loadingBalance}
            onClick={() => void loadBalance()}
          >
            <RefreshCw className={loadingBalance ? "animate-spin" : ""} />
            {loadingBalance ? "Refreshing…" : "Refresh balances"}
          </Button>
        </div>
      )}

      {view !== "topup" && balance ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-live="polite">
          <BalanceCard label="SMS units" value={formatUnits(balance.smsBalance)} />
          <BalanceCard label="KES wallet" value={formatKes(balance.walletBalance)} />
          <BalanceCard label="Email credits" value={formatUnits(balance.emailBalance)} />
          <BalanceCard
            label="International SMS units"
            value={formatUnits(balance.internationalBalance)}
          />
        </div>
      ) : view !== "topup" && loadError ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
        >
          Could not load balances: {loadError}
        </p>
      ) : view !== "topup" ? (
        <p className="text-sm text-muted-foreground">Loading Mobile Sasa balances…</p>
      ) : null}
      {view !== "topup" && balance && loadError && (
        <p role="alert" className="text-sm text-destructive">
          Balance refresh failed: {loadError}
        </p>
      )}
      {view !== "topup" && balance?.accountNumber && (
        <p className="text-sm text-muted-foreground">
          Mobile Sasa paybill account reference:{" "}
          <span className="font-medium">{balance.accountNumber}</span>
        </p>
      )}

      {view !== "balance" && (
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(event) => void requestPrompt(event)}>
          {view === "topup" && (
            <div className="md:col-span-2">
              <h2 className="font-semibold text-brand">Top up via M-Pesa</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Send a Safaricom PIN prompt to fund SMS units or the Mobile Sasa KES wallet.
              </p>
            </div>
          )}
          <label className="grid gap-1.5 text-sm font-medium">
            Top-up destination
            <select
              className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm"
              value={target}
              disabled={requestingPrompt}
              onChange={(event) => setTarget(event.target.value as TopUpTarget)}
            >
              <option value="units">SMS units</option>
              <option value="wallet">KES wallet</option>
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium">
            Amount (KES)
            <Input
              type="number"
              min="1"
              max="250000"
              step="0.01"
              value={amount}
              disabled={requestingPrompt}
              onChange={(event) => setAmount(event.target.value)}
              required
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium md:col-span-2">
            Safaricom M-Pesa phone number
            <Input
              type="tel"
              autoComplete="tel"
              placeholder="0712345678"
              value={phone}
              disabled={requestingPrompt}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={50}
              required
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 md:col-span-2">
            <Button type="submit" disabled={requestingPrompt || !phone.trim() || !amount}>
              <Wallet />
              {requestingPrompt ? "Requesting prompt…" : "Send M-Pesa prompt"}
            </Button>
            <p className="text-xs text-muted-foreground">
              KES 1–250,000 per prompt. A successful request only sends the PIN prompt; balances
              update after the payer approves it. The Mobile Sasa API token must include the
              <code className="mx-1 rounded bg-muted px-1">team:wallet:topup</code> scope.
            </p>
          </div>
        </form>
      )}
    </section>
  );
}

function BalanceCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
