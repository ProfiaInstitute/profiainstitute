import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MailCheck, ShieldCheck, UserRoundCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useRoles, useUser } from "@/lib/auth";
import type { Database, Tables } from "@/integrations/supabase/types";
import { useAdminPanelActive } from "@/components/admin/admin-panel-visibility-context";

type EvaluationPeriod = Tables<"facilitator_evaluation_periods">;
type AcademicYear = Pick<Tables<"academic_years">, "id" | "is_current" | "name">;
type AcademicTerm = Pick<
  Tables<"academic_terms">,
  "academic_year_id" | "ends_on" | "id" | "is_current" | "name" | "starts_on"
>;
type EvaluationResult =
  Database["public"]["Functions"]["get_facilitator_evaluation_results"]["Returns"][number];

type StaffOption = {
  id: string;
  name: string;
  email: string | null;
  roles: string[];
};

async function fetchEvaluationData(canManageAccess: boolean) {
  const { data: canView, error: accessError } = await supabase.rpc(
    "can_view_facilitator_evaluations",
  );
  if (accessError) throw accessError;
  if (!canView) {
    return {
      canView: false,
      years: [],
      periods: [],
      results: [],
      terms: [],
      staff: [],
      viewers: [],
    };
  }
  const [years, periods, results, terms] = await Promise.all([
    supabase
      .from("academic_years")
      .select("id,name,is_current")
      .order("name", { ascending: false }),
    supabase
      .from("facilitator_evaluation_periods")
      .select(
        "id,academic_year_id,academic_term_id,term_label,status,opened_by,opened_at,closed_at,invitation_sent_count,invitation_failed_count,invitation_sent_at,invitation_error,created_at",
      )
      .order("opened_at", { ascending: false }),
    supabase.rpc("get_facilitator_evaluation_results"),
    supabase
      .from("academic_terms")
      .select("id,academic_year_id,name,starts_on,ends_on,is_current")
      .order("starts_on", { ascending: false }),
  ]);
  if (years.error) throw years.error;
  if (periods.error) throw periods.error;
  if (results.error) throw results.error;
  if (terms.error) throw terms.error;

  let staff: StaffOption[] = [];
  let viewers: string[] = [];
  if (canManageAccess) {
    const [roles, grants] = await Promise.all([
      supabase
        .from("user_roles")
        .select("user_id,role")
        .in("role", ["admissions_admin", "academic_admin", "content_admin"]),
      supabase.from("facilitator_evaluation_viewers").select("user_id"),
    ]);
    if (roles.error) throw roles.error;
    if (grants.error) throw grants.error;
    const rolesByUser = new Map<string, string[]>();
    for (const row of roles.data) {
      const current = rolesByUser.get(row.user_id) ?? [];
      current.push(row.role);
      rolesByUser.set(row.user_id, current);
    }
    const ids = [...rolesByUser.keys()];
    const { data: profiles, error: profilesError } = ids.length
      ? await supabase.from("profiles").select("id,full_name,email").in("id", ids)
      : { data: [], error: null };
    if (profilesError) throw profilesError;
    staff = (profiles ?? []).map((profile) => ({
      id: profile.id,
      name: profile.full_name?.trim() || "Staff member",
      email: profile.email,
      roles: rolesByUser.get(profile.id) ?? [],
    }));
    viewers = grants.data.map((grant) => grant.user_id);
  }

  return {
    canView,
    years: years.data,
    periods: periods.data,
    results: results.data,
    terms: terms.data,
    staff,
    viewers,
  };
}

export function FacilitatorEvaluationPanel() {
  const adminPanelActive = useAdminPanelActive();
  const { user } = useUser();
  const rolesQuery = useRoles(user?.id);
  const isSuperAdmin = rolesQuery.data?.includes("super_admin") ?? false;
  const queryClient = useQueryClient();
  const [yearId, setYearId] = useState("");
  const [termId, setTermId] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const [busyPeriodId, setBusyPeriodId] = useState<string | null>(null);
  const [busyViewerId, setBusyViewerId] = useState<string | null>(null);
  const dataQuery = useQuery({
    queryKey: ["admin", "facilitator-evaluations", user?.id, isSuperAdmin],
    enabled: Boolean(
      user?.id && !rolesQuery.isLoading && !rolesQuery.isFetching && adminPanelActive,
    ),
    queryFn: () => fetchEvaluationData(isSuperAdmin),
  });

  useEffect(() => {
    if (yearId || !dataQuery.data?.years.length) return;
    const currentYear =
      dataQuery.data.years.find((year) => year.is_current) ?? dataQuery.data.years[0];
    if (currentYear) setYearId(currentYear.id);
  }, [dataQuery.data?.years, yearId]);

  useEffect(() => {
    if (selectedPeriodId || !dataQuery.data?.periods.length) return;
    const latestPeriod = dataQuery.data.periods[0];
    if (latestPeriod) setSelectedPeriodId(latestPeriod.id);
  }, [dataQuery.data?.periods, selectedPeriodId]);

  const availableTerms = useMemo(
    () => dataQuery.data?.terms.filter((term) => term.academic_year_id === yearId) ?? [],
    [dataQuery.data?.terms, yearId],
  );
  useEffect(() => {
    if (availableTerms.some((term) => term.id === termId)) return;
    const defaultTerm = availableTerms.find((term) => term.is_current) ?? availableTerms[0];
    setTermId(defaultTerm?.id ?? "");
  }, [availableTerms, termId]);

  const selectedPeriod = dataQuery.data?.periods.find((period) => period.id === selectedPeriodId);
  const periodResults = useMemo(
    () => dataQuery.data?.results.filter((result) => result.period_id === selectedPeriodId) ?? [],
    [dataQuery.data?.results, selectedPeriodId],
  );
  const periods = dataQuery.data?.periods ?? [];

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["admin", "facilitator-evaluations"] });
  }

  async function openEvaluationPeriod() {
    const term = availableTerms.find((item) => item.id === termId);
    if (!user?.id || !yearId || !term) {
      toast.error("Choose an academic year and a configured term.");
      return;
    }
    const normalizedTerm = term.name.trim();
    if (
      periods.some(
        (period) =>
          period.academic_year_id === yearId &&
          period.term_label.trim().toLocaleLowerCase() === normalizedTerm.toLocaleLowerCase(),
      )
    ) {
      toast.error("An evaluation period already exists for that academic year and term.");
      return;
    }
    setBusyPeriodId("new");
    const { data: period, error } = await supabase
      .from("facilitator_evaluation_periods")
      .insert({
        academic_year_id: yearId,
        academic_term_id: term.id,
        term_label: normalizedTerm,
        opened_by: user.id,
      })
      .select("id")
      .single();
    if (error || !period) {
      setBusyPeriodId(null);
      toast.error("Could not open evaluations", { description: error?.message });
      return;
    }
    setSelectedPeriodId(period.id);
    const { data, error: emailError } = await supabase.functions.invoke<{
      sent: number;
      failedOrUncertain: number;
      recipientCount: number;
    }>("send-facilitator-evaluation-invitations", { body: { periodId: period.id } });
    setBusyPeriodId(null);
    await refresh();
    if (emailError) {
      toast.error("Evaluations opened, but student invitations were not confirmed", {
        description: emailError.message,
      });
      return;
    }
    if (!data) {
      toast.error("Evaluations opened, but the email service returned no delivery summary.");
      return;
    }
    if (data.failedOrUncertain > 0) {
      toast.error("Some student invitations need attention", {
        description: `${data.sent} sent; ${data.failedOrUncertain} failed or uncertain.`,
      });
      return;
    }
    toast.success("Evaluation period opened", {
      description: `${data.sent} student invitation${data.sent === 1 ? "" : "s"} sent.`,
    });
  }

  async function sendInvitations(period: EvaluationPeriod) {
    setBusyPeriodId(period.id);
    const { data, error } = await supabase.functions.invoke<{
      sent: number;
      failedOrUncertain: number;
      recipientCount: number;
    }>("send-facilitator-evaluation-invitations", { body: { periodId: period.id } });
    setBusyPeriodId(null);
    await refresh();
    if (error) {
      toast.error("Could not send evaluation invitations", { description: error.message });
      return;
    }
    if (!data) {
      toast.error("The email service returned no delivery summary.");
      return;
    }
    if (data.failedOrUncertain > 0) {
      toast.error("Some invitations need attention", {
        description: `${data.sent} sent; ${data.failedOrUncertain} failed or uncertain.`,
      });
      return;
    }
    toast.success("Student invitations sent", {
      description: `${data.sent} invitation${data.sent === 1 ? "" : "s"} delivered to the email provider.`,
    });
  }

  async function closePeriod(period: EvaluationPeriod) {
    setBusyPeriodId(period.id);
    const { error } = await supabase
      .from("facilitator_evaluation_periods")
      .update({ status: "closed", closed_at: new Date().toISOString() })
      .eq("id", period.id);
    setBusyPeriodId(null);
    if (error) {
      toast.error("Could not close the evaluation period", { description: error.message });
      return;
    }
    toast.success("Evaluation period closed");
    await refresh();
  }

  async function changeViewer(staffId: string, isViewer: boolean) {
    setBusyViewerId(staffId);
    const result = isViewer
      ? await supabase.from("facilitator_evaluation_viewers").delete().eq("user_id", staffId)
      : await supabase.from("facilitator_evaluation_viewers").insert({ user_id: staffId });
    setBusyViewerId(null);
    if (result.error) {
      toast.error("Could not update evaluation access", { description: result.error.message });
      return;
    }
    toast.success(isViewer ? "Staff evaluation access removed" : "Staff evaluation access granted");
    await refresh();
  }

  if (rolesQuery.isLoading || dataQuery.isLoading)
    return <p className="text-sm text-muted-foreground">Loading facilitator evaluations…</p>;
  if (rolesQuery.error || dataQuery.error) {
    const error = rolesQuery.error ?? dataQuery.error;
    return (
      <section role="alert" className="rounded-xl border border-destructive/30 bg-card p-5">
        <p className="text-sm text-destructive">
          Could not load facilitator evaluations: {error?.message}
        </p>
        <Button
          className="mt-3"
          size="sm"
          variant="outline"
          onClick={() => void dataQuery.refetch()}
        >
          Retry
        </Button>
      </section>
    );
  }
  if (!dataQuery.data?.canView) {
    return (
      <section className="rounded-xl border bg-card p-5">
        <h2 className="font-semibold text-brand">Access restricted</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Only the Super Admin and staff members explicitly authorized by the Super Admin can view
          facilitator evaluation responses.
        </p>
      </section>
    );
  }

  const years: AcademicYear[] = dataQuery.data.years;
  const staff = dataQuery.data.staff;
  const viewers = new Set(dataQuery.data.viewers);
  const pendingInvitations = (period: EvaluationPeriod) =>
    period.status === "open" &&
    (period.invitation_failed_count > 0 || period.invitation_sent_at === null);

  return (
    <div className="space-y-6">
      <section className="rounded-xl border bg-card p-5">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2 text-primary">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-semibold text-brand">Facilitator evaluations</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Students evaluate only active facilitators assigned to their active course and level.
              Evaluations are mandatory while a term is open and are visible only to authorized
              staff.
            </p>
          </div>
        </div>
      </section>

      {isSuperAdmin && (
        <section className="rounded-xl border bg-card p-5">
          <h3 className="font-semibold text-brand">Open a term evaluation</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Configure the year and term dates first. The term name should match the semester value
            on course units; units without a semester are included in every term.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
            <label className="space-y-1 text-sm font-medium">
              Academic year
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3"
                value={yearId}
                onChange={(event) => {
                  setYearId(event.target.value);
                  setTermId("");
                }}
              >
                <option value="">Select an academic year</option>
                {years.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
                    {year.is_current ? " (current)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              Semester / term dates
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3"
                value={termId}
                onChange={(event) => setTermId(event.target.value)}
                disabled={!availableTerms.length}
              >
                <option value="">Select a configured term</option>
                {availableTerms.map((term) => (
                  <option key={term.id} value={term.id}>
                    {term.name} ({term.starts_on} – {term.ends_on})
                    {term.is_current ? " · current" : ""}
                  </option>
                ))}
              </select>
            </label>
            <Button
              className="self-end"
              disabled={!yearId || !termId || busyPeriodId === "new"}
              onClick={() => void openEvaluationPeriod()}
            >
              {busyPeriodId === "new" ? "Opening…" : "Open term"}
            </Button>
          </div>
        </section>
      )}

      {isSuperAdmin && (
        <section className="rounded-xl border bg-card p-5">
          <div className="flex items-center gap-2">
            <UserRoundCheck className="h-5 w-5 text-primary" />
            <h3 className="font-semibold text-brand">Authorized staff</h3>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Grant named response access to individual admissions, academic, or content staff
            accounts. Facilitators are not eligible for this access.
          </p>
          {staff.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No eligible staff accounts found.</p>
          ) : (
            <ul className="mt-4 divide-y">
              {staff.map((member) => {
                const hasAccess = viewers.has(member.id);
                return (
                  <li
                    key={member.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <p className="font-medium">{member.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {member.email || "No email address"} ·{" "}
                        {member.roles.map((role) => role.replaceAll("_", " ")).join(", ")}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant={hasAccess ? "outline" : "secondary"}
                      disabled={busyViewerId === member.id}
                      onClick={() => void changeViewer(member.id, hasAccess)}
                    >
                      {hasAccess ? "Remove access" : "Grant access"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      <section className="rounded-xl border bg-card p-5">
        <h3 className="font-semibold text-brand">Evaluation periods</h3>
        {!periods.length ? (
          <p className="mt-3 text-sm text-muted-foreground">
            No evaluation terms have been opened.
          </p>
        ) : (
          <div className="mt-3 space-y-3">
            {periods.map((period) => {
              const year = years.find((item) => item.id === period.academic_year_id);
              return (
                <article
                  key={period.id}
                  className={`rounded-lg border p-4 ${selectedPeriodId === period.id ? "border-primary/50 bg-primary/[0.03]" : ""}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <button
                      type="button"
                      className="text-left"
                      onClick={() => setSelectedPeriodId(period.id)}
                    >
                      <span className="font-semibold text-brand">
                        {period.term_label} · {year?.name ?? "Academic year"}
                      </span>
                      <span className="mt-1 block text-sm text-muted-foreground">
                        Opened {new Date(period.opened_at).toLocaleDateString()}
                      </span>
                    </button>
                    <Badge variant={period.status === "open" ? "secondary" : "outline"}>
                      {period.status}
                    </Badge>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <span>Invitations accepted by provider: {period.invitation_sent_count}</span>
                    {period.invitation_failed_count > 0 && (
                      <span className="text-destructive">
                        · {period.invitation_failed_count} failed or uncertain
                      </span>
                    )}
                  </div>
                  {period.invitation_error && (
                    <p className="mt-2 text-sm text-destructive">{period.invitation_error}</p>
                  )}
                  {isSuperAdmin && period.status === "open" && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {pendingInvitations(period) && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyPeriodId === period.id}
                          onClick={() => void sendInvitations(period)}
                        >
                          <MailCheck />
                          {busyPeriodId === period.id ? "Sending…" : "Retry invitations"}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyPeriodId === period.id}
                        onClick={() => void closePeriod(period)}
                      >
                        Close evaluations
                      </Button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-brand">Submitted responses</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Named responses are restricted to Super Admin and explicitly authorized staff.
            </p>
          </div>
          <label className="text-sm font-medium">
            Term
            <select
              className="ml-2 h-9 rounded-md border border-input bg-background px-3"
              value={selectedPeriodId}
              onChange={(event) => setSelectedPeriodId(event.target.value)}
            >
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.term_label} ·{" "}
                  {years.find((year) => year.id === period.academic_year_id)?.name ?? ""}
                </option>
              ))}
            </select>
          </label>
        </div>
        {selectedPeriod && (
          <p className="mt-3 text-sm">
            {periodResults.length} response{periodResults.length === 1 ? "" : "s"} for{" "}
            {selectedPeriod.term_label}.
          </p>
        )}
        {!periodResults.length ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No facilitator evaluations have been submitted for this selection.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {periodResults.map((result: EvaluationResult) => (
              <article key={result.response_id} className="rounded-lg border p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-brand">{result.facilitator_name}</p>
                    <p className="text-sm text-muted-foreground">
                      {result.unit_title} · {result.academic_year}, {result.term_label}
                    </p>
                    <p className="mt-1 text-sm">
                      Student: {result.student_name}
                      {result.student_email ? ` (${result.student_email})` : ""}
                    </p>
                  </div>
                  <span className="text-sm text-muted-foreground">
                    {new Date(result.submitted_at).toLocaleString()}
                  </span>
                </div>
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
                  <Rating label="Punctuality" value={result.punctuality} />
                  <Rating label="Content delivery" value={result.content_delivery} />
                  <Rating label="Student treatment" value={result.student_treatment} />
                  <Rating label="Communication & support" value={result.communication_support} />
                  <Rating label="Overall" value={result.overall_rating} />
                </dl>
                {result.comments && (
                  <p className="mt-3 whitespace-pre-wrap rounded-md bg-muted/50 p-3 text-sm">
                    {result.comments}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Rating({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between gap-3 rounded-md bg-muted/50 px-3 py-2">
      <dt>{label}</dt>
      <dd className="font-medium">{value}/5</dd>
    </div>
  );
}
