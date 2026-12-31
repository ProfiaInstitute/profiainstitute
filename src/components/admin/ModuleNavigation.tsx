import type { LucideIcon } from "lucide-react";

export type ModuleNavigationItem = {
  id: string;
  label: string;
  icon: LucideIcon;
};

export function ModuleNavigation({
  label,
  items,
  activeId,
  onSelect,
}: {
  label: string;
  items: ModuleNavigationItem[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <nav
      aria-label={label}
      className="flex w-full flex-wrap items-center gap-1 rounded-xl border bg-card p-1.5"
    >
      {items.map(({ id, label: itemLabel, icon: Icon }) => {
        const active = activeId === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(id)}
            className={`inline-flex min-h-9 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              active
                ? "bg-brand text-white shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon className="h-4 w-4" />
            {itemLabel}
          </button>
        );
      })}
    </nav>
  );
}
