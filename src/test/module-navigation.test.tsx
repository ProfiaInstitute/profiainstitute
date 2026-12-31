import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LayoutDashboard, Settings } from "lucide-react";
import { ModuleNavigation } from "@/components/admin/ModuleNavigation";

describe("ModuleNavigation", () => {
  it("renders and selects a module subsection", () => {
    const onSelect = vi.fn();
    render(
      <ModuleNavigation
        label="Example module views"
        activeId="overview"
        items={[
          { id: "overview", label: "Overview", icon: LayoutDashboard },
          { id: "settings", label: "Settings", icon: Settings },
        ]}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("navigation", { name: "Example module views" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(onSelect).toHaveBeenCalledWith("settings");
  });
});
