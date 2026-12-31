import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useRoles, useUser } from "@/lib/auth";
import type { Tables } from "@/integrations/supabase/types";

type AcademicYear = Tables<"academic_years">;
type AcademicTerm = Tables<"academic_terms">;
type YearDraft = {
  name: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};
type TermDraft = {
  academicYearId: string;
  name: string;
  semesterNumber: string;
  startsOn: string;
  endsOn: string;
  isCurrent: boolean;
};

const emptyYear: YearDraft = { name: "", startsOn: "", endsOn: "", isCurrent: false };
const emptyTerm: TermDraft = {
  academicYearId: "",
  name: "",
  semesterNumber: "",
  startsOn: "",
  endsOn: "",
  isCurrent: false,
};

export function AcademicCalendarPanel() {
  const { user } = useUser();
  const rolesQuery = useRoles(user?.id);
  const canManage = rolesQuery.data?.some((role) =>
    ["super_admin", "academic_admin"].includes(role),
  );
  const queryClient = useQueryClient();
  const [yearDraft, setYearDraft] = useState(emptyYear);
  const [editingYearId, setEditingYearId] = useState<string | null>(null);
  const [termDraft, setTermDraft] = useState(emptyTerm);
  const [editingTermId, setEditingTermId] = useState<string | null>(null);
  const [savingYear, setSavingYear] = useState(false);
  const [savingTerm, setSavingTerm] = useState(false);
  const calendarQuery = useQuery({
    queryKey: ["admin", "academic-calendar"],
    queryFn: async () => {
      const [years, terms, registrations] = await Promise.all([
        supabase
          .from("academic_years")
          .select("id,name,is_current,starts_on,ends_on")
          .order("name", { ascending: false }),
        supabase
          .from("academic_terms")
          .select(
            "id,academic_year_id,name,semester_number,starts_on,ends_on,is_current,created_by,created_at,updated_at",
          )
          .order("starts_on", { ascending: false }),
        supabase.rpc("get_academic_term_registration_counts"),
      ]);
      if (years.error) throw years.error;
      if (terms.error) throw terms.error;
      if (registrations.error) throw registrations.error;
      return { years: years.data, terms: terms.data, registrationCounts: registrations.data };
    },
  });

  async function refreshCalendar() {
    await queryClient.invalidateQueries({ queryKey: ["admin", "academic-calendar"] });
  }

  async function saveYear(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!yearDraft.name.trim() || !yearDraft.startsOn || !yearDraft.endsOn) {
      toast.error("Enter the academic year name, start date, and end date.");
      return;
    }
    if (yearDraft.endsOn < yearDraft.startsOn) {
      toast.error("The academic year end date must be on or after its start date.");
      return;
    }
    setSavingYear(true);
    const { error } = await supabase.rpc("save_academic_year", {
      _year_id: editingYearId,
      _name: yearDraft.name.trim(),
      _starts_on: yearDraft.startsOn,
      _ends_on: yearDraft.endsOn,
      _is_current: yearDraft.isCurrent,
    });
    setSavingYear(false);
    if (error) {
      toast.error("Could not save academic year", { description: error.message });
      return;
    }
    toast.success(editingYearId ? "Academic year updated" : "Academic year created");
    setYearDraft(emptyYear);
    setEditingYearId(null);
    await refreshCalendar();
  }

  async function saveTerm(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !termDraft.academicYearId ||
      !termDraft.name.trim() ||
      !termDraft.semesterNumber ||
      !termDraft.startsOn ||
      !termDraft.endsOn
    ) {
      toast.error("Choose an academic year, semester, term name, and dates.");
      return;
    }
    if (termDraft.endsOn < termDraft.startsOn) {
      toast.error("The term end date must be on or after its start date.");
      return;
    }
    setSavingTerm(true);
    const { error } = await supabase.rpc("save_academic_term_with_semester", {
      _term_id: editingTermId,
      _academic_year_id: termDraft.academicYearId,
      _name: termDraft.name.trim(),
      _starts_on: termDraft.startsOn,
      _ends_on: termDraft.endsOn,
      _is_current: termDraft.isCurrent,
      _semester_number: Number(termDraft.semesterNumber),
    });
    setSavingTerm(false);
    if (error) {
      toast.error("Could not save academic term", { description: error.message });
      return;
    }
    toast.success(editingTermId ? "Academic term updated" : "Academic term created");
    setTermDraft(emptyTerm);
    setEditingTermId(null);
    await refreshCalendar();
  }

  function editYear(
    year: Pick<AcademicYear, "ends_on" | "id" | "is_current" | "name" | "starts_on">,
  ) {
    setEditingYearId(year.id);
    setYearDraft({
      name: year.name,
      startsOn: year.starts_on ?? "",
      endsOn: year.ends_on ?? "",
      isCurrent: year.is_current,
    });
  }

  function editTerm(term: AcademicTerm) {
    setEditingTermId(term.id);
    setTermDraft({
      academicYearId: term.academic_year_id,
      name: term.name,
      semesterNumber: term.semester_number?.toString() ?? "",
      startsOn: term.starts_on,
      endsOn: term.ends_on,
      isCurrent: term.is_current,
    });
  }

  if (rolesQuery.isLoading || calendarQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading academic calendar…</p>;
  }
  if (rolesQuery.error || calendarQuery.error) {
    const error = rolesQuery.error ?? calendarQuery.error;
    return (
      <section role="alert" className="rounded-xl border border-destructive/30 bg-card p-5">
        <p className="text-sm text-destructive">
          Could not load the academic calendar: {error?.message}
        </p>
        <Button
          className="mt-3"
          size="sm"
          variant="outline"
          onClick={() => void calendarQuery.refetch()}
        >
          Retry
        </Button>
      </section>
    );
  }

  const years = calendarQuery.data?.years ?? [];
  const terms = calendarQuery.data?.terms ?? [];
  const registrationCounts = new Map(
    (calendarQuery.data?.registrationCounts ?? []).map((row) => [
      row.academic_term_id,
      row.registration_count,
    ]),
  );
  const yearNameById = new Map(years.map((year) => [year.id, year.name]));
  if (!canManage) {
    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-semibold text-brand">Academic calendar access required</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Only academic administrators and Super Admins can manage academic dates.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <div className="flex items-center gap-3">
          <CalendarDays className="h-6 w-6 text-primary" />
          <div>
            <h2 className="font-semibold text-brand">Academic calendar</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Set the date range for each academic year and its semesters or terms. Only one
              academic term can be marked current.
            </p>
          </div>
        </div>
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <form className="space-y-4 rounded-xl border bg-card p-5" onSubmit={saveYear}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold text-brand">
              {editingYearId ? "Edit academic year" : "Add academic year"}
            </h3>
            {editingYearId && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditingYearId(null);
                  setYearDraft(emptyYear);
                }}
              >
                <X /> Cancel
              </Button>
            )}
          </div>
          <label className="block space-y-1.5 text-sm font-medium">
            Academic year name
            <Input
              required
              maxLength={40}
              placeholder="2027"
              value={yearDraft.name}
              onChange={(event) =>
                setYearDraft((current) => ({ ...current, name: event.target.value }))
              }
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm font-medium">
              Start date
              <Input
                type="date"
                required
                value={yearDraft.startsOn}
                onChange={(event) =>
                  setYearDraft((current) => ({ ...current, startsOn: event.target.value }))
                }
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              End date
              <Input
                type="date"
                required
                min={yearDraft.startsOn || undefined}
                value={yearDraft.endsOn}
                onChange={(event) =>
                  setYearDraft((current) => ({ ...current, endsOn: event.target.value }))
                }
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={yearDraft.isCurrent}
              onChange={(event) =>
                setYearDraft((current) => ({ ...current, isCurrent: event.target.checked }))
              }
            />
            Set as current academic year
          </label>
          <Button type="submit" disabled={savingYear}>
            {savingYear ? "Saving…" : editingYearId ? "Save academic year" : "Add academic year"}
          </Button>
        </form>

        <form className="space-y-4 rounded-xl border bg-card p-5" onSubmit={saveTerm}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold text-brand">
              {editingTermId ? "Edit term dates" : "Add semester / term"}
            </h3>
            {editingTermId && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditingTermId(null);
                  setTermDraft(emptyTerm);
                }}
              >
                <X /> Cancel
              </Button>
            )}
          </div>
          <label className="block space-y-1.5 text-sm font-medium">
            Academic year
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3"
              required
              value={termDraft.academicYearId}
              onChange={(event) =>
                setTermDraft((current) => ({ ...current, academicYearId: event.target.value }))
              }
            >
              <option value="">Select an academic year</option>
              {years.map((year) => (
                <option key={year.id} value={year.id}>
                  {year.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            Registration semester
            <select
              className="h-10 w-full rounded-md border border-input bg-background px-3"
              required
              value={termDraft.semesterNumber}
              onChange={(event) =>
                setTermDraft((current) => ({ ...current, semesterNumber: event.target.value }))
              }
            >
              <option value="">Select a semester</option>
              <option value="1">Semester 1 (First)</option>
              <option value="2">Semester 2 (Second)</option>
              <option value="3">Semester 3 (Third)</option>
            </select>
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            Calendar term name
            <Input
              required
              maxLength={80}
              placeholder="Semester 1"
              value={termDraft.name}
              onChange={(event) =>
                setTermDraft((current) => ({ ...current, name: event.target.value }))
              }
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm font-medium">
              Start date
              <Input
                type="date"
                required
                min={
                  years.find((year) => year.id === termDraft.academicYearId)?.starts_on ?? undefined
                }
                max={
                  years.find((year) => year.id === termDraft.academicYearId)?.ends_on ?? undefined
                }
                value={termDraft.startsOn}
                onChange={(event) =>
                  setTermDraft((current) => ({ ...current, startsOn: event.target.value }))
                }
              />
            </label>
            <label className="block space-y-1.5 text-sm font-medium">
              End date
              <Input
                type="date"
                required
                min={termDraft.startsOn || undefined}
                max={
                  years.find((year) => year.id === termDraft.academicYearId)?.ends_on ?? undefined
                }
                value={termDraft.endsOn}
                onChange={(event) =>
                  setTermDraft((current) => ({ ...current, endsOn: event.target.value }))
                }
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={termDraft.isCurrent}
              onChange={(event) =>
                setTermDraft((current) => ({ ...current, isCurrent: event.target.checked }))
              }
            />
            Set as current academic term
          </label>
          <Button type="submit" disabled={savingTerm || years.length === 0}>
            {savingTerm ? "Saving…" : editingTermId ? "Save term dates" : "Add term"}
          </Button>
          {years.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Create an academic year before adding semesters or terms.
            </p>
          )}
        </form>
      </section>

      <section className="rounded-xl border bg-card p-5">
        <h3 className="font-semibold text-brand">Academic years</h3>
        {years.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No academic years have been configured.
          </p>
        ) : (
          <ul className="mt-3 divide-y">
            {years.map((year) => (
              <li key={year.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">
                    {year.name} {year.is_current && <Badge variant="secondary">Current</Badge>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {year.starts_on ?? "Start date not set"} – {year.ends_on ?? "End date not set"}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => editYear(year)}>
                  <Pencil /> Edit
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold text-brand">Semesters and terms</h3>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setEditingTermId(null);
              setTermDraft({
                ...emptyTerm,
                academicYearId: years.find((year) => year.is_current)?.id ?? years[0]?.id ?? "",
              });
            }}
          >
            <Plus /> New term
          </Button>
        </div>
        {terms.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No terms have been configured.</p>
        ) : (
          <ul className="mt-3 divide-y">
            {terms.map((term) => (
              <li key={term.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">
                    {term.name} · {yearNameById.get(term.academic_year_id) ?? "Academic year"}{" "}
                    {term.is_current && <Badge variant="secondary">Current</Badge>}
                    {term.semester_number && (
                      <Badge variant="outline">Semester {term.semester_number}</Badge>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {term.starts_on} – {term.ends_on} · {registrationCounts.get(term.id) ?? 0}{" "}
                    student registrations
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => editTerm(term)}>
                  <Pencil /> Edit dates
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
