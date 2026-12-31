import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, KeyRound, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { ROLE_LABELS, useRoles, useUser, type AppRole } from "@/lib/auth";

type SystemUser = {
  userId: string;
  email: string | null;
  fullName: string;
  roles: string[];
  accountType: string;
  studentNumber: string | null;
  status: string;
  createdAt: string;
  passwordResetRequired: boolean;
};

function maskEmail(email: string | null) {
  if (!email) return "";
  const separator = email.indexOf("@");
  if (separator < 0) return "***";
  const local = email.slice(0, separator);
  const domain = email.slice(separator + 1);
  return `${local.slice(0, 1)}${"*".repeat(Math.max(3, local.length - 1))}@${domain}`;
}

function maskName(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1)}***`)
    .join(" ");
}

function csvCell(value: string) {
  return `"${value.replaceAll('"', '""')}"`;
}

const assignableRoles: AppRole[] = [
  "admissions_admin",
  "academic_admin",
  "content_admin",
  "facilitator",
  "super_admin",
  "system_auditor",
  "system_owner",
  "student",
];

const roleFeatures: Record<AppRole, string> = {
  admissions_admin: "Admissions, applications, and enrollment workflows",
  academic_admin: "Courses, classes, assessments, and academic records",
  content_admin: "Website content and published materials",
  facilitator: "Assigned teaching and learner workflows",
  super_admin: "Administrative modules and user management",
  system_auditor: "Read-only system health, activity, and audit records",
  system_owner: "God Mode: global data and system access",
  student: "Student portal and the learner's own records",
};

function responseError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return "The system user request failed.";
}

export function SystemUsersPanel() {
  const queryClient = useQueryClient();
  const { user: currentUser } = useUser();
  const currentRolesQuery = useRoles(currentUser?.id);
  const canManageRoles = currentRolesQuery.data?.includes("system_owner") ?? false;
  const [search, setSearch] = useState("");
  const [temporaryPasswords, setTemporaryPasswords] = useState<Record<string, string>>({});
  const [accountSnapshot, setAccountSnapshot] = useState<{ userId: string; data: Json } | null>(
    null,
  );
  const [roleAction, setRoleAction] = useState<string | null>(null);
  const [exportReason, setExportReason] = useState("");
  const [exportingDirectory, setExportingDirectory] = useState(false);
  const usersQuery = useQuery({
    queryKey: ["admin", "system-users"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke<{ accounts: SystemUser[] }>(
        "manage-system-users",
        { body: { action: "list" } },
      );
      if (error) throw error;
      if (!data || !Array.isArray(data.accounts)) {
        throw new Error("The system user service returned an invalid account list.");
      }
      return data.accounts;
    },
  });
  const resetMutation = useMutation({
    mutationFn: async ({
      userId,
      temporaryPassword,
    }: {
      userId: string;
      temporaryPassword: string;
    }) => {
      if (temporaryPassword.length < 12) {
        throw new Error("Temporary passwords must contain at least 12 characters.");
      }
      const { error } = await supabase.functions.invoke("manage-system-users", {
        body: { action: "reset_password", userId, temporaryPassword },
      });
      if (error) throw error;
    },
    onSuccess: async (_data, variables) => {
      setTemporaryPasswords((current) => {
        const next = { ...current };
        delete next[variables.userId];
        return next;
      });
      toast.success("Temporary password set", {
        description:
          "Share it with the user securely. They will be required to set a new password at their next sign-in.",
      });
      await queryClient.invalidateQueries({ queryKey: ["admin", "system-users"] });
    },
    onError: (error) =>
      toast.error("Could not reset account password", { description: responseError(error) }),
  });
  const accountSnapshotMutation = useMutation({
    mutationFn: async (targetUserId: string) => {
      const { data, error } = await supabase.rpc("get_system_owner_account_snapshot", {
        _target_user_id: targetUserId,
      });
      if (error) throw error;
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        typeof data["user_id"] !== "string"
      ) {
        throw new Error("The account service returned an invalid read-only snapshot.");
      }
      return { userId: data["user_id"], data };
    },
    onSuccess: (snapshot) => {
      setAccountSnapshot(snapshot);
      toast.success("Read-only account record opened", {
        description: "This account inspection was recorded in the system audit log.",
      });
    },
    onError: (error) =>
      toast.error("Could not inspect this account", { description: responseError(error) }),
  });
  async function changeRole(user: SystemUser, role: AppRole, grant: boolean) {
    if (!user.email) {
      toast.error("This account has no email address to identify it.");
      return;
    }
    setRoleAction(`${user.userId}:${role}`);
    try {
      const { error } = await supabase.rpc("set_role_by_email", {
        _email: user.email,
        _role: role,
        _grant: grant,
      });
      if (error) throw error;
      toast.success(`${ROLE_LABELS[role]} ${grant ? "granted" : "removed"}`, {
        description: `Role change recorded for ${user.fullName || user.email}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin", "system-users"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "staff"] }),
        queryClient.invalidateQueries({ queryKey: ["my_roles"] }),
      ]);
    } catch (error) {
      toast.error("Could not change account role", {
        description: responseError(error),
      });
    } finally {
      setRoleAction(null);
    }
  }
  async function exportMaskedDirectory() {
    if (!canManageRoles) {
      toast.error("Only a System Owner can export system user records.");
      return;
    }
    if (exportReason.trim().length < 8 || exportReason.trim().length > 500) {
      toast.error("Enter an export reason of 8 to 500 characters.");
      return;
    }
    const accounts = usersQuery.data ?? [];
    setExportingDirectory(true);
    try {
      const { error } = await supabase.rpc("record_masked_user_directory_export", {
        _reason: exportReason.trim(),
        _row_count: accounts.length,
      });
      if (error) throw error;

      const rows = [
        [
          "Name (masked)",
          "Email (masked)",
          "Roles",
          "Account type",
          "Status",
          "Student number (masked)",
          "Created",
        ],
        ...accounts.map((account) => [
          maskName(account.fullName),
          maskEmail(account.email),
          account.roles.map((role) => ROLE_LABELS[role as AppRole] ?? role).join("; "),
          account.accountType,
          account.status,
          account.studentNumber
            ? `${"*".repeat(Math.max(3, account.studentNumber.length - 3))}${account.studentNumber.slice(-3)}`
            : "",
          account.createdAt,
        ]),
      ];
      const csv = rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
      const url = URL.createObjectURL(
        new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = `masked-system-users-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      setExportReason("");
      toast.success("Masked user directory downloaded", {
        description: "The export reason and row count were recorded in the system audit log.",
      });
    } catch (error) {
      toast.error("Could not export the user directory", {
        description: responseError(error),
      });
    } finally {
      setExportingDirectory(false);
    }
  }
  const users = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (usersQuery.data ?? []).filter(
      (user) =>
        !needle ||
        [user.fullName, user.email ?? "", user.studentNumber ?? "", user.accountType, ...user.roles]
          .join(" ")
          .toLocaleLowerCase()
          .includes(needle),
    );
  }, [search, usersQuery.data]);

  if (usersQuery.isLoading)
    return <p className="text-sm text-muted-foreground">Loading system users…</p>;
  if (usersQuery.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 p-4 text-sm text-destructive"
      >
        Could not load system users: {responseError(usersQuery.error)}
        <Button
          className="ml-3"
          size="sm"
          variant="outline"
          onClick={() => void usersQuery.refetch()}
        >
          Retry
        </Button>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="rounded-xl border bg-card p-4">
        <h2 className="font-semibold text-brand">System users</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Students, facilitators, and administrators. Setting a temporary password requires the user
          to choose and confirm a new password before continuing to their dashboard.
        </p>
        <div className="relative mt-4">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label="Search system users"
            className="pl-9"
            placeholder="Search name, email, student number, or role"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        {canManageRoles && (
          <div className="mt-4 grid gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 sm:grid-cols-[1fr_auto]">
            <label className="grid gap-1 text-xs font-medium">
              Reason for masked user-directory export
              <Input
                minLength={8}
                maxLength={500}
                required
                value={exportReason}
                onChange={(event) => setExportReason(event.target.value)}
                placeholder="Reason is stored in the audit log"
              />
            </label>
            <Button
              type="button"
              variant="outline"
              className="self-end"
              disabled={exportingDirectory || !usersQuery.data?.length}
              onClick={() => void exportMaskedDirectory()}
            >
              {exportingDirectory ? "Preparing export…" : "Download masked directory"}
            </Button>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Names, emails, and student numbers are masked. Full-PII and database-wide exports
              require a separate dual-approval workflow and are not enabled here.
            </p>
          </div>
        )}
      </div>

      {users.length ? (
        users.map((user) => {
          const password = temporaryPasswords[user.userId] ?? "";
          return (
            <article
              key={user.userId}
              className="space-y-3 rounded-xl border bg-card p-4 shadow-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-brand">{user.fullName || "Unnamed account"}</h3>
                  <p className="text-sm text-muted-foreground">
                    {user.email ?? "No email"}
                    {user.studentNumber ? ` · ${user.studentNumber}` : ""}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Account created {new Date(user.createdAt).toLocaleDateString()}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    <Badge variant="outline">{user.accountType}</Badge>
                    <Badge variant={user.status === "active" ? "default" : "secondary"}>
                      {user.status}
                    </Badge>
                    {user.roles.map((role) => (
                      <Badge key={role} variant="outline">
                        {ROLE_LABELS[role as AppRole] ?? role}
                      </Badge>
                    ))}
                    {user.passwordResetRequired && (
                      <Badge variant="secondary">Password change required</Badge>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <label className="min-w-0 flex-1 space-y-1 text-xs font-medium">
                  Temporary access password
                  <Input
                    type="password"
                    minLength={12}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    disabled={user.userId === currentUser?.id}
                    onChange={(event) =>
                      setTemporaryPasswords((current) => ({
                        ...current,
                        [user.userId]: event.target.value,
                      }))
                    }
                    placeholder="At least 12 characters"
                  />
                </label>
                <Button
                  className="self-end"
                  variant="outline"
                  disabled={
                    user.userId === currentUser?.id ||
                    password.length < 12 ||
                    resetMutation.isPending
                  }
                  loading={resetMutation.isPending}
                  onClick={() =>
                    resetMutation.mutate({ userId: user.userId, temporaryPassword: password })
                  }
                >
                  <KeyRound />
                  {user.userId === currentUser?.id
                    ? "Use account settings"
                    : "Set temporary password"}
                </Button>
              </div>
              {canManageRoles && (
                <div className="space-y-3 border-t pt-3">
                  <div>
                    <h4 className="text-sm font-semibold">Permission controls</h4>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Each checked role grants its listed feature bundle and database permissions.
                      Only the System Owner can assign or remove roles. Owner role operations are
                      excluded from System Auditor-visible activity. Your own roles are protected.
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {assignableRoles.map((role) => {
                      const action = `${user.userId}:${role}`;
                      return (
                        <label key={role} className="flex items-start gap-2 rounded-lg border p-3">
                          <Checkbox
                            className="mt-0.5"
                            checked={user.roles.includes(role)}
                            disabled={
                              !user.email || user.userId === currentUser?.id || roleAction !== null
                            }
                            onCheckedChange={(checked) =>
                              void changeRole(user, role, checked === true)
                            }
                          />
                          <span className="min-w-0">
                            <span className="block text-sm font-medium">{ROLE_LABELS[role]}</span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {roleFeatures[role]}
                            </span>
                            {roleAction === action && (
                              <span className="mt-1 block text-xs text-brand">Saving…</span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {!user.email && (
                    <p className="text-xs text-destructive">
                      This account has no email address, so its roles cannot be changed here.
                    </p>
                  )}
                  {user.userId === currentUser?.id && (
                    <p className="text-xs text-muted-foreground">
                      For safety, your own roles cannot be changed from this account.
                    </p>
                  )}
                </div>
              )}
              {canManageRoles && (
                <div className="space-y-3 border-t pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={accountSnapshotMutation.isPending}
                    onClick={() => {
                      setAccountSnapshot(null);
                      accountSnapshotMutation.mutate(user.userId);
                    }}
                  >
                    <Eye />
                    {accountSnapshotMutation.isPending &&
                    accountSnapshotMutation.variables === user.userId
                      ? "Opening account…"
                      : "View account"}
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Direct, read-only owner emergency account inspection; no sign-in as or account
                    takeover of the target user. Owner inspections are not exposed to System
                    Auditors.
                  </p>
                  {accountSnapshotMutation.isError &&
                    accountSnapshotMutation.variables === user.userId && (
                      <p role="alert" className="text-xs text-destructive">
                        Could not inspect account: {responseError(accountSnapshotMutation.error)}
                      </p>
                    )}
                  {accountSnapshot?.userId === user.userId && (
                    <div className="rounded-lg border border-primary/30 bg-muted/20 p-3">
                      <h4 className="font-medium text-brand">Audited read-only account record</h4>
                      <pre className="mt-2 overflow-auto text-xs">
                        {JSON.stringify(accountSnapshot.data, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })
      ) : (
        <p className="rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          No system users match that search.
        </p>
      )}
    </section>
  );
}
