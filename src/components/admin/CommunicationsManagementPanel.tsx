import { useState } from "react";
import { History, Mail, MessageSquareText, Newspaper, WalletCards, Smartphone } from "lucide-react";
import { CommunicationsPanel } from "@/components/admin/CommunicationsPanel";
import { SmsCommunicationsPanel } from "@/components/admin/SmsCommunicationsPanel";
import { MobileSasaAccountPanel } from "@/components/admin/MobileSasaAccountPanel";
import { CommunicationsHistoryPanel } from "@/components/admin/CommunicationsHistoryPanel";
import { NewslettersPanel } from "@/components/admin/NewslettersPanel";

type CommunicationsView = "balance" | "topup" | "sms" | "emails" | "newsletters" | "sent";

const navigationItems: {
  value: CommunicationsView;
  label: string;
  icon: typeof WalletCards;
}[] = [
  { value: "balance", label: "Balance", icon: WalletCards },
  { value: "topup", label: "Top Up", icon: Smartphone },
  { value: "sms", label: "SMS", icon: MessageSquareText },
  { value: "emails", label: "Emails", icon: Mail },
  { value: "newsletters", label: "Newsletters", icon: Newspaper },
  { value: "sent", label: "Sent", icon: History },
];

export function CommunicationsManagementPanel() {
  const [activeView, setActiveView] = useState<CommunicationsView>("balance");

  return (
    <div className="space-y-5">
      <header className="rounded-xl border bg-card p-5 shadow-card">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Administration
          </p>
          <h1 className="mt-1 text-2xl font-semibold text-brand">Communications</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Manage Mobile Sasa credit and send school-wide email or SMS campaigns.
          </p>
        </div>
      </header>

      <nav
        aria-label="Communications views"
        className="flex w-full flex-wrap items-center gap-1 rounded-xl border bg-card p-1.5"
      >
        {navigationItems.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={activeView === value}
            onClick={() => setActiveView(value)}
            className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeView === value
                ? "bg-brand text-white shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </nav>

      <div>
        {activeView === "balance" && <MobileSasaAccountPanel view="balance" />}
        {activeView === "topup" && <MobileSasaAccountPanel view="topup" />}
        {activeView === "sms" && <SmsCommunicationsPanel />}
        {activeView === "emails" && <CommunicationsPanel />}
        {activeView === "newsletters" && <NewslettersPanel />}
        {activeView === "sent" && <CommunicationsHistoryPanel />}
      </div>
    </div>
  );
}
