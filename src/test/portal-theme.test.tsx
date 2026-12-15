import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { PortalThemeProvider, PortalThemeToggle } from "@/components/site/PortalThemeProvider";

describe("Portal theme", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("toggles and saves the selected theme", () => {
    const { container } = render(
      <PortalThemeProvider>
        <PortalThemeToggle />
      </PortalThemeProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Switch to dark mode" }));

    expect(container.firstElementChild).toHaveAttribute("data-portal-theme", "dark");
    expect(screen.getByRole("button", { name: "Switch to light mode" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(window.localStorage.getItem("profia-portal-theme")).toBe("dark");
  });

  it("restores the saved theme when a portal opens", async () => {
    window.localStorage.setItem("profia-portal-theme", "dark");
    const { container } = render(
      <PortalThemeProvider>
        <PortalThemeToggle />
      </PortalThemeProvider>,
    );

    await waitFor(() => {
      expect(container.firstElementChild).toHaveAttribute("data-portal-theme", "dark");
    });
  });
});
