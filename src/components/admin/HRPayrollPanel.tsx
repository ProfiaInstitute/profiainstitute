import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, RefreshCw, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Tables } from "@/integrations/supabase/types";
import { formatKES } from "@/lib/site";
import { generatePayslipPdf } from "@/lib/payslip";

type Employee = Tables<"hr_employees">;
type StaffDirectoryEntry = Database["public"]["Functions"]["list_staff"]["Returns"][number];
type PayrollPeriod = Tables<"hr_payroll_periods">;
type PayrollEntry = Tables<"hr_payroll_entries">;

const fieldClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function employeeName(employee: Employee) {
  return [employee.first_name, employee.middle_name, employee.last_name].filter(Boolean).join(" ");
}

function payrollEmployeeName(employee: Employee, staffDirectory: StaffDirectoryEntry[]) {
  const account = staffDirectory.find((staff) => staff.user_id === employee.user_id);
  return account?.full_name.trim() || employeeName(employee);
}

function downloadPayrollCsv(
  period: PayrollPeriod,
  entries: PayrollEntry[],
  employees: Employee[],
  staffDirectory: StaffDirectoryEntry[],
) {
  const escapeCsv = (value: string | number) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const rows = entries.map((entry) => {
    const employee = employees.find((candidate) => candidate.id === entry.employee_id);
    return [
      period.name,
      period.period_start,
      period.period_end,
      period.pay_date,
      employee?.employee_number ?? "",
      employee ? payrollEmployeeName(employee, staffDirectory) : "",
      employee?.department ?? "",
      employee?.job_title ?? "",
      entry.basic_salary,
      entry.allowances,
      entry.overtime,
      entry.bonuses,
      entry.gross_pay,
      entry.other_deductions,
      entry.tax,
      entry.net_pay,
      entry.status,
      entry.payment_reference ?? "",
    ];
  });
  const header = [
    "Period",
    "Period start",
    "Period end",
    "Pay date",
    "Employee number",
    "Employee",
    "Department",
    "Job title",
    "Basic salary",
    "Allowances",
    "Overtime",
    "Bonuses",
    "Gross pay",
    "Other deductions",
    "Tax",
    "Net pay",
    "Status",
    "Payment reference",
  ];
  const csv = [header, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `payroll-${period.period_start}-${period.period_end}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function PayrollSection({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-5 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-6">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-primary/10 p-2 text-primary">{icon}</span>
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

export function HRPayrollPanel({
  employees,
  staffDirectory,
  userId,
}: {
  employees: Employee[];
  staffDirectory: StaffDirectoryEntry[];
  userId: string;
}) {
  const queryClient = useQueryClient();
  const [selectedPeriodId, setSelectedPeriodId] = useState("");
  const periodQuery = useQuery({
    queryKey: ["admin", "hr", "payroll-periods"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_payroll_periods")
        .select("*")
        .order("period_end", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data;
    },
  });
  const entriesQuery = useQuery({
    queryKey: ["admin", "hr", "payroll-entries", selectedPeriodId],
    enabled: Boolean(selectedPeriodId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_payroll_entries")
        .select("*")
        .eq("period_id", selectedPeriodId)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });
  const periods = periodQuery.data ?? [];
  const entries = entriesQuery.data ?? [];
  const selectedPeriod = periods.find((period) => period.id === selectedPeriodId) ?? null;
  const eligibleEmployees = employees.filter(
    (employee) => employee.status !== "exited" && employee.status !== "suspended",
  );
  const grossTotal = entries.reduce((sum, entry) => sum + entry.gross_pay, 0);
  const netTotal = entries.reduce((sum, entry) => sum + entry.net_pay, 0);
  const incompleteEntries = entries.filter((entry) => entry.basic_salary <= 0);

  const createPeriod = useMutation({
    mutationFn: async (form: FormData) => {
      const periodStart = String(form.get("period_start") ?? "");
      const periodEnd = String(form.get("period_end") ?? "");
      const payDate = String(form.get("pay_date") ?? "");
      const { data, error } = await supabase
        .from("hr_payroll_periods")
        .insert({
          name: String(form.get("name") ?? "").trim(),
          period_start: periodStart,
          period_end: periodEnd,
          pay_date: payDate,
          notes: String(form.get("notes") ?? "").trim() || null,
          created_by: userId,
        })
        .select("*")
        .single();
      if (error) throw error;
      return data;
    },
    onSuccess: async (period) => {
      toast.success("Payroll period created.");
      setSelectedPeriodId(period.id);
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "payroll-periods"] });
    },
    onError: (reason: Error) => toast.error(`Could not create payroll period: ${reason.message}`),
  });

  const generateEntries = useMutation({
    mutationFn: async () => {
      if (!selectedPeriod) throw new Error("Select a payroll period.");
      if (!eligibleEmployees.length) throw new Error("No active employee records are available.");
      const { error } = await supabase.from("hr_payroll_entries").upsert(
        eligibleEmployees.map((employee) => ({
          period_id: selectedPeriod.id,
          employee_id: employee.id,
          created_by: userId,
        })),
        { onConflict: "period_id,employee_id" },
      );
      if (error) throw error;
      const { error: periodError } = await supabase
        .from("hr_payroll_periods")
        .update({ status: "processing" })
        .eq("id", selectedPeriod.id);
      if (periodError) throw periodError;
    },
    onSuccess: async () => {
      toast.success("Payroll entries generated from current HR employees.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "hr", "payroll-periods"] }),
        queryClient.invalidateQueries({
          queryKey: ["admin", "hr", "payroll-entries", selectedPeriodId],
        }),
      ]);
    },
    onError: (reason: Error) => toast.error(`Could not generate payroll: ${reason.message}`),
  });

  const saveEntry = useMutation({
    mutationFn: async ({ entryId, form }: { entryId: string; form: FormData }) => {
      const values = {
        basic_salary: Number(form.get("basic_salary") ?? 0),
        allowances: Number(form.get("allowances") ?? 0),
        overtime: Number(form.get("overtime") ?? 0),
        bonuses: Number(form.get("bonuses") ?? 0),
        other_deductions: Number(form.get("other_deductions") ?? 0),
        tax: Number(form.get("tax") ?? 0),
        status: String(form.get("status") ?? "pending"),
        payment_reference: String(form.get("payment_reference") ?? "").trim() || null,
        notes: String(form.get("notes") ?? "").trim() || null,
      };
      if (
        Object.values(values).some(
          (value) => typeof value === "number" && (!Number.isFinite(value) || value < 0),
        )
      )
        throw new Error("Payroll amounts cannot be negative.");
      const gross = values.basic_salary + values.allowances + values.overtime + values.bonuses;
      if (gross < values.other_deductions + values.tax)
        throw new Error("Deductions and tax cannot exceed gross pay.");
      const { error } = await supabase.from("hr_payroll_entries").update(values).eq("id", entryId);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Payroll entry saved.");
      await queryClient.invalidateQueries({
        queryKey: ["admin", "hr", "payroll-entries", selectedPeriodId],
      });
    },
    onError: (reason: Error) => toast.error(`Could not save payroll entry: ${reason.message}`),
  });

  const approvePeriod = useMutation({
    mutationFn: async () => {
      if (!selectedPeriod) throw new Error("Select a payroll period.");
      if (!entries.length) throw new Error("Generate payroll entries before approval.");
      if (incompleteEntries.length)
        throw new Error("Set a basic salary for every payroll entry before approval.");
      const { error: entriesError } = await supabase
        .from("hr_payroll_entries")
        .update({ status: "approved" })
        .eq("period_id", selectedPeriod.id);
      if (entriesError) throw entriesError;
      const { error } = await supabase
        .from("hr_payroll_periods")
        .update({
          status: "approved",
          approved_by: userId,
          approved_at: new Date().toISOString(),
        })
        .eq("id", selectedPeriod.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Payroll approved.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "hr", "payroll-periods"] }),
        queryClient.invalidateQueries({
          queryKey: ["admin", "hr", "payroll-entries", selectedPeriodId],
        }),
      ]);
    },
    onError: (reason: Error) => toast.error(`Could not approve payroll: ${reason.message}`),
  });

  const markPaid = useMutation({
    mutationFn: async () => {
      if (!selectedPeriod) throw new Error("Select a payroll period.");
      const { error: entriesError } = await supabase
        .from("hr_payroll_entries")
        .update({ status: "paid" })
        .eq("period_id", selectedPeriod.id);
      if (entriesError) throw entriesError;
      const { error } = await supabase
        .from("hr_payroll_periods")
        .update({ status: "paid", paid_at: new Date().toISOString() })
        .eq("id", selectedPeriod.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Payroll marked as paid.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "hr", "payroll-periods"] }),
        queryClient.invalidateQueries({
          queryKey: ["admin", "hr", "payroll-entries", selectedPeriodId],
        }),
      ]);
    },
    onError: (reason: Error) => toast.error(`Could not mark payroll as paid: ${reason.message}`),
  });

  const publishPayslips = useMutation({
    mutationFn: async () => {
      if (!selectedPeriod) throw new Error("Select a payroll period.");
      if (selectedPeriod.status !== "paid")
        throw new Error("Mark the payroll paid before publishing payslips.");
      if (!entries.length) throw new Error("No payroll entries are available.");
      const uploadedPaths: string[] = [];
      try {
        for (const entry of entries) {
          const employee = employees.find((candidate) => candidate.id === entry.employee_id);
          if (!employee) throw new Error("A payroll employee record could not be found.");
          const filePath = `${employee.id}/${selectedPeriod.id}-${selectedPeriod.period_start}-payslip.pdf`;
          const pdf = generatePayslipPdf(selectedPeriod, employee, entry);
          const { error: uploadError } = await supabase.storage
            .from("hr-payslips")
            .upload(filePath, pdf, {
              contentType: "application/pdf",
              upsert: true,
            });
          if (uploadError) throw uploadError;
          uploadedPaths.push(filePath);
          const { error: documentError } = await supabase.from("hr_payslip_documents").upsert(
            {
              period_id: selectedPeriod.id,
              employee_id: employee.id,
              file_name: `${employee.employee_number}-${selectedPeriod.period_start}-payslip.pdf`,
              file_path: filePath,
              generated_at: new Date().toISOString(),
              created_by: userId,
            },
            { onConflict: "period_id,employee_id" },
          );
          if (documentError) throw documentError;
        }
        const { error } = await supabase
          .from("hr_payroll_periods")
          .update({
            payslip_generated_at: new Date().toISOString(),
            payslip_published_at: new Date().toISOString(),
          })
          .eq("id", selectedPeriod.id);
        if (error) throw error;
      } catch (error) {
        if (uploadedPaths.length) {
          const { error: cleanupError } = await supabase.storage
            .from("hr-payslips")
            .remove(uploadedPaths);
          if (cleanupError)
            console.error("Could not clean up partially generated payslips:", cleanupError);
        }
        throw error;
      }
    },
    onSuccess: async () => {
      toast.success("Payslips generated and published for all payroll employees.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "payroll-periods"] });
    },
    onError: (reason: Error) => toast.error(`Could not publish payslips: ${reason.message}`),
  });

  function submitPeriod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    createPeriod.mutate(new FormData(event.currentTarget));
  }

  return (
    <PayrollSection
      title="Payroll"
      description="Create payroll periods, generate entries from current HR employees, edit amounts, approve the payroll, and mark it paid."
      icon={<Wallet className="h-5 w-5" />}
    >
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={submitPeriod}>
        <Input name="name" placeholder="Payroll period name" required />
        <Input name="period_start" type="date" aria-label="Period start" required />
        <Input name="period_end" type="date" aria-label="Period end" required />
        <Input name="pay_date" type="date" aria-label="Pay date" required />
        <Button type="submit" disabled={createPeriod.isPending}>
          {createPeriod.isPending ? "Creating…" : "Create payroll period"}
        </Button>
        <Input
          name="notes"
          placeholder="Period notes (optional)"
          className="sm:col-span-2 lg:col-span-5"
        />
      </form>

      {periodQuery.isLoading && (
        <p className="text-sm text-muted-foreground">Loading payroll periods…</p>
      )}
      {periodQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load payroll periods: {periodQuery.error.message}
        </p>
      )}

      {!!periods.length && (
        <div className="grid gap-3 rounded-lg border border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm font-medium lg:col-span-2">
            Payroll period
            <select
              className={`${selectClass} mt-1`}
              value={selectedPeriodId}
              onChange={(event) => setSelectedPeriodId(event.target.value)}
            >
              <option value="">Select period</option>
              {periods.map((period) => (
                <option key={period.id} value={period.id}>
                  {period.name} · {period.period_start} to {period.period_end}
                </option>
              ))}
            </select>
          </label>
          {selectedPeriod && (
            <>
              <div>
                <p className="text-xs text-muted-foreground">Status</p>
                <Badge className="mt-1">{selectedPeriod.status}</Badge>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Pay date</p>
                <p className="mt-1 text-sm font-medium">{selectedPeriod.pay_date}</p>
              </div>
            </>
          )}
        </div>
      )}

      {selectedPeriod && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{selectedPeriod.name}</p>
              <p className="text-sm text-muted-foreground">
                {selectedPeriod.period_start} to {selectedPeriod.period_end} ·{" "}
                {eligibleEmployees.length} eligible HR employees
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={
                  generateEntries.isPending ||
                  eligibleEmployees.length === 0 ||
                  selectedPeriod.status === "approved" ||
                  selectedPeriod.status === "paid"
                }
                onClick={() => generateEntries.mutate()}
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                {generateEntries.isPending ? "Generating…" : "Generate from HR employees"}
              </Button>
              {!!entries.length && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    downloadPayrollCsv(selectedPeriod, entries, employees, staffDirectory)
                  }
                >
                  <Download className="mr-2 h-4 w-4" />
                  Export CSV
                </Button>
              )}
              <Button
                type="button"
                disabled={
                  approvePeriod.isPending ||
                  selectedPeriod.status === "approved" ||
                  selectedPeriod.status === "paid" ||
                  !entries.length ||
                  incompleteEntries.length > 0
                }
                onClick={() => approvePeriod.mutate()}
              >
                <Check className="mr-2 h-4 w-4" />
                Approve payroll
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  markPaid.isPending ||
                  selectedPeriod.status !== "approved" ||
                  entries.some((entry) => entry.status !== "approved")
                }
                onClick={() => markPaid.mutate()}
              >
                Mark paid
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={
                  publishPayslips.isPending ||
                  selectedPeriod.status !== "paid" ||
                  selectedPeriod.payslip_published_at !== null ||
                  !entries.length
                }
                onClick={() => publishPayslips.mutate()}
              >
                <Download className="mr-2 h-4 w-4" />
                {publishPayslips.isPending
                  ? "Generating payslips…"
                  : selectedPeriod.payslip_published_at
                    ? "Payslips published"
                    : "Publish payslips"}
              </Button>
            </div>
          </div>

          {!!entries.length && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Employees</p>
                <p className="mt-1 text-lg font-semibold">{entries.length}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Gross payroll</p>
                <p className="mt-1 text-lg font-semibold">{formatKES(grossTotal)}</p>
              </div>
              <div className="rounded-lg border border-border p-3">
                <p className="text-xs text-muted-foreground">Net payroll</p>
                <p className="mt-1 text-lg font-semibold">{formatKES(netTotal)}</p>
              </div>
            </div>
          )}

          {entriesQuery.isLoading && (
            <p className="text-sm text-muted-foreground">Loading payroll entries…</p>
          )}
          {entriesQuery.error && (
            <p role="alert" className="text-sm text-destructive">
              Could not load payroll entries: {entriesQuery.error.message}
            </p>
          )}
          {!entriesQuery.isLoading && !entriesQuery.error && entries.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No payroll entries yet. Generate them from the current HR employee list.
            </p>
          )}

          {!!entries.length && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[1180px] text-left text-sm">
                <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="p-3">Employee</th>
                    <th className="p-3">Basic</th>
                    <th className="p-3">Allowances</th>
                    <th className="p-3">Overtime</th>
                    <th className="p-3">Bonus</th>
                    <th className="p-3">Deductions</th>
                    <th className="p-3">Tax</th>
                    <th className="p-3">Net pay</th>
                    <th className="p-3">Status</th>
                    <th className="p-3">Reference</th>
                    <th className="p-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => {
                    const employee = employees.find(
                      (candidate) => candidate.id === entry.employee_id,
                    );
                    return (
                      <tr key={entry.id} className="border-t border-border align-top">
                        <td className="p-3">
                          <strong>
                            {employee
                              ? payrollEmployeeName(employee, staffDirectory)
                              : "Employee unavailable"}
                          </strong>
                          <br />
                          <span className="text-xs text-muted-foreground">
                            {employee?.employee_number ?? "No employee number"} ·{" "}
                            {employee?.department ?? "No department"}
                          </span>
                        </td>
                        <td className="p-3" colSpan={10}>
                          <form
                            className="grid min-w-[970px] grid-cols-[repeat(6,minmax(110px,1fr))_repeat(2,minmax(120px,1fr))_minmax(120px,1fr)_80px]"
                            onSubmit={(event) => {
                              event.preventDefault();
                              saveEntry.mutate({
                                entryId: entry.id,
                                form: new FormData(event.currentTarget),
                              });
                            }}
                          >
                            <Input
                              name="basic_salary"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.basic_salary}
                              aria-label="Basic salary"
                            />
                            <Input
                              name="allowances"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.allowances}
                              aria-label="Allowances"
                            />
                            <Input
                              name="overtime"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.overtime}
                              aria-label="Overtime"
                            />
                            <Input
                              name="bonuses"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.bonuses}
                              aria-label="Bonuses"
                            />
                            <Input
                              name="other_deductions"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.other_deductions}
                              aria-label="Other deductions"
                            />
                            <Input
                              name="tax"
                              type="number"
                              step="0.01"
                              min="0"
                              defaultValue={entry.tax}
                              aria-label="Tax"
                            />
                            <div className="flex items-center px-2 text-sm font-semibold">
                              {formatKES(entry.net_pay)}
                            </div>
                            <select
                              name="status"
                              className={fieldClass}
                              defaultValue={entry.status}
                              aria-label="Payroll entry status"
                            >
                              <option value="pending">Pending</option>
                              <option value="approved">Approved</option>
                              <option value="paid">Paid</option>
                            </select>
                            <Input
                              name="payment_reference"
                              defaultValue={entry.payment_reference ?? ""}
                              placeholder="Reference"
                              aria-label="Payment reference"
                            />
                            <Button type="submit" size="sm" disabled={saveEntry.isPending}>
                              Save
                            </Button>
                            <Input
                              name="notes"
                              defaultValue={entry.notes ?? ""}
                              placeholder="Notes"
                              aria-label="Payroll notes"
                              className="col-span-10"
                            />
                          </form>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </PayrollSection>
  );
}
