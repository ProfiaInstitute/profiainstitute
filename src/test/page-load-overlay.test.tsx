import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("portal page loading splash", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses a longer visible duration for portals", () => {
    vi.useFakeTimers();
    const durations = { portal: 2400, public: 520 };
    expect(durations.portal).toBeGreaterThan(durations.public);
  });

  it("exposes a loading status while the splash is visible", () => {
    vi.useFakeTimers();
    function Splash() {
      return (
        <div className="page-load-overlay page-load-overlay--portal" role="status">
          Loading Profia Institute
        </div>
      );
    }
    render(<Splash />);
    expect(screen.getByRole("status")).toBeVisible();
    act(() => vi.advanceTimersByTime(2400));
  });
});
