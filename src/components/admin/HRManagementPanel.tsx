import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BriefcaseBusiness,
  CalendarCheck,
  Check,
  Clock3,
  Download,
  FileLock2,
  GraduationCap,
  IdCard,
  Network,
  Plus,
  Star,
  UserRound,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import type { Database, Tables } from "@/integrations/supabase/types";
import { HRPayrollPanel } from "@/components/admin/HRPayrollPanel";
import { HROrganogram } from "@/components/admin/HROrganogram";
import { IdentityCard } from "@/components/identity/IdentityCard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fetchProfilePhotos } from "@/lib/profile-photos";

type Employee = Tables<"hr_employees">;
type StaffDirectoryEntry = Database["public"]["Functions"]["list_staff"]["Returns"][number];
type LeaveRequest = Tables<"hr_leave_requests">;
type AttendanceRecord = Tables<"hr_attendance">;
type Candidate = Tables<"hr_candidates">;
type PerformanceReview = Tables<"hr_performance_reviews">;
type TrainingRecord = Tables<"hr_training_records">;
type HrDocument = Tables<"hr_documents">;

const fieldClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

function employeeName(employee: Employee) {
  return [employee.first_name, employee.middle_name, employee.last_name].filter(Boolean).join(" ");
}

function prettyDate(date: string | null) {
  if (!date) return "—";
  return new Date(`${date.slice(0, 10)}T00:00:00`).toLocaleDateString();
}

function QueryNotice({
  loading,
  error,
  empty,
}: {
  loading: boolean;
  error: Error | null;
  empty?: boolean;
}) {
  if (loading) return <p className="text-sm text-muted-foreground">Loading HR records…</p>;
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        Could not load HR records: {error.message}
      </p>
    );
  if (empty) return <p className="text-sm text-muted-foreground">No records yet.</p>;
  return null;
}

function EmployeeSelect({
  employees,
  name = "employee_id",
  required = true,
  defaultValue,
}: {
  employees: Employee[];
  name?: string;
  required?: boolean;
  defaultValue?: string;
}) {
  return (
    <select
      className={selectClass}
      name={name}
      defaultValue={defaultValue ?? ""}
      required={required}
    >
      <option value="" disabled>
        Select employee
      </option>
      {employees.map((employee) => (
        <option key={employee.id} value={employee.id}>
          {employeeName(employee)} — {employee.employee_number}
        </option>
      ))}
    </select>
  );
}

function HrSection({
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

export function HRManagementPanel({ userId }: { userId: string }) {
  const employeeQuery = useQuery({
    queryKey: ["admin", "hr", "employees"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_employees")
        .select("*")
        .order("last_name")
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const staffDirectoryQuery = useQuery({
    queryKey: ["admin", "hr", "staff-directory"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_staff");
      if (error) throw error;
      return data;
    },
  });
  const employees = employeeQuery.data ?? [];
  const staffDirectory = staffDirectoryQuery.data ?? [];
  const leaders = employees.filter(
    (employee) => employee.is_leadership && employee.status !== "exited",
  );

  return (
    <div className="space-y-6">
      <header className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              People operations
            </p>
            <h1 className="mt-2 text-2xl font-bold tracking-tight">Human resources</h1>
            <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
              Manage employee records, school leadership, documents, leave, attendance, recruitment,
              performance, and training. Access is restricted to Super Admins.
            </p>
          </div>
          <div className="flex gap-2">
            <Badge variant="outline">{employees.length} employees</Badge>
            <Badge variant="outline">{staffDirectory.length} staff accounts</Badge>
            <Badge variant="outline">{leaders.length} leaders</Badge>
          </div>
        </div>
      </header>

      <Tabs defaultValue="employees" className="space-y-4">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 rounded-xl border bg-card p-1.5">
          <TabsTrigger value="employees">
            <Users className="mr-2 h-4 w-4" />
            Employees
          </TabsTrigger>
          <TabsTrigger value="leadership">
            <Network className="mr-2 h-4 w-4" />
            Leadership
          </TabsTrigger>
          <TabsTrigger value="documents">
            <FileLock2 className="mr-2 h-4 w-4" />
            Documents
          </TabsTrigger>
          <TabsTrigger value="leave">
            <CalendarCheck className="mr-2 h-4 w-4" />
            Leave
          </TabsTrigger>
          <TabsTrigger value="attendance">
            <Clock3 className="mr-2 h-4 w-4" />
            Attendance
          </TabsTrigger>
          <TabsTrigger value="recruitment">
            <BriefcaseBusiness className="mr-2 h-4 w-4" />
            Recruitment
          </TabsTrigger>
          <TabsTrigger value="performance">
            <Star className="mr-2 h-4 w-4" />
            Performance
          </TabsTrigger>
          <TabsTrigger value="training">
            <GraduationCap className="mr-2 h-4 w-4" />
            Training
          </TabsTrigger>
          <TabsTrigger value="payroll">
            <Wallet className="mr-2 h-4 w-4" />
            Payroll
          </TabsTrigger>
        </TabsList>

        <TabsContent value="employees">
          <EmployeesPanel
            employees={employees}
            loading={employeeQuery.isLoading}
            error={employeeQuery.error}
            staffDirectory={staffDirectory}
            directoryLoading={staffDirectoryQuery.isLoading}
            directoryError={staffDirectoryQuery.error}
          />
        </TabsContent>
        <TabsContent value="leadership">
          <HROrganogram
            employees={employees}
            loading={employeeQuery.isLoading}
            error={employeeQuery.error}
          />
        </TabsContent>
        <TabsContent value="documents">
          <DocumentsPanel
            employees={employees}
            loading={employeeQuery.isLoading}
            error={employeeQuery.error}
            userId={userId}
          />
        </TabsContent>
        <TabsContent value="leave">
          <LeavePanel employees={employees} userId={userId} />
        </TabsContent>
        <TabsContent value="attendance">
          <AttendancePanel employees={employees} />
        </TabsContent>
        <TabsContent value="recruitment">
          <RecruitmentPanel />
        </TabsContent>
        <TabsContent value="performance">
          <PerformancePanel employees={employees} userId={userId} />
        </TabsContent>
        <TabsContent value="training">
          <TrainingPanel employees={employees} />
        </TabsContent>
        <TabsContent value="payroll">
          <HRPayrollPanel employees={employees} staffDirectory={staffDirectory} userId={userId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function EmployeesPanel({
  employees,
  loading,
  error,
  staffDirectory,
  directoryLoading,
  directoryError,
}: {
  employees: Employee[];
  loading: boolean;
  error: Error | null;
  staffDirectory: StaffDirectoryEntry[];
  directoryLoading: boolean;
  directoryError: Error | null;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Employee | null>(null);
  const [identityCardEmployee, setIdentityCardEmployee] = useState<Employee | null>(null);
  const photoUserIds = employees
    .map((employee) => employee.user_id)
    .filter((userId): userId is string => Boolean(userId))
    .sort();
  const employeePhotosQuery = useQuery({
    queryKey: ["admin", "hr", "employee-photos", photoUserIds],
    enabled: photoUserIds.length > 0,
    queryFn: () => fetchProfilePhotos(photoUserIds),
  });
  const saveEmployee = useMutation({
    mutationFn: async (form: FormData) => {
      const values = {
        first_name: String(form.get("first_name") ?? "").trim(),
        middle_name: String(form.get("middle_name") ?? "").trim() || null,
        last_name: String(form.get("last_name") ?? "").trim(),
        email: String(form.get("email") ?? "").trim() || null,
        phone: String(form.get("phone") ?? "").trim() || null,
        job_title: String(form.get("job_title") ?? "").trim(),
        department: String(form.get("department") ?? "").trim(),
        employment_type: String(form.get("employment_type") ?? "full_time"),
        status: String(form.get("status") ?? "onboarding"),
        hire_date: String(form.get("hire_date") ?? "") || null,
        end_date: String(form.get("end_date") ?? "") || null,
        manager_employee_id: String(form.get("manager_employee_id") ?? "") || null,
        is_leadership: form.get("is_leadership") === "on",
        onboarding_status: String(form.get("onboarding_status") ?? "in_progress"),
      };
      const result = editing
        ? await supabase.from("hr_employees").update(values).eq("id", editing.id)
        : await supabase.from("hr_employees").insert(values);
      if (result.error) throw result.error;
    },
    onSuccess: async () => {
      toast.success(editing ? "Employee record updated." : "Employee record created.");
      setEditing(null);
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr"] });
    },
    onError: (reason: Error) => toast.error(`Could not save employee: ${reason.message}`),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveEmployee.mutate(new FormData(event.currentTarget));
  }

  return (
    <HrSection
      title="Employee records"
      description="Maintain staff profiles, employment status, reporting lines, and onboarding progress."
      icon={<UserRound className="h-5 w-5" />}
    >
      <form
        key={editing?.id ?? "new"}
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={submit}
      >
        <Input
          name="first_name"
          placeholder="First name"
          defaultValue={editing?.first_name ?? ""}
          required
        />
        <Input
          name="middle_name"
          placeholder="Middle name (optional)"
          defaultValue={editing?.middle_name ?? ""}
        />
        <Input
          name="last_name"
          placeholder="Last name"
          defaultValue={editing?.last_name ?? ""}
          required
        />
        <Input
          name="email"
          type="email"
          placeholder="Work email"
          defaultValue={editing?.email ?? ""}
        />
        <Input
          name="phone"
          type="tel"
          placeholder="Phone (optional)"
          defaultValue={editing?.phone ?? ""}
        />
        <Input
          name="job_title"
          placeholder="Job title"
          defaultValue={editing?.job_title ?? ""}
          required
        />
        <Input
          name="department"
          placeholder="Department"
          defaultValue={editing?.department ?? ""}
          required
        />
        <select
          className={selectClass}
          name="employment_type"
          defaultValue={editing?.employment_type ?? "unspecified"}
        >
          <option value="unspecified">Not specified</option>
          <option value="full_time">Full-time</option>
          <option value="part_time">Part-time</option>
          <option value="contract">Contract</option>
          <option value="temporary">Temporary</option>
          <option value="intern">Intern</option>
        </select>
        <select
          className={selectClass}
          name="status"
          defaultValue={editing?.status ?? "onboarding"}
        >
          <option value="onboarding">Onboarding</option>
          <option value="active">Active</option>
          <option value="on_leave">On leave</option>
          <option value="suspended">Suspended</option>
          <option value="exited">Exited</option>
        </select>
        <select
          className={selectClass}
          name="onboarding_status"
          defaultValue={editing?.onboarding_status ?? "in_progress"}
        >
          <option value="not_started">Onboarding not started</option>
          <option value="in_progress">Onboarding in progress</option>
          <option value="completed">Onboarding completed</option>
        </select>
        <Input
          name="hire_date"
          type="date"
          aria-label="Hire date"
          defaultValue={editing?.hire_date ?? ""}
        />
        <Input
          name="end_date"
          type="date"
          aria-label="End date"
          defaultValue={editing?.end_date ?? ""}
        />
        <select
          className={selectClass}
          name="manager_employee_id"
          defaultValue={editing?.manager_employee_id ?? ""}
        >
          <option value="">No reporting manager</option>
          {employees
            .filter((employee) => employee.id !== editing?.id && employee.status !== "exited")
            .map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employeeName(employee)}
              </option>
            ))}
        </select>
        <label className="flex items-center gap-2 rounded-md border border-input px-3 text-sm">
          <input
            type="checkbox"
            name="is_leadership"
            defaultChecked={editing?.is_leadership ?? false}
            className="h-4 w-4 accent-primary"
          />
          School leadership
        </label>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
          <Button type="submit" disabled={saveEmployee.isPending}>
            <Plus className="mr-2 h-4 w-4" />
            {saveEmployee.isPending
              ? "Saving…"
              : editing
                ? "Save employee changes"
                : "Add employee"}
          </Button>
          {editing && (
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          )}
        </div>
      </form>

      <QueryNotice
        loading={loading}
        error={error}
        empty={!loading && !error && employees.length === 0}
      />
      {employees.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[840px] text-left text-sm">
            <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Employee</th>
                <th className="p-3">Position</th>
                <th className="p-3">Department</th>
                <th className="p-3">Status</th>
                <th className="p-3">Onboarding</th>
                <th className="p-3">Account roles</th>
                <th className="p-3">Reports to</th>
                <th className="p-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => {
                const account = staffDirectory.find((staff) => staff.user_id === employee.user_id);
                const accountName = account?.full_name.trim() || employeeName(employee);
                const accountEmail = account?.email || employee.email || "Email not recorded";
                const manager = employees.find(
                  (candidate) => candidate.id === employee.manager_employee_id,
                );
                return (
                  <tr key={employee.id} className="border-t border-border">
                    <td className="p-3">
                      <strong>{accountName}</strong>
                      <br />
                      <span className="text-xs text-muted-foreground">
                        {employee.employee_number} · {accountEmail}
                      </span>
                    </td>
                    <td className="p-3">
                      {employee.job_title}
                      {employee.is_leadership && <Badge className="ml-2">Leader</Badge>}
                    </td>
                    <td className="p-3">{employee.department}</td>
                    <td className="p-3">{employee.status.replaceAll("_", " ")}</td>
                    <td className="p-3">{employee.onboarding_status.replaceAll("_", " ")}</td>
                    <td className="p-3">
                      {directoryLoading ? (
                        "Loading…"
                      ) : account ? (
                        <>
                          <span className="capitalize">
                            {account.roles.map((role) => role.replaceAll("_", " ")).join(", ")}
                          </span>
                          <br />
                          <span className="text-xs text-muted-foreground">{account.status}</span>
                        </>
                      ) : employee.user_id ? (
                        "Account not listed"
                      ) : (
                        "No account linked"
                      )}
                    </td>
                    <td className="p-3">{manager ? employeeName(manager) : "—"}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setIdentityCardEmployee(employee)}
                        >
                          <IdCard className="mr-1 h-4 w-4" />
                          ID card
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setEditing(employee)}
                        >
                          Edit
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!directoryLoading && directoryError && (
        <p role="alert" className="text-sm text-destructive">
          Could not load staff account details: {directoryError.message}
        </p>
      )}
      {employeePhotosQuery.error && (
        <p role="alert" className="text-sm text-destructive">
          Could not load staff profile photos: {employeePhotosQuery.error.message}
        </p>
      )}
      <Dialog
        open={identityCardEmployee !== null}
        onOpenChange={(open) => {
          if (!open) setIdentityCardEmployee(null);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl">
          {identityCardEmployee && (
            <>
              <DialogHeader>
                <DialogTitle>Staff identity card</DialogTitle>
                <DialogDescription>
                  Preview both sides of {employeeName(identityCardEmployee)}’s card and download
                  print-ready files.
                </DialogDescription>
              </DialogHeader>
              <IdentityCard
                identityType="staff"
                name={employeeName(identityCardEmployee)}
                identityNumber={identityCardEmployee.employee_number}
                role={identityCardEmployee.job_title}
                photoUrl={
                  identityCardEmployee.user_id
                    ? employeePhotosQuery.data?.get(identityCardEmployee.user_id)?.url
                    : undefined
                }
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </HrSection>
  );
}

function DocumentsPanel({
  employees,
  loading,
  error,
  userId,
}: {
  employees: Employee[];
  loading: boolean;
  error: Error | null;
  userId: string;
}) {
  const queryClient = useQueryClient();
  const [employeeId, setEmployeeId] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const documentQuery = useQuery({
    queryKey: ["admin", "hr", "documents", employeeId],
    enabled: Boolean(employeeId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_documents")
        .select("*")
        .eq("employee_id", employeeId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const uploadDocument = useMutation({
    mutationFn: async (form: FormData) => {
      if (!file || !employeeId) throw new Error("Choose an employee and a document.");
      if (file.size > 10 * 1024 * 1024) throw new Error("The document must be 10 MB or smaller.");
      const allowedExtensions = ["pdf", "doc", "docx", "jpg", "jpeg", "png"];
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!allowedExtensions.includes(extension))
        throw new Error("Use a PDF, Word, JPG, or PNG file.");
      const contentTypes: Record<string, string> = {
        pdf: "application/pdf",
        doc: "application/msword",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        png: "image/png",
      };
      const contentType = file.type || contentTypes[extension];
      if (!contentType) throw new Error("The document file type could not be determined.");
      const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120);
      const filePath = `${employeeId}/${crypto.randomUUID()}-${safeName}`;
      const bucket = supabase.storage.from("hr-documents");
      const { error: uploadError } = await bucket.upload(filePath, file, {
        contentType,
        upsert: false,
      });
      if (uploadError) throw uploadError;
      const { error: metadataError } = await supabase.from("hr_documents").insert({
        employee_id: employeeId,
        document_type: String(form.get("document_type") ?? "").trim(),
        file_name: file.name,
        file_path: filePath,
        file_size_bytes: file.size,
        created_by: userId,
      });
      if (metadataError) {
        const { error: cleanupError } = await bucket.remove([filePath]);
        if (cleanupError)
          console.error("Could not remove an unrecorded HR document:", cleanupError);
        throw metadataError;
      }
    },
    onSuccess: async () => {
      toast.success("HR document uploaded privately.");
      setFile(null);
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "documents", employeeId] });
    },
    onError: (reason: Error) => toast.error(`Could not upload document: ${reason.message}`),
  });
  const deleteDocument = useMutation({
    mutationFn: async (document: HrDocument) => {
      const bucket = supabase.storage.from("hr-documents");
      const { error: storageError } = await bucket.remove([document.file_path]);
      if (storageError) throw storageError;
      const { error: rowError } = await supabase
        .from("hr_documents")
        .delete()
        .eq("id", document.id);
      if (rowError) throw rowError;
    },
    onSuccess: async () => {
      toast.success("HR document deleted.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "documents", employeeId] });
    },
    onError: (reason: Error) => toast.error(`Could not delete document: ${reason.message}`),
  });

  async function downloadDocument(document: HrDocument) {
    const { data, error: signedUrlError } = await supabase.storage
      .from("hr-documents")
      .createSignedUrl(document.file_path, 300);
    if (signedUrlError) {
      toast.error(`Could not open document: ${signedUrlError.message}`);
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <HrSection
      title="Private employee documents"
      description="Store contracts and personnel documents in a private bucket. Access links expire after five minutes."
      icon={<FileLock2 className="h-5 w-5" />}
    >
      <QueryNotice loading={loading} error={error} />
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          uploadDocument.mutate(new FormData(event.currentTarget));
        }}
      >
        <select
          className={selectClass}
          value={employeeId}
          onChange={(event) => setEmployeeId(event.target.value)}
          required
        >
          <option value="">Select employee</option>
          {employees.map((employee) => (
            <option key={employee.id} value={employee.id}>
              {employeeName(employee)}
            </option>
          ))}
        </select>
        <Input name="document_type" placeholder="Document type (e.g. contract)" required />
        <Input
          type="file"
          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
          onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)}
          required
        />
        <Button type="submit" disabled={uploadDocument.isPending || loading}>
          {uploadDocument.isPending ? "Uploading…" : "Upload private document"}
        </Button>
      </form>
      {employeeId && (
        <>
          {documentQuery.isLoading && (
            <p className="text-sm text-muted-foreground">Loading documents…</p>
          )}
          {documentQuery.error && (
            <p role="alert" className="text-sm text-destructive">
              Could not load documents: {documentQuery.error.message}
            </p>
          )}
          {documentQuery.data && documentQuery.data.length === 0 && (
            <p className="text-sm text-muted-foreground">No documents for this employee yet.</p>
          )}
          {!!documentQuery.data?.length && (
            <div className="divide-y divide-border rounded-lg border border-border">
              {documentQuery.data.map((document) => (
                <div
                  key={document.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-3"
                >
                  <div>
                    <p className="font-medium">{document.file_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {document.document_type} ·{" "}
                      {(document.file_size_bytes / 1024 / 1024).toFixed(2)} MB ·{" "}
                      {prettyDate(document.created_at)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void downloadDocument(document)}
                    >
                      <Download className="mr-2 h-4 w-4" />
                      Open
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      disabled={deleteDocument.isPending}
                      onClick={() => deleteDocument.mutate(document)}
                    >
                      <X className="mr-2 h-4 w-4" />
                      Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </HrSection>
  );
}

function LeavePanel({ employees, userId }: { employees: Employee[]; userId: string }) {
  const queryClient = useQueryClient();
  const leaveQuery = useQuery({
    queryKey: ["admin", "hr", "leave"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_leave_requests")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const createRequest = useMutation({
    mutationFn: async (form: FormData) => {
      const { error } = await supabase.from("hr_leave_requests").insert({
        employee_id: String(form.get("employee_id") ?? ""),
        leave_type: String(form.get("leave_type") ?? "").trim(),
        start_date: String(form.get("start_date") ?? ""),
        end_date: String(form.get("end_date") ?? ""),
        reason: String(form.get("reason") ?? "").trim(),
        requested_by: userId,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Leave request recorded.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "leave"] });
    },
    onError: (reason: Error) => toast.error(`Could not record leave request: ${reason.message}`),
  });
  const decideRequest = useMutation({
    mutationFn: async ({
      request,
      status,
    }: {
      request: LeaveRequest;
      status: "approved" | "rejected";
    }) => {
      const { error } = await supabase
        .from("hr_leave_requests")
        .update({
          status,
          decided_by: userId,
          decided_at: new Date().toISOString(),
        })
        .eq("id", request.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Leave decision saved.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "leave"] });
    },
    onError: (reason: Error) => toast.error(`Could not save leave decision: ${reason.message}`),
  });

  return (
    <HrSection
      title="Leave approvals"
      description="Record staff leave requests and approve or reject pending requests."
      icon={<CalendarCheck className="h-5 w-5" />}
    >
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault();
          createRequest.mutate(new FormData(event.currentTarget));
        }}
      >
        <EmployeeSelect employees={employees} />
        <select name="leave_type" className={selectClass} required defaultValue="">
          <option value="" disabled>
            Leave type
          </option>
          <option>Annual</option>
          <option>Sick</option>
          <option>Parental</option>
          <option>Compassionate</option>
          <option>Unpaid</option>
          <option>Other</option>
        </select>
        <Input name="start_date" type="date" aria-label="Leave start date" required />
        <Input name="end_date" type="date" aria-label="Leave end date" required />
        <Input name="reason" placeholder="Reason" required />
        <Button
          type="submit"
          className="sm:col-span-2 lg:col-span-5"
          disabled={createRequest.isPending || employees.length === 0}
        >
          Record leave request
        </Button>
      </form>
      <QueryNotice
        loading={leaveQuery.isLoading}
        error={leaveQuery.error}
        empty={!leaveQuery.isLoading && !leaveQuery.error && leaveQuery.data?.length === 0}
      />
      {!!leaveQuery.data?.length && (
        <div className="space-y-2">
          {leaveQuery.data.map((request) => (
            <article
              key={request.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="font-medium">
                  {employees.find((employee) => employee.id === request.employee_id)?.first_name ??
                    "Employee"}{" "}
                  · {request.leave_type}
                </p>
                <p className="text-sm text-muted-foreground">
                  {prettyDate(request.start_date)} – {prettyDate(request.end_date)} ·{" "}
                  {request.reason}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  variant={
                    request.status === "approved"
                      ? "default"
                      : request.status === "rejected"
                        ? "destructive"
                        : "outline"
                  }
                >
                  {request.status}
                </Badge>
                {request.status === "pending" && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      disabled={decideRequest.isPending}
                      onClick={() => decideRequest.mutate({ request, status: "approved" })}
                    >
                      <Check className="mr-1 h-4 w-4" />
                      Approve
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={decideRequest.isPending}
                      onClick={() => decideRequest.mutate({ request, status: "rejected" })}
                    >
                      <X className="mr-1 h-4 w-4" />
                      Reject
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </HrSection>
  );
}

function AttendancePanel({ employees }: { employees: Employee[] }) {
  const queryClient = useQueryClient();
  const attendanceQuery = useQuery({
    queryKey: ["admin", "hr", "attendance"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_attendance")
        .select("*")
        .order("attendance_date", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const saveAttendance = useMutation({
    mutationFn: async (form: FormData) => {
      const date = String(form.get("attendance_date") ?? "");
      const checkIn = String(form.get("check_in") ?? "");
      const checkOut = String(form.get("check_out") ?? "");
      const { error } = await supabase.from("hr_attendance").upsert(
        {
          employee_id: String(form.get("employee_id") ?? ""),
          attendance_date: date,
          status: String(form.get("status") ?? "present"),
          check_in_at: checkIn ? new Date(`${date}T${checkIn}`).toISOString() : null,
          check_out_at: checkOut ? new Date(`${date}T${checkOut}`).toISOString() : null,
          notes: String(form.get("notes") ?? "").trim() || null,
        },
        { onConflict: "employee_id,attendance_date" },
      );
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Attendance saved.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "attendance"] });
    },
    onError: (reason: Error) => toast.error(`Could not save attendance: ${reason.message}`),
  });

  return (
    <HrSection
      title="Attendance and timekeeping"
      description="Record daily attendance, remote work, leave, and optional clock-in/out times."
      icon={<Clock3 className="h-5 w-5" />}
    >
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
        onSubmit={(event) => {
          event.preventDefault();
          saveAttendance.mutate(new FormData(event.currentTarget));
        }}
      >
        <EmployeeSelect employees={employees} />
        <Input
          name="attendance_date"
          type="date"
          aria-label="Attendance date"
          defaultValue={today()}
          required
        />
        <select name="status" className={selectClass} defaultValue="present">
          <option value="present">Present</option>
          <option value="absent">Absent</option>
          <option value="remote">Remote</option>
          <option value="leave">On leave</option>
        </select>
        <Input name="check_in" type="time" aria-label="Check-in time" />
        <Input name="check_out" type="time" aria-label="Check-out time" />
        <Input name="notes" placeholder="Notes (optional)" />
        <Button
          type="submit"
          className="sm:col-span-2 lg:col-span-6"
          disabled={saveAttendance.isPending || employees.length === 0}
        >
          Save attendance
        </Button>
      </form>
      <QueryNotice
        loading={attendanceQuery.isLoading}
        error={attendanceQuery.error}
        empty={
          !attendanceQuery.isLoading && !attendanceQuery.error && attendanceQuery.data?.length === 0
        }
      />
      {!!attendanceQuery.data?.length && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="bg-muted/70 text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Employee</th>
                <th className="p-3">Status</th>
                <th className="p-3">Check-in</th>
                <th className="p-3">Check-out</th>
                <th className="p-3">Notes</th>
              </tr>
            </thead>
            <tbody>
              {attendanceQuery.data.map((record: AttendanceRecord) => (
                <tr key={record.id} className="border-t border-border">
                  <td className="p-3">{prettyDate(record.attendance_date)}</td>
                  <td className="p-3">
                    {employees.find((employee) => employee.id === record.employee_id)?.first_name ??
                      "Employee"}
                  </td>
                  <td className="p-3">{record.status}</td>
                  <td className="p-3">
                    {record.check_in_at
                      ? new Date(record.check_in_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—"}
                  </td>
                  <td className="p-3">
                    {record.check_out_at
                      ? new Date(record.check_out_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—"}
                  </td>
                  <td className="p-3">{record.notes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </HrSection>
  );
}

function RecruitmentPanel() {
  const queryClient = useQueryClient();
  const candidateQuery = useQuery({
    queryKey: ["admin", "hr", "candidates"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_candidates")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const addCandidate = useMutation({
    mutationFn: async (form: FormData) => {
      const { error } = await supabase.from("hr_candidates").insert({
        first_name: String(form.get("first_name") ?? "").trim(),
        last_name: String(form.get("last_name") ?? "").trim(),
        email: String(form.get("email") ?? "").trim(),
        phone: String(form.get("phone") ?? "").trim() || null,
        position: String(form.get("position") ?? "").trim(),
        department: String(form.get("department") ?? "").trim() || null,
        source: String(form.get("source") ?? "").trim() || null,
        notes: String(form.get("notes") ?? "").trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Candidate added.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "candidates"] });
    },
    onError: (reason: Error) => toast.error(`Could not add candidate: ${reason.message}`),
  });
  const updateStage = useMutation({
    mutationFn: async ({ candidate, stage }: { candidate: Candidate; stage: string }) => {
      const { error } = await supabase
        .from("hr_candidates")
        .update({ stage })
        .eq("id", candidate.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Candidate stage updated.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "candidates"] });
    },
    onError: (reason: Error) => toast.error(`Could not update candidate: ${reason.message}`),
  });
  const hireCandidate = useMutation({
    mutationFn: async (candidate: Candidate) => {
      const { data, error } = await supabase.rpc("hire_hr_candidate", {
        _candidate_id: candidate.id,
        _job_title: candidate.position,
        _department: candidate.department || "General",
        _hire_date: today(),
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async () => {
      toast.success("Candidate hired and employee onboarding record created.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "hr", "candidates"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "hr", "employees"] }),
      ]);
    },
    onError: (reason: Error) => toast.error(`Could not hire candidate: ${reason.message}`),
  });

  return (
    <HrSection
      title="Recruitment and onboarding"
      description="Track applicants through screening and interviews, then create an employee onboarding record when hiring."
      icon={<BriefcaseBusiness className="h-5 w-5" />}
    >
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          addCandidate.mutate(new FormData(event.currentTarget));
        }}
      >
        <Input name="first_name" placeholder="First name" required />
        <Input name="last_name" placeholder="Last name" required />
        <Input name="email" type="email" placeholder="Email" required />
        <Input name="phone" type="tel" placeholder="Phone (optional)" />
        <Input name="position" placeholder="Position" required />
        <Input name="department" placeholder="Department" />
        <Input name="source" placeholder="Source (optional)" />
        <Input name="notes" placeholder="Notes (optional)" />
        <Button
          type="submit"
          className="sm:col-span-2 lg:col-span-4"
          disabled={addCandidate.isPending}
        >
          Add candidate
        </Button>
      </form>
      <QueryNotice
        loading={candidateQuery.isLoading}
        error={candidateQuery.error}
        empty={
          !candidateQuery.isLoading && !candidateQuery.error && candidateQuery.data?.length === 0
        }
      />
      {!!candidateQuery.data?.length && (
        <div className="space-y-2">
          {candidateQuery.data.map((candidate) => (
            <article
              key={candidate.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="font-medium">
                  {candidate.first_name} {candidate.last_name} · {candidate.position}
                </p>
                <p className="text-sm text-muted-foreground">
                  {candidate.email} · {candidate.department ?? "Department not set"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className={`${selectClass} w-36`}
                  value={candidate.stage}
                  disabled={candidate.stage === "hired" || updateStage.isPending}
                  onChange={(event) => updateStage.mutate({ candidate, stage: event.target.value })}
                >
                  <option value="applied">Applied</option>
                  <option value="screening">Screening</option>
                  <option value="interview">Interview</option>
                  <option value="offer">Offer</option>
                  <option value="rejected">Rejected</option>
                </select>
                {(candidate.stage === "offer" || candidate.stage === "interview") && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={hireCandidate.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Hire ${candidate.first_name} ${candidate.last_name} as ${candidate.position}?`,
                        )
                      ) {
                        hireCandidate.mutate(candidate);
                      }
                    }}
                  >
                    Create employee record
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </HrSection>
  );
}

function PerformancePanel({ employees, userId }: { employees: Employee[]; userId: string }) {
  const queryClient = useQueryClient();
  const reviewQuery = useQuery({
    queryKey: ["admin", "hr", "performance"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_performance_reviews")
        .select("*")
        .order("review_date", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const addReview = useMutation({
    mutationFn: async (form: FormData) => {
      const { error } = await supabase.from("hr_performance_reviews").insert({
        employee_id: String(form.get("employee_id") ?? ""),
        review_period: String(form.get("review_period") ?? "").trim(),
        review_date: String(form.get("review_date") ?? ""),
        rating: Number(form.get("rating")),
        summary: String(form.get("summary") ?? "").trim(),
        strengths: String(form.get("strengths") ?? "").trim() || null,
        development_goals: String(form.get("development_goals") ?? "").trim() || null,
        reviewer_id: userId,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Performance review saved as a draft.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "performance"] });
    },
    onError: (reason: Error) => toast.error(`Could not save review: ${reason.message}`),
  });
  const finalizeReview = useMutation({
    mutationFn: async (review: PerformanceReview) => {
      const { error } = await supabase
        .from("hr_performance_reviews")
        .update({ status: "final" })
        .eq("id", review.id);
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Review finalized.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "performance"] });
    },
    onError: (reason: Error) => toast.error(`Could not finalize review: ${reason.message}`),
  });

  return (
    <HrSection
      title="Performance reviews"
      description="Record review periods, ratings, strengths, and development goals. Draft reviews can be finalized after approval."
      icon={<Star className="h-5 w-5" />}
    >
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          addReview.mutate(new FormData(event.currentTarget));
        }}
      >
        <EmployeeSelect employees={employees} />
        <Input name="review_period" placeholder="Review period (e.g. 2026 annual)" required />
        <Input
          name="review_date"
          type="date"
          aria-label="Review date"
          defaultValue={today()}
          required
        />
        <select name="rating" className={selectClass} defaultValue="3">
          <option value="1">1 — Needs improvement</option>
          <option value="2">2 — Developing</option>
          <option value="3">3 — Effective</option>
          <option value="4">4 — Strong</option>
          <option value="5">5 — Outstanding</option>
        </select>
        <Textarea
          name="summary"
          className="sm:col-span-2 lg:col-span-4"
          placeholder="Review summary"
          required
        />
        <Textarea name="strengths" placeholder="Strengths" />
        <Textarea name="development_goals" placeholder="Development goals" />
        <Button
          type="submit"
          className="sm:col-span-2"
          disabled={addReview.isPending || employees.length === 0}
        >
          Save draft review
        </Button>
      </form>
      <QueryNotice
        loading={reviewQuery.isLoading}
        error={reviewQuery.error}
        empty={!reviewQuery.isLoading && !reviewQuery.error && reviewQuery.data?.length === 0}
      />
      {!!reviewQuery.data?.length && (
        <div className="space-y-2">
          {reviewQuery.data.map((review) => (
            <article
              key={review.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="font-medium">
                  {employees.find((employee) => employee.id === review.employee_id)?.first_name ??
                    "Employee"}{" "}
                  · {review.review_period} · {review.rating}/5
                </p>
                <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{review.summary}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={review.status === "final" ? "default" : "outline"}>
                  {review.status}
                </Badge>
                {review.status === "draft" && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => finalizeReview.mutate(review)}
                    disabled={finalizeReview.isPending}
                  >
                    Finalize
                  </Button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </HrSection>
  );
}

function TrainingPanel({ employees }: { employees: Employee[] }) {
  const queryClient = useQueryClient();
  const trainingQuery = useQuery({
    queryKey: ["admin", "hr", "training"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("hr_training_records")
        .select("*")
        .order("starts_on", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data;
    },
  });
  const addTraining = useMutation({
    mutationFn: async (form: FormData) => {
      const { error } = await supabase.from("hr_training_records").insert({
        employee_id: String(form.get("employee_id") ?? ""),
        course_title: String(form.get("course_title") ?? "").trim(),
        provider: String(form.get("provider") ?? "").trim() || null,
        starts_on: String(form.get("starts_on") ?? "") || null,
        completed_on: String(form.get("completed_on") ?? "") || null,
        expires_on: String(form.get("expires_on") ?? "") || null,
        status: String(form.get("status") ?? "planned"),
        notes: String(form.get("notes") ?? "").trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Training record saved.");
      await queryClient.invalidateQueries({ queryKey: ["admin", "hr", "training"] });
    },
    onError: (reason: Error) => toast.error(`Could not save training: ${reason.message}`),
  });

  return (
    <HrSection
      title="Training and development"
      description="Track planned and completed training, providers, expiry dates, and notes."
      icon={<GraduationCap className="h-5 w-5" />}
    >
      <form
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault();
          addTraining.mutate(new FormData(event.currentTarget));
        }}
      >
        <EmployeeSelect employees={employees} />
        <Input name="course_title" placeholder="Course or certification" required />
        <Input name="provider" placeholder="Provider (optional)" />
        <select name="status" className={selectClass} defaultValue="planned">
          <option value="planned">Planned</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <Input name="starts_on" type="date" aria-label="Training start date" />
        <Input name="completed_on" type="date" aria-label="Training completion date" />
        <Input name="expires_on" type="date" aria-label="Certification expiry date" />
        <Input name="notes" placeholder="Notes (optional)" />
        <Button
          type="submit"
          className="sm:col-span-2 lg:col-span-4"
          disabled={addTraining.isPending || employees.length === 0}
        >
          Add training record
        </Button>
      </form>
      <QueryNotice
        loading={trainingQuery.isLoading}
        error={trainingQuery.error}
        empty={!trainingQuery.isLoading && !trainingQuery.error && trainingQuery.data?.length === 0}
      />
      {!!trainingQuery.data?.length && (
        <div className="space-y-2">
          {trainingQuery.data.map((record: TrainingRecord) => (
            <article
              key={record.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3"
            >
              <div>
                <p className="font-medium">
                  {record.course_title} ·{" "}
                  {employees.find((employee) => employee.id === record.employee_id)?.first_name ??
                    "Employee"}
                </p>
                <p className="text-sm text-muted-foreground">
                  {record.provider ?? "Provider not set"} ·{" "}
                  {record.completed_on
                    ? `Completed ${prettyDate(record.completed_on)}`
                    : record.starts_on
                      ? `Starts ${prettyDate(record.starts_on)}`
                      : "Date not set"}
                  {record.expires_on ? ` · Expires ${prettyDate(record.expires_on)}` : ""}
                </p>
              </div>
              <Badge variant={record.status === "completed" ? "default" : "outline"}>
                {record.status}
              </Badge>
            </article>
          ))}
        </div>
      )}
    </HrSection>
  );
}
