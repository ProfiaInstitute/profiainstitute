import { useQuery } from "@tanstack/react-query";
import { Download, FileText } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

type PayslipDocument = Tables<"hr_payslip_documents">;
type PayrollPeriod = Tables<"hr_payroll_periods">;

export function EmployeePayslipPanel({ employeeId }: { employeeId: string }) {
  const payslipQuery = useQuery({
    queryKey: ["facilitator", "payslips", employeeId],
    queryFn: async () => {
      const { data: documents, error: documentError } = await supabase
        .from("hr_payslip_documents")
        .select("*")
        .eq("employee_id", employeeId)
        .order("generated_at", { ascending: false });
      if (documentError) throw documentError;
      const periodIds = [...new Set((documents ?? []).map((document) => document.period_id))];
      if (!periodIds.length) return [] as (PayslipDocument & { period: PayrollPeriod })[];
      const { data: periods, error: periodError } = await supabase
        .from("hr_payroll_periods")
        .select("*")
        .in("id", periodIds)
        .not("payslip_published_at", "is", null);
      if (periodError) throw periodError;
      const periodById = new Map((periods ?? []).map((period) => [period.id, period]));
      return (documents ?? [])
        .flatMap((document) => {
          const period = periodById.get(document.period_id);
          return period ? [{ ...document, period }] : [];
        })
        .sort(
          (left, right) =>
            new Date(right.period.period_end).getTime() -
            new Date(left.period.period_end).getTime(),
        );
    },
  });

  async function downloadPayslip(document: PayslipDocument & { period: PayrollPeriod }) {
    const { data, error } = await supabase.storage
      .from("hr-payslips")
      .createSignedUrl(document.file_path, 300);
    if (error || !data?.signedUrl) {
      toast.error("Could not open payslip", {
        description: error?.message ?? "The download link could not be created.",
      });
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <section className="rounded-xl border bg-card p-5 shadow-card">
      <div className="flex items-start gap-3">
        <span className="rounded-lg bg-primary/10 p-2 text-primary">
          <FileText className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold text-brand">My payslips</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Download payslips after the administrator publishes a completed payroll.
          </p>
        </div>
      </div>

      {payslipQuery.isLoading && (
        <p className="mt-5 text-sm text-muted-foreground">Loading published payslips…</p>
      )}
      {payslipQuery.error && (
        <p role="alert" className="mt-5 text-sm text-destructive">
          Could not load payslips: {payslipQuery.error.message}
        </p>
      )}
      {!payslipQuery.isLoading && !payslipQuery.error && payslipQuery.data?.length === 0 && (
        <p className="mt-5 text-sm text-muted-foreground">
          No published payslips are available yet.
        </p>
      )}
      {!!payslipQuery.data?.length && (
        <div className="mt-5 divide-y divide-border rounded-lg border border-border">
          {payslipQuery.data.map((document) => (
            <div
              key={document.id}
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="font-medium text-brand">{document.period.name}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {document.period.period_start} to {document.period.period_end} · Pay date{" "}
                  {document.period.pay_date}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void downloadPayslip(document)}
              >
                <Download className="mr-2 h-4 w-4" />
                Download payslip
              </Button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
