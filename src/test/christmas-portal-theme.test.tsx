import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ChristmasPortalTheme } from "@/components/site/ChristmasPortalTheme";

describe("Christmas portal theme", () => {
  it("adds a festive welcome while preserving portal content", () => {
    render(
      <ChristmasPortalTheme>
        <main>Student dashboard</main>
      </ChristmasPortalTheme>,
    );

    expect(screen.getByRole("note")).toHaveTextContent("Merry Christmas from Profia Institute");
    expect(screen.getByRole("main")).toHaveTextContent("Student dashboard");
  });

  it("keeps snow, Santa's sleigh, trees, and bells decorative for assistive technology", () => {
    const { container } = render(
      <ChristmasPortalTheme>
        <div>Portal</div>
      </ChristmasPortalTheme>,
    );
    const snow = container.querySelector(".christmas-snow-layer");

    expect(snow?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll(".christmas-snowflake")).toHaveLength(38);
    expect(container.querySelectorAll(".christmas-welcome-tree")).toHaveLength(2);
    expect(container.querySelector(".christmas-sleigh")).not.toBeNull();
    expect(container.querySelectorAll(".christmas-welcome-bell")).toHaveLength(2);
  });

  it("automatically restores the default portal at midnight on January 1 in Kenya", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-31T23:59:59+03:00"));

    try {
      const { container } = render(
        <ChristmasPortalTheme>
          <main>Student dashboard</main>
        </ChristmasPortalTheme>,
      );

      expect(container.querySelector(".christmas-portal")).not.toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });

      expect(container.querySelector(".christmas-portal")).toBeNull();
      expect(screen.getByRole("main")).toHaveTextContent("Student dashboard");
    } finally {
      vi.useRealTimers();
    }
  });
});
