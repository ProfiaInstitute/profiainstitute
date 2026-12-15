import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

type SearchResult = Database["public"]["Functions"]["search_admin_records"]["Returns"][number];
const kindLabels: Record<string, string> = {
  academic_term: "Academic term",
  academic_year: "Academic year",
  announcement: "Announcement",
  application: "Application",
  article: "Article",
  course: "Course",
  course_unit: "Course unit",
  employee: "Employee",
  faq: "FAQ",
  fee: "Fee",
  hr_attendance: "Attendance",
  hr_candidate: "HR candidate",
  hr_leave: "Leave request",
  hr_review: "Performance review",
  hr_training: "Training",
  intake: "Intake",
  inventory_item: "Inventory item",
  inventory_movement: "Inventory movement",
  inventory_requisition: "Inventory requisition",
  payment: "Payment",
  result: "Result",
  staff: "Staff account",
  student: "Student",
};

export function AdminKeywordSearch({ onNavigate }: { onNavigate: (section: string) => void }) {
  const [keyword, setKeyword] = useState("");
  const searchMutation = useMutation({
    mutationFn: async (submittedKeyword: string) => {
      const { data, error } = await supabase.rpc("search_admin_records", {
        _keyword: submittedKeyword,
      });
      if (error) throw error;
      return data;
    },
    onError: (error) => {
      toast.error("Could not search system records", {
        description: error instanceof Error ? error.message : "The search request failed.",
      });
    },
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submittedKeyword = keyword.trim();
    const meaningfulLength = submittedKeyword.replace(/[^a-zA-Z0-9]/g, "").length;
    if (meaningfulLength < 3) {
      toast.error("Enter a keyword with at least three letters or numbers.");
      return;
    }
    searchMutation.mutate(submittedKeyword);
  }

  function clearSearch() {
    setKeyword("");
    searchMutation.reset();
  }

  return (
    <section className="border-b pb-3">
      <form className="flex max-w-3xl items-center gap-2" onSubmit={submit}>
        <label className="sr-only" htmlFor="admin-record-search">
          Search system records by keyword
        </label>
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="admin-record-search"
            autoComplete="off"
            className="h-9 border-border/70 bg-background pl-9 text-sm shadow-none"
            maxLength={100}
            placeholder="Search students, staff, courses, inventory…"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
        <Button className="h-9 shrink-0 px-3" type="submit" disabled={searchMutation.isPending}>
          <Search className="mr-2 h-4 w-4" aria-hidden="true" />
          {searchMutation.isPending ? "Searching…" : "Search"}
        </Button>
        {searchMutation.data && (
          <Button className="h-9 shrink-0" type="button" variant="outline" onClick={clearSearch}>
            Clear results
          </Button>
        )}
      </form>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Enter at least three letters or numbers. Search runs only when submitted, not while typing.
        Results respect your staff role.
      </p>
      {searchMutation.data && (
        <div className="mt-4 border-t pt-3">
          {searchMutation.data.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No records matched “{searchMutation.variables}”.
            </p>
          ) : (
            <>
              <p className="mb-2 text-xs text-muted-foreground">
                Showing up to {searchMutation.data.length} matching records.
              </p>
              <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {searchMutation.data.map((result: SearchResult) => (
                  <li key={`${result.kind}:${result.record_id}`}>
                    <button
                      type="button"
                      className="group flex h-full w-full items-start justify-between gap-3 rounded-lg border p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
                      onClick={() => onNavigate(result.section)}
                    >
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-brand">{result.title}</span>
                          <Badge variant="outline">
                            {kindLabels[result.kind] ?? result.kind.replaceAll("_", " ")}
                          </Badge>
                        </span>
                        <span className="mt-1 block break-words text-xs text-muted-foreground">
                          {result.subtitle}
                        </span>
                      </span>
                      <ArrowRight
                        aria-hidden="true"
                        className="mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
