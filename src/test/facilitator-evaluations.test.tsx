import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RequiredFacilitatorEvaluations } from "@/components/student/StudentPortal";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

type PendingEvaluation =
  Database["public"]["Functions"]["get_my_pending_facilitator_evaluations"]["Returns"][number];

describe("RequiredFacilitatorEvaluations", () => {
  const rpc = vi.mocked(supabase.rpc);
  const evaluation: PendingEvaluation = {
    period_id: "period-1",
    academic_year: "2027",
    term_label: "Semester 1",
    facilitator_id: "facilitator-1",
    facilitator_name: "Alex Facilitator",
    unit_id: "unit-1",
    unit_title: "Applied Communication",
  };

  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: "response-1", error: null } as never);
  });

  it("requires ratings for all five criteria and submits the selected facilitator/unit", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <RequiredFacilitatorEvaluations
          studentName="Taylor Student"
          evaluation={evaluation}
          remainingCount={1}
          onSignOut={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText("Alex Facilitator")).toBeVisible();
    const ratings = [
      ["Punctuality and time management", "5"],
      ["Clarity and delivery of learning content", "4"],
      ["Respectful and fair treatment of students", "5"],
      ["Communication and learner support", "4"],
      ["Overall facilitator rating", "5"],
    ] as const;
    for (const [label, value] of ratings) {
      const input = screen.getByLabelText(label);
      expect(input).toBeRequired();
      fireEvent.change(input, { target: { value } });
    }
    fireEvent.change(screen.getByLabelText("Suggestions or comments (optional)"), {
      target: { value: "Clear explanations and helpful examples." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit and continue" }));

    await waitFor(() => {
      expect(rpc).toHaveBeenCalledWith("submit_my_facilitator_evaluation", {
        _period_id: "period-1",
        _facilitator_id: "facilitator-1",
        _unit_id: "unit-1",
        _punctuality: 5,
        _content_delivery: 4,
        _student_treatment: 5,
        _communication_support: 4,
        _overall_rating: 5,
        _comments: "Clear explanations and helpful examples.",
      });
    });
  });
});
