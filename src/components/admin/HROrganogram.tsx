import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Network, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { buildOrganogram, type OrganogramNode } from "@/lib/organogram";

type Employee = Tables<"hr_employees">;

const pageSize = 1000;

async function fetchAllPages<T>(
  fetchPage: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) return rows;
  }
}

function OrganogramBranch({ node }: { node: OrganogramNode }) {
  const [expanded, setExpanded] = useState(false);
  const hasChildren = node.children.length > 0;
  const content = (
    <div className="flex min-w-64 items-start gap-3 rounded-lg border border-border bg-card p-3 shadow-sm">
      <span className="mt-0.5 rounded-md bg-primary/10 p-2 text-primary">
        {node.kind === "student" ? <Users className="h-4 w-4" /> : <Network className="h-4 w-4" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          <span>{node.name}</span>
          {node.isLeadership && <Badge>Leadership</Badge>}
          {node.kind === "facilitator" && <Badge variant="outline">Facilitator</Badge>}
        </span>
        <span className="mt-1 block text-sm text-muted-foreground">
          {node.title} · {node.detail}
        </span>
        {hasChildren && (
          <span className="mt-2 block text-xs text-muted-foreground">
            {node.children.length}{" "}
            {node.kind === "employee" || node.kind === "facilitator"
              ? "direct reports or students"
              : "students"}
          </span>
        )}
      </span>
      {hasChildren && (
        <ChevronDown
          aria-hidden="true"
          className={`mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      )}
    </div>
  );

  return (
    <li className="space-y-3">
      {hasChildren ? (
        <button
          type="button"
          className="block rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {content}
        </button>
      ) : (
        content
      )}
      {hasChildren && expanded && (
        <ul className="ml-4 space-y-3 border-l border-border pl-4">
          {node.children.map((child) => (
            <OrganogramBranch key={child.id} node={child} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function HROrganogram({
  employees,
  loading,
  error,
}: {
  employees: Employee[];
  loading: boolean;
  error: Error | null;
}) {
  const dataQuery = useQuery({
    queryKey: ["admin", "hr", "organogram-data"],
    queryFn: async () => {
      const [students, assignments, selections] = await Promise.all([
        fetchAllPages((from, to) =>
          supabase
            .from("students")
            .select("id,first_name,middle_name,last_name,student_number")
            .eq("status", "active")
            .order("last_name")
            .order("id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("facilitator_unit_assignments")
            .select("facilitator_id,unit_id")
            .eq("active", true)
            .order("facilitator_id")
            .order("unit_id")
            .range(from, to),
        ),
        fetchAllPages((from, to) =>
          supabase
            .from("student_course_units")
            .select("student_id,unit_id")
            .order("student_id")
            .order("unit_id")
            .range(from, to),
        ),
      ]);
      const facilitatorIds = [...new Set(assignments.map((row) => row.facilitator_id))];
      const facilitators = (
        await Promise.all(
          Array.from({ length: Math.ceil(facilitatorIds.length / 500) }, (_, index) =>
            supabase
              .from("profiles")
              .select("id,full_name")
              .in("id", facilitatorIds.slice(index * 500, (index + 1) * 500)),
          ),
        )
      ).flatMap(({ data, error: profileError }) => {
        if (profileError) throw profileError;
        return data ?? [];
      });
      return { students, assignments, selections, facilitators };
    },
  });

  const roots = useMemo(
    () =>
      buildOrganogram(
        employees,
        dataQuery.data?.students ?? [],
        dataQuery.data?.assignments ?? [],
        dataQuery.data?.selections ?? [],
        dataQuery.data?.facilitators ?? [],
      ),
    [employees, dataQuery.data],
  );
  const currentEmployeeCount = employees.filter((employee) => employee.status !== "exited").length;
  const activeStudentCount = dataQuery.data?.students.length ?? 0;
  const chartLoading = loading || dataQuery.isLoading;
  const chartError = error ?? dataQuery.error;

  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-primary/10 p-2 text-primary">
          <Network className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold">Automatic school organogram</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Leadership and staff reporting lines are generated from employee records. Active
            students appear under facilitators assigned to their selected course units.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">{currentEmployeeCount} current staff</Badge>
        <Badge variant="outline">{activeStudentCount} active students</Badge>
      </div>

      {chartLoading ? (
        <p className="text-sm text-muted-foreground">Generating the school organogram…</p>
      ) : chartError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not generate the school organogram: {chartError.message}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-muted/20 p-4">
          <div className="min-w-max">
            <div className="mb-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
              <p className="font-semibold">Profia Institute</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {currentEmployeeCount} current staff · {activeStudentCount} active students
              </p>
            </div>
            {roots.length ? (
              <ul className="space-y-3 border-l border-border pl-4">
                {roots.map((node) => (
                  <OrganogramBranch key={node.id} node={node} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                No active staff or students are available to display.
              </p>
            )}
          </div>
        </div>
      )}
      {!chartLoading && !chartError && (
        <p className="text-xs text-muted-foreground">
          Expand a person or group to view direct reports and students. Students without a matching
          active teaching assignment appear in a separate group.
        </p>
      )}
    </section>
  );
}
