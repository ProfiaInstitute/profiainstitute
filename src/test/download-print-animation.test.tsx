import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DownloadPrintAnimation } from "@/components/site/DownloadPrintAnimation";
import { printWithAnimation } from "@/lib/print-document";

afterEach(() => vi.useRealTimers());

describe("document print animation", () => {
  it("shows a sticker printer preview before opening the print dialog", () => {
    vi.useFakeTimers();
    const print = vi.fn();
    render(<DownloadPrintAnimation />);

    act(() => printWithAnimation("Computer asset sticker", print));

    expect(screen.getByText("Sending to printer")).toBeInTheDocument();
    expect(document.querySelector(".document-print-paper-sticker")).toBeInTheDocument();
    expect(print).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(550));

    expect(print).toHaveBeenCalledOnce();
  });

  it("shows the download animation for a sticker download", () => {
    render(
      <>
        <button type="button">Download sticker</button>
        <DownloadPrintAnimation />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download sticker" }));

    expect(screen.getByText("Preparing download")).toBeInTheDocument();
    expect(document.querySelector(".document-print-paper-sticker")).toBeInTheDocument();
  });
});
