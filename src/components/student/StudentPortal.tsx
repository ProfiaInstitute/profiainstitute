import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Download,
  Ellipsis,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  LogOut,
  Mail,
  Newspaper,
  Video,
  Printer,
  RefreshCw,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { signOutWithAudit, useUser } from "@/lib/auth";
import { filterMaterialsForLevel } from "@/lib/learning-materials";
import { isAssignmentOpenForSubmission, submissionFilePaths } from "@/lib/assignments";
import { downloadContentAttachment } from "@/lib/content-download";
import { StudentCatsSection } from "@/components/student/StudentCatsSection";
import { formatKES } from "@/lib/site";
import { useScrollReveal } from "@/lib/motion";
import { AdmissionLetterDownload } from "@/components/academics/AdmissionLetterDownload";
import type { Database, Tables } from "@/integrations/supabase/types";
import { InstallAppButton } from "@/components/site/InstallAppButton";
import { NotificationBell } from "@/components/site/NotificationBell";
import { PasswordResetPage } from "@/components/auth/PasswordResetPage";
import { FeeStructureActions } from "@/components/site/FeeStructureActions";
import { SubmissionFileDownloads } from "@/components/academics/SubmissionFileDownloads";
import { LearningMaterialViewer } from "@/components/learning/LearningMaterialViewer";
import { NewsletterReader } from "@/components/newsletters/NewsletterReader";
import { LiveClassesPanel } from "@/components/learning/LiveClassesPanel";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { ProfilePhotoAvatar } from "@/components/profile/ProfilePhotoAvatar";
import { IdentityCard } from "@/components/identity/IdentityCard";
import { getSchoolDate, isCurrentSemesterRegistrationOpen } from "@/lib/semester-registration";
import {
  fetchProfilePhotos,
  PROFILE_PHOTO_MAX_BYTES,
  PROFILE_PHOTO_TYPES,
  type ProfilePhoto,
} from "@/lib/profile-photos";

type PortalSection =
  | "overview"
  | "online"
  | "elearning"
  | "learning"
  | "assignments"
  | "cats"
  | "results"
  | "fees"
  | "semester-registration"
  | "progression"
  | "feedback"
  | "messages"
  | "newsletters"
  | "profile";
type Student = Tables<"students">;
const selectClass = "h-9 rounded-md border border-input bg-background px-3 text-sm";
type StudentCourse = {
  course_id: string;
  title: string;
  duration: string | null;
  level_id: string | null;
  modes: string[];
  statuses: string[];
};
type PendingFacilitatorEvaluation =
  Database["public"]["Functions"]["get_my_pending_facilitator_evaluations"]["Returns"][number];

async function fetchStudentCourses(student: Student): Promise<StudentCourse[]> {
  const [academic, online] = await Promise.all([
    supabase.from("enrollments").select("course_id,level_id,status").eq("student_id", student.id),
    supabase
      .from("online_course_enrollments")
      .select("course_id,level_id,status")
      .eq("student_id", student.id),
  ]);
  if (academic.error) throw academic.error;
  if (online.error) throw online.error;

  const enrollments = new Map<
    string,
    { course_id: string; level_id: string | null; modes: Set<string>; statuses: Set<string> }
  >();
  const addEnrollment = (
    courseId: string,
    levelId: string | null,
    mode: string,
    status: string,
  ) => {
    const row = enrollments.get(courseId) ?? {
      course_id: courseId,
      level_id: null,
      modes: new Set<string>(),
      statuses: new Set<string>(),
    };
    if (status === "active" && levelId) row.level_id = levelId;
    row.modes.add(mode);
    row.statuses.add(status);
    enrollments.set(courseId, row);
  };
  for (const enrollment of academic.data ?? [])
    addEnrollment(enrollment.course_id, enrollment.level_id, "Academic", enrollment.status);
  for (const enrollment of online.data ?? [])
    addEnrollment(enrollment.course_id, enrollment.level_id, "Online", enrollment.status);
  if (student.course_id && !enrollments.has(student.course_id)) {
    enrollments.set(student.course_id, {
      course_id: student.course_id,
      level_id: student.level_id,
      modes: new Set([student.study_mode === "online" ? "Online" : "Academic"]),
      statuses: new Set(["assigned"]),
    });
  }

  const courseIds = [...enrollments.keys()];
  if (!courseIds.length) return [];
  const { data: courses, error: coursesError } = await supabase
    .from("courses")
    .select("id,title,duration")
    .in("id", courseIds);
  if (coursesError) throw coursesError;
  const courseById = new Map(courses.map((course) => [course.id, course]));
  return [...enrollments.values()].map((enrollment) => ({
    ...enrollment,
    title: courseById.get(enrollment.course_id)?.title ?? "Course no longer available",
    duration: courseById.get(enrollment.course_id)?.duration ?? null,
    modes: [...enrollment.modes],
    statuses: [...enrollment.statuses],
  }));
}

export function StudentPortal({ selectedCourseId }: { selectedCourseId: string | null }) {
  const { user, loading, error: sessionError } = useUser();
  const [section, setSection] = useState<PortalSection>("overview");
  const [enrollmentPhone, setEnrollmentPhone] = useState("");
  const [passwordReset, setPasswordReset] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("resetPassword") === "1",
  );

  useEffect(() => {
    if (!user) return;
    let checking = false;
    let disposed = false;
    let sessionReplaced = false;
    let failureNotified = false;
    const checkActiveSession = async () => {
      if (checking || sessionReplaced) return;
      checking = true;
      try {
        const { data: isCurrent, error } = await supabase.rpc("register_student_device_session");
        if (disposed) return;
        if (error) {
          console.error("Could not verify the active student device:", error);
          if (!failureNotified) {
            toast.error("Could not verify your active device", { description: error.message });
            failureNotified = true;
          }
          return;
        }
        failureNotified = false;
        if (isCurrent === true) return;

        sessionReplaced = true;
        toast.warning(
          "Your account was opened on another device. This session is being signed out.",
        );
        const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
        if (signOutError) {
          console.error("Could not end the replaced student session:", signOutError);
          toast.error("Could not sign out this device", { description: signOutError.message });
        }
      } catch (reason) {
        if (disposed) return;
        console.error("Could not verify the active student device:", reason);
        if (!failureNotified) {
          toast.error("Could not verify your active device", {
            description:
              reason instanceof Error
                ? reason.message
                : "The session check could not be completed.",
          });
          failureNotified = true;
        }
      } finally {
        checking = false;
      }
    };

    const interval = window.setInterval(() => void checkActiveSession(), 15_000);
    return () => {
      disposed = true;
      window.clearInterval(interval);
    };
  }, [user]);

  if (passwordReset || user?.app_metadata?.["password_reset_required"] === true) {
    return (
      <PasswordResetPage
        destination="/student"
        forced={user?.app_metadata?.["password_reset_required"] === true}
        onComplete={() => {
          window.history.replaceState({}, "", "/student");
          setPasswordReset(false);
        }}
      />
    );
  }

  if (loading) return <PortalMessage title="Loading student portal…" />;
  if (sessionError)
    return (
      <PortalMessage
        title="Could not load your sign-in session"
        detail={sessionError.message}
        retry={() => window.location.reload()}
      />
    );
  if (!user)
    return (
      <StudentSignIn selectedCourseId={selectedCourseId} onEnrollmentPhone={setEnrollmentPhone} />
    );

  return (
    <StudentWorkspace
      userId={user.id}
      email={user.email ?? ""}
      section={section}
      onSection={setSection}
      selectedCourseId={selectedCourseId}
      enrollmentPhone={enrollmentPhone || String(user.user_metadata?.["phone"] ?? "")}
      onEnrollmentPhone={setEnrollmentPhone}
    />
  );
}

function StudentAnnouncements({ studentId }: { studentId: string }) {
  const announcementsQuery = useQuery({
    queryKey: ["student-announcements", studentId],
    queryFn: async () => {
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("announcements")
        .select(
          "id, title, category, starts_at, ends_at, attachment_url, attachment_file_name, cta_label, cta_url",
        )
        .eq("published", true)
        .eq("show_to_students", true)
        .or(`starts_at.is.null,starts_at.lte.${now}`)
        .or(`ends_at.is.null,ends_at.gt.${now}`)
        .order("created_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  if (
    announcementsQuery.isLoading ||
    (!announcementsQuery.data?.length && !announcementsQuery.error)
  )
    return null;

  return (
    <section
      className="student-announcement-strip flex h-11 items-center gap-3 overflow-hidden border-b bg-brand-deep px-4 text-brand-foreground sm:px-6"
      aria-label="Student notices and memos"
    >
      {announcementsQuery.error ? (
        <div className="flex min-w-0 items-center gap-3 text-xs" role="alert">
          <strong className="shrink-0 uppercase tracking-wide text-primary">Notices</strong>
          <span>Student notices could not be loaded.</span>
          <button
            type="button"
            className="shrink-0 font-semibold underline"
            onClick={() => void announcementsQuery.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <strong className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-primary sm:text-xs">
            Notices & memos
          </strong>
          <div
            className="announcement-marquee min-w-0 flex-1"
            role="region"
            aria-label="Student notices"
            tabIndex={0}
          >
            <div className="announcement-marquee-track">
              {[0, 1].map((copy) => (
                <div
                  key={copy}
                  className="announcement-marquee-content gap-6 pr-6 text-xs sm:text-sm"
                  aria-hidden={copy === 1 ? true : undefined}
                >
                  {announcementsQuery.data?.map((item) => (
                    <span key={`${copy}-${item.id}`} className="flex shrink-0 items-center gap-2">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                      {item.category === "memo" && (
                        <strong className="uppercase text-primary">Memo:</strong>
                      )}
                      <span>{item.title}</span>
                      {item.category === "memo" && item.attachment_url && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 font-semibold text-primary underline underline-offset-2"
                          tabIndex={copy === 1 ? -1 : undefined}
                          onClick={async () => {
                            try {
                              await downloadContentAttachment(
                                item.attachment_url!,
                                item.attachment_file_name || item.title,
                              );
                            } catch (error) {
                              toast.error("Could not download memo", {
                                description: error instanceof Error ? error.message : undefined,
                              });
                            }
                          }}
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </button>
                      )}
                      {item.category !== "memo" && item.cta_label && item.cta_url && (
                        <a
                          href={item.cta_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          tabIndex={copy === 1 ? -1 : undefined}
                          className="font-semibold text-primary underline underline-offset-2"
                        >
                          {item.cta_label}
                        </a>
                      )}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function StudentSignIn({
  selectedCourseId,
  onEnrollmentPhone,
}: {
  selectedCourseId: string | null;
  onEnrollmentPhone: (phone: string) => void;
}) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);

  async function sendPasswordReset() {
    if (!email.trim()) {
      setError("Enter your email address first.");
      return;
    }
    setRecoveryBusy(true);
    setError("");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/student?resetPassword=1`,
    });
    setRecoveryBusy(false);
    if (resetError) setError(resetError.message);
    else
      toast.success("Password reset email sent", {
        description: "Check your inbox for the reset link.",
      });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    if (selectedCourseId && !/^\+?[0-9 ]{9,15}$/.test(phone.trim())) {
      setBusy(false);
      setError("Enter a valid mobile number for course enrollment and payments.");
      return;
    }
    const result =
      mode === "signin"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            options: {
              data: { full_name: name.trim(), phone: phone.trim() },
              emailRedirectTo: `${window.location.origin}/student${selectedCourseId ? `?course=${encodeURIComponent(selectedCourseId)}` : ""}`,
            },
          });
    setBusy(false);
    if (result.error) setError(result.error.message);
    else if (mode === "signup" && !result.data.session)
      toast.success("Check your email to confirm your account, then return to enroll.");
    else toast.success(mode === "signup" ? "Account created" : "Welcome back");
    if (!result.error && selectedCourseId) onEnrollmentPhone(phone.trim());
  }

  return (
    <div className="min-h-screen bg-muted/50">
      <header className="flex h-16 items-center justify-between border-b bg-background px-4 sm:px-8">
        <Link to="/" className="flex items-center gap-2.5" aria-label="Profia Institute home">
          <img src="/images/logo.png" alt="" className="h-10 w-auto" />
          <span>
            <span className="block text-sm font-extrabold leading-tight text-brand">PROFIA</span>
            <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Institute of Professionals
            </span>
          </span>
        </Link>
        <Link to="/" className="text-sm font-semibold text-brand hover:text-primary">
          ← Back to website
        </Link>
      </header>
      <main className="container-site grid min-h-[calc(100vh-4rem)] items-center gap-10 py-8 lg:grid-cols-[1fr_28rem] lg:py-12">
        <section className="relative hidden min-h-[34rem] overflow-hidden rounded-3xl bg-brand text-brand-foreground shadow-card lg:block">
          <img
            src="/images/profia_school.webp"
            alt="Students learning at Profia Institute"
            className="absolute inset-0 h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-hero-overlay" />
          <div className="absolute inset-x-0 bottom-0 p-10">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary">
              Learn · Grow · Succeed
            </p>
            <h2 className="mt-3 max-w-lg text-4xl font-extrabold leading-tight">
              Your learning journey, all in one place.
            </h2>
            <p className="mt-4 max-w-md leading-7 text-white/80">
              Access your courses, learning materials, assignments, results and student services.
            </p>
          </div>
        </section>
        <form
          onSubmit={submit}
          className="mx-auto w-full max-w-md space-y-5 rounded-2xl border bg-card p-7 shadow-lift sm:p-9"
        >
          <div>
            <p className="eyebrow">Profia student services</p>
            <h1 className="mt-2 text-2xl font-bold text-brand">
              {mode === "signin" ? "Student sign in" : "Create student account"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Existing students can link their record using its registered email. New learners can
              create an account here and will receive an online student record when they enroll.
            </p>
            {mode === "signin" && (
              <p className="mt-3 rounded-md border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
                A student account can be active on one device at a time. Signing in on another
                device ends the previous session.
              </p>
            )}
          </div>
          {mode === "signup" && (
            <label className="block space-y-1.5 text-sm font-medium">
              Full name
              <Input
                required
                autoComplete="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          )}
          {selectedCourseId && (
            <label className="block space-y-1.5 text-sm font-medium">
              Mobile money phone number
              <Input
                type="tel"
                required
                autoComplete="tel"
                placeholder="07xx xxx xxx"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            </label>
          )}
          <label className="block space-y-1.5 text-sm font-medium">
            Email
            <Input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="block space-y-1.5 text-sm font-medium">
            Password
            <span className="relative block">
              <Input
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="pr-11"
              />
              <button
                type="button"
                className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted-foreground"
                aria-label={showPassword ? "Hide password" : "Show password"}
                onClick={() => setShowPassword(!showPassword)}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </span>
          </label>
          {mode === "signin" && (
            <button
              type="button"
              className="text-sm font-semibold text-primary underline"
              disabled={recoveryBusy}
              onClick={() => void sendPasswordReset()}
            >
              {recoveryBusy ? "Sending reset link…" : "Forgot password?"}
            </button>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            >
              {error}
            </p>
          )}
          <Button className="w-full" disabled={busy} loading={busy}>
            {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
          <button
            type="button"
            className="w-full text-sm font-medium text-primary hover:underline"
            onClick={() => {
              setError("");
              setMode(mode === "signin" ? "signup" : "signin");
            }}
          >
            {mode === "signin"
              ? "New to the student portal? Create an account"
              : "Already have an account? Sign in"}
          </button>
        </form>
      </main>
    </div>
  );
}

function StudentWorkspace({
  userId,
  email,
  section,
  onSection,
  selectedCourseId,
  enrollmentPhone,
  onEnrollmentPhone,
}: {
  userId: string;
  email: string;
  section: PortalSection;
  onSection: (section: PortalSection) => void;
  selectedCourseId: string | null;
  enrollmentPhone: string;
  onEnrollmentPhone: (phone: string) => void;
}) {
  const queryClient = useQueryClient();
  const [phoneDraft, setPhoneDraft] = useState(enrollmentPhone);
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const contentRef = useRef<HTMLDivElement>(null);
  const profilePhotoQuery = useQuery({
    queryKey: ["profile-photo", userId],
    queryFn: async () => (await fetchProfilePhotos([userId])).get(userId) ?? null,
    staleTime: 50 * 60_000,
  });
  useEffect(() => setPhoneDraft(enrollmentPhone), [enrollmentPhone]);
  useEffect(() => {
    const updateOnlineStatus = () => setIsOnline(navigator.onLine);
    updateOnlineStatus();
    window.addEventListener("online", updateOnlineStatus);
    window.addEventListener("offline", updateOnlineStatus);
    return () => {
      window.removeEventListener("online", updateOnlineStatus);
      window.removeEventListener("offline", updateOnlineStatus);
    };
  }, []);
  const studentQuery = useQuery({
    queryKey: ["student", "record", userId, selectedCourseId, enrollmentPhone],
    enabled: !selectedCourseId || Boolean(enrollmentPhone),
    queryFn: async () => {
      let claimedId: string | null;
      if (selectedCourseId) {
        const phone = enrollmentPhone;
        if (!phone) throw new Error("Enter your mobile money phone number to finish enrollment.");
        const { data, error: enrollError } = await supabase.rpc("enroll_online_course", {
          _course_id: selectedCourseId,
          _phone: phone,
        });
        if (enrollError) throw enrollError;
        claimedId = data?.[0]?.student_id ?? null;
      } else {
        const { data, error: claimError } = await supabase.rpc("claim_student_record");
        if (claimError) throw claimError;
        claimedId = data;
      }
      if (!claimedId) return null;
      const { data, error } = await supabase
        .from("students")
        .select("*")
        .eq("id", claimedId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const facilitatorEvaluationsQuery = useQuery({
    queryKey: ["student", "pending-facilitator-evaluations", studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id && studentQuery.data.status === "active"),
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_my_pending_facilitator_evaluations");
      if (error) throw error;
      return data;
    },
  });
  const studentCoursesQuery = useQuery({
    queryKey: ["student", "course-enrollments", studentQuery.data?.id],
    enabled: Boolean(studentQuery.data?.id),
    queryFn: async () => {
      if (!studentQuery.data) throw new Error("Student record is not available.");
      return fetchStudentCourses(studentQuery.data);
    },
    staleTime: 20_000,
    refetchInterval: 30_000,
  });
  const accessibleCourses = (studentCoursesQuery.data ?? []).filter(
    (course) => course.statuses.includes("active") || course.statuses.includes("assigned"),
  );
  const activeCourse =
    accessibleCourses.find((course) => course.course_id === activeCourseId) ??
    accessibleCourses.find((course) => course.course_id === selectedCourseId) ??
    accessibleCourses.find((course) => course.course_id === studentQuery.data?.course_id) ??
    accessibleCourses[0] ??
    null;
  useEffect(() => {
    if (activeCourse && activeCourse.course_id !== activeCourseId) {
      setActiveCourseId(activeCourse.course_id);
    }
  }, [activeCourse, activeCourseId]);
  useEffect(() => {
    if (
      studentQuery.data?.study_mode === "online" &&
      !["overview", "online", "fees", "progression", "feedback", "messages", "profile"].includes(
        section,
      )
    ) {
      onSection("overview");
    }
  }, [onSection, section, studentQuery.data?.study_mode]);
  useScrollReveal(contentRef, `${section}:${studentQuery.data?.id ?? ""}`, true);

  function submitEnrollmentPhone(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const phone = phoneDraft.trim();
    if (!/^\+?[0-9 ]{9,15}$/.test(phone)) {
      toast.error("Enter a valid mobile number for course enrollment and payments.");
      return;
    }
    onEnrollmentPhone(phone);
  }

  async function signOut() {
    const result = await signOutWithAudit();
    if (result.error) {
      toast.error(
        result.signedOut
          ? "Signed out, but activity recording was incomplete"
          : "Could not sign out",
        { description: result.error.message },
      );
    }
  }

  if (selectedCourseId && !enrollmentPhone) {
    return (
      <PortalMessage
        title="Mobile number needed to enroll"
        detail="Enter the mobile money number that should be linked to your online course enrollment."
        action={
          <form onSubmit={submitEnrollmentPhone} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <Input
              type="tel"
              required
              autoComplete="tel"
              placeholder="07xx xxx xxx"
              value={phoneDraft}
              onChange={(event) => setPhoneDraft(event.target.value)}
            />
            <Button type="submit">Continue enrollment</Button>
          </form>
        }
      />
    );
  }

  if (studentQuery.isLoading) return <PortalMessage title="Linking your student record…" />;
  if (studentQuery.error)
    return (
      <PortalMessage
        title="Could not load your student record"
        detail={studentQuery.error.message}
        retry={() => studentQuery.refetch()}
      />
    );
  if (!studentQuery.data) {
    return (
      <PortalMessage
        title="Student record not linked"
        detail="No existing student record was found for this account. New learners can enroll in an online course to create their student record automatically."
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <a href="/online-courses">Browse online courses</a>
            </Button>
            <Button variant="outline" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
        }
      />
    );
  }

  const student = studentQuery.data;
  if (student.status === "suspended") {
    return (
      <PortalMessage
        title="Portal access is suspended"
        detail="Please contact the Institute administration for assistance."
        action={
          <Button variant="outline" onClick={() => void signOut()}>
            <LogOut /> Sign out
          </Button>
        }
      />
    );
  }
  if (facilitatorEvaluationsQuery.isLoading) {
    return (
      <PortalMessage
        title="Checking required facilitator evaluations…"
        detail="Please wait while we check whether any term evaluations are due."
      />
    );
  }
  if (facilitatorEvaluationsQuery.error) {
    return (
      <PortalMessage
        title="Could not check required facilitator evaluations"
        detail={facilitatorEvaluationsQuery.error.message}
        retry={() => void facilitatorEvaluationsQuery.refetch()}
        action={
          <Button variant="outline" onClick={() => void signOut()}>
            <LogOut /> Sign out
          </Button>
        }
      />
    );
  }
  const pendingFacilitatorEvaluations = facilitatorEvaluationsQuery.data ?? [];
  const nextFacilitatorEvaluation = pendingFacilitatorEvaluations[0];
  if (nextFacilitatorEvaluation) {
    return (
      <RequiredFacilitatorEvaluations
        studentName={`${student.first_name} ${student.last_name}`}
        evaluation={nextFacilitatorEvaluation}
        remainingCount={pendingFacilitatorEvaluations.length}
        onSignOut={() => void signOut()}
      />
    );
  }

  const pageTitle: Record<PortalSection, string> = {
    overview: "My dashboard",
    online: "My online courses",
    elearning: "E-learning",
    learning: "Learning materials",
    assignments: "Assignments",
    cats: "CATs",
    results: "My results",
    fees: "Fees & payments",
    "semester-registration": "Semester registration",
    progression: "Course levels",
    feedback: "Course feedback",
    messages: "Messages",
    newsletters: "Newsletters",
    profile: "My profile",
  };
  const links: { id: PortalSection; title: string; icon: typeof BookOpen }[] = [
    { id: "overview", title: "Overview", icon: GraduationCap },
    { id: "online", title: "My online courses", icon: BookOpen },
    { id: "elearning", title: "E-learning", icon: Video },
    { id: "learning", title: "Learning materials", icon: BookOpen },
    { id: "assignments", title: "Assignments", icon: ClipboardList },
    { id: "cats", title: "CATs", icon: ClipboardCheck },
    { id: "results", title: "Results", icon: FileText },
    { id: "fees", title: "Fees", icon: Wallet },
    { id: "semester-registration", title: "Semester registration", icon: CalendarDays },
    { id: "progression", title: "Levels & units", icon: GraduationCap },
    { id: "feedback", title: "Feedback", icon: ClipboardCheck },
    { id: "messages", title: "Messages", icon: Mail },
    { id: "newsletters", title: "Newsletters", icon: Newspaper },
    { id: "profile", title: "My profile", icon: UserRound },
  ];
  const onlineOnly = student.study_mode === "online";
  const visibleLinks = links.filter(
    ({ id }) =>
      !onlineOnly ||
      [
        "overview",
        "online",
        "elearning",
        "fees",
        "semester-registration",
        "progression",
        "feedback",
        "messages",
        "newsletters",
        "profile",
      ].includes(id),
  );
  const linkGroups: { title: string; ids: PortalSection[] }[] = [
    {
      title: onlineOnly ? "Online learning" : "Learning",
      ids: [
        "overview",
        "online",
        "elearning",
        "learning",
        "assignments",
        "cats",
        "results",
        "progression",
        "feedback",
        "messages",
        "newsletters",
      ],
    },
    { title: "Account", ids: ["fees", "semester-registration", "profile"] },
  ];
  const visibleGroups = linkGroups
    .map((group) => ({
      ...group,
      ids: group.ids.filter((id) => visibleLinks.some((link) => link.id === id)),
    }))
    .filter((group) => group.ids.length > 0);
  const mobileLinks: PortalSection[] = onlineOnly
    ? ["overview", "online", "newsletters", "fees"]
    : ["overview", "online", "newsletters", "fees"];
  const mobileLabels: Partial<Record<PortalSection, string>> = {
    overview: "Home",
    online: "Courses",
    assignments: "Tasks",
  };

  return (
    <div className="portal-workspace student-app-shell student-workspace min-h-dvh bg-muted/40">
      <header className="portal-topbar student-app-header sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 py-3 text-foreground backdrop-blur-xl sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            to="/"
            className="flex shrink-0 items-center gap-2.5"
            aria-label="Profia Institute home"
          >
            <img src="/images/logo.png" alt="" className="h-10 w-auto" />
            <span className="hidden sm:inline">
              <span className="block text-sm font-extrabold leading-tight text-brand">PROFIA</span>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Student services
              </span>
            </span>
          </Link>
          <span aria-hidden="true" className="text-border">
            /
          </span>
          <span className="truncate text-sm font-semibold text-foreground">
            {pageTitle[section]}
          </span>
        </div>
        <div className="flex items-center gap-3">
          {!onlineOnly && accessibleCourses.length > 1 && (
            <label className="hidden items-center gap-2 text-xs font-medium sm:flex">
              <span className="sr-only">Active course</span>
              <select
                aria-label="Active course"
                className={`${selectClass} max-w-56`}
                value={activeCourse?.course_id ?? ""}
                onChange={(event) => setActiveCourseId(event.target.value)}
              >
                {accessibleCourses.map((course) => (
                  <option key={course.course_id} value={course.course_id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <NotificationBell
            userId={userId}
            onNavigate={(category) =>
              onSection(
                category === "messages"
                  ? "messages"
                   : category === "newsletters"
                     ? "newsletters"
                  : category === "student_feedback"
                    ? "feedback"
                    : category === "admission"
                      ? student.study_mode === "online"
                        ? "online"
                        : "learning"
                      : category === "academics"
                        ? "progression"
                        : category === "fees"
                          ? "fees"
                          : category === "results"
                            ? "results"
                            : "overview",
              )
            }
          />
          <span
            className={`hidden items-center gap-1.5 text-xs sm:inline-flex ${isOnline ? "text-muted-foreground" : "text-orange-700"}`}
            role="status"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${isOnline ? "bg-emerald-500" : "bg-orange-500"}`}
            />
            {isOnline ? "Online" : "Offline"}
          </span>
          <InstallAppButton />
          <Button size="sm" variant="outline" onClick={() => void signOut()}>
            <LogOut />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </header>
      {profilePhotoQuery.error && (
        <div
          className="flex flex-wrap items-center justify-center gap-2 border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-sm text-destructive"
          role="alert"
        >
          Could not load your profile photo.{" "}
          <button
            type="button"
            className="font-semibold underline"
            onClick={() => void profilePhotoQuery.refetch()}
          >
            Retry
          </button>
        </div>
      )}
      {!isOnline && (
        <div
          className="border-b border-orange-200 bg-orange-50 px-4 py-2 text-center text-sm text-orange-900"
          role="status"
        >
          You're offline. Reconnect to refresh your student information.
        </div>
      )}
      {!onlineOnly && accessibleCourses.length > 1 && (
        <div className="border-b bg-card px-4 py-2 sm:hidden">
          <label className="flex items-center gap-2 text-xs font-medium">
            Course materials for
            <select
              aria-label="Course materials for"
              className={`${selectClass} min-w-0 flex-1`}
              value={activeCourse?.course_id ?? ""}
              onChange={(event) => setActiveCourseId(event.target.value)}
            >
              {accessibleCourses.map((course) => (
                <option key={course.course_id} value={course.course_id}>
                  {course.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <StudentAnnouncements studentId={student.id} />
      <div className="mx-auto flex max-w-7xl flex-col lg:flex-row">
        <aside className="portal-sidebar hidden border-b bg-card p-4 lg:sticky lg:top-[65px] lg:block lg:h-[calc(100vh-65px)] lg:w-64 lg:shrink-0 lg:border-b-0 lg:border-r">
          <div className="portal-identity-card hidden rounded-2xl border bg-cream p-4 lg:block">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">My account</p>
            <ProfilePhotoAvatar
              src={profilePhotoQuery.data?.url}
              name={`${student.first_name} ${student.last_name}`}
              className="mt-4 h-12 w-12 rounded-xl"
            />
            <p className="mt-1 font-semibold text-brand">
              {student.first_name} {student.last_name}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Student no. {student.student_number}
            </p>
          </div>
          <nav
            className="portal-sidebar-nav flex gap-1 overflow-x-auto lg:mt-5 lg:flex-col lg:gap-4"
            aria-label="Student portal"
          >
            {visibleGroups.map((group) => (
              <div key={group.title} className="flex shrink-0 gap-1 lg:flex-col">
                <p className="hidden px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground lg:block">
                  {group.title}
                </p>
                {visibleLinks
                  .filter((link) => group.ids.includes(link.id))
                  .map(({ id, title, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSection(id)}
                      aria-current={section === id ? "page" : undefined}
                      className={`portal-nav-link flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${section === id ? "is-active bg-accent text-brand shadow-sm ring-1 ring-primary/15" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                    >
                      <Icon className="h-4 w-4" />
                      {title}
                    </button>
                  ))}
              </div>
            ))}
          </nav>
        </aside>
        <main className="portal-main student-app-content min-w-0 flex-1 p-4 pb-8 sm:p-6 lg:p-8">
          <div
            key={section}
            ref={contentRef}
            className="portal-content dashboard-section-transition mx-auto max-w-6xl"
          >
            <p className="eyebrow">Student services / {student.student_number}</p>
            <h1 className="mb-6 mt-1 text-2xl font-bold text-brand sm:text-3xl">
              {pageTitle[section]}
            </h1>
            {section === "overview" &&
              (onlineOnly ? (
                <OnlineStudentOverview student={student} onNavigate={onSection} />
              ) : (
                <StudentOverview
                  student={student}
                  onNavigate={onSection}
                  activeCourseId={activeCourse?.course_id ?? null}
                  onCourseChange={setActiveCourseId}
                />
              ))}
            {section === "online" && <OnlineCoursesSection student={student} />}
            {section === "elearning" && <LiveClassesPanel />}
            {section === "learning" && (
              <LearningSection
                courseId={activeCourse?.course_id ?? null}
                levelId={
                  activeCourse?.level_id ??
                  (activeCourse?.course_id === student.course_id ? student.level_id : null)
                }
                studentId={student.id}
                enrolled={activeCourse?.statuses.includes("active") ?? false}
              />
            )}
            {section === "assignments" && (
              <AssignmentsSection student={student} courseId={activeCourse?.course_id ?? null} />
            )}
            {section === "cats" && (
              <StudentCatsSection
                courseId={activeCourse?.course_id ?? null}
                kasnebNumber={student.kasneb_number}
              />
            )}
            {section === "results" && <ResultsSection studentId={student.id} />}
            {section === "fees" && (
              <FeesSection
                studentId={student.id}
                studentNumber={student.student_number}
                userId={userId}
              />
            )}
            {section === "semester-registration" && (
              <StudentSemesterRegistration student={student} />
            )}
            {section === "progression" && (
              <StudentProgressionSection
                student={student}
                activeCourseId={activeCourse?.course_id ?? null}
              />
            )}
            {section === "feedback" && <StudentFeedbackSection studentId={student.id} />}
            {section === "messages" && (
              <StudentMessagesSection studentId={student.id} userId={userId} />
            )}
            {section === "newsletters" && <NewsletterReader role="student" />}
            {section === "profile" && (
              <ProfileSection
                student={student}
                userId={userId}
                photo={profilePhotoQuery.data ?? null}
                photoError={profilePhotoQuery.error}
                refresh={() => {
                  void Promise.all([
                    queryClient.invalidateQueries({ queryKey: ["student", "record", userId] }),
                    queryClient.invalidateQueries({ queryKey: ["profile-photo", userId] }),
                  ]);
                }}
              />
            )}
          </div>
        </main>
      </div>
      <nav
        className="portal-mobile-nav student-mobile-nav fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-background/95 px-2 pt-1 backdrop-blur-xl lg:hidden"
        aria-label="Student app"
      >
        {mobileLinks.map((id) => {
          const link = links.find((item) => item.id === id);
          if (!link) return null;
          const Icon = link.icon;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSection(id)}
              aria-current={section === id ? "page" : undefined}
              className={`portal-mobile-link flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold ${section === id ? "is-active text-brand" : "text-muted-foreground"}`}
            >
              <Icon className="h-5 w-5" />
              <span className="max-w-full truncate">{mobileLabels[id] ?? link.title}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={`flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-semibold ${moreOpen || !mobileLinks.includes(section) ? "text-brand" : "text-muted-foreground"}`}
        >
          <Ellipsis className="h-5 w-5" />
          <span>More</span>
        </button>
      </nav>
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="student-more-sheet rounded-t-3xl">
          <SheetHeader className="mb-5 pr-8 text-left">
            <SheetTitle>More student services</SheetTitle>
            <SheetDescription>Learning tools and account settings</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-3 pb-2">
            {visibleLinks
              .filter((link) => !mobileLinks.includes(link.id))
              .map(({ id, title, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSection(id);
                    setMoreOpen(false);
                  }}
                  className={`flex min-h-16 items-center gap-3 rounded-2xl border p-4 text-left text-sm font-semibold ${section === id ? "border-brand bg-brand/5 text-brand" : "bg-card hover:bg-muted"}`}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  {title}
                </button>
              ))}
          </div>
          <p className="mt-5 truncate text-xs text-muted-foreground">{email}</p>
        </SheetContent>
      </Sheet>
    </div>
  );
}

function StudentOverview({
  student,
  onNavigate,
  activeCourseId,
  onCourseChange,
}: {
  student: Student;
  onNavigate: (section: PortalSection) => void;
  activeCourseId: string | null;
  onCourseChange: (courseId: string) => void;
}) {
  const coursesQuery = useQuery({
    queryKey: ["student", "course-enrollments", student.id],
    queryFn: () => fetchStudentCourses(student),
    staleTime: 20_000,
    refetchInterval: 30_000,
  });
  const selectedCourse = coursesQuery.data?.find((course) => course.course_id === activeCourseId);
  const selectedLevelId =
    selectedCourse?.level_id ?? (activeCourseId === student.course_id ? student.level_id : null);
  const levelQuery = useQuery({
    queryKey: ["student", "course-level", selectedLevelId],
    enabled: Boolean(selectedLevelId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("course_levels")
        .select(
          "id,name,code,total_fee,fee_structure_url,fee_structure_path,fee_structure_file_name",
        )
        .eq("id", selectedLevelId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const levelUnits = useQuery({
    queryKey: ["student", "course-level-units", selectedLevelId],
    enabled: Boolean(selectedLevelId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("course_units")
        .select("id,code,title,semester")
        .eq("level_id", selectedLevelId!)
        .order("sort_order")
        .order("title");
      if (error) throw error;
      return data;
    },
  });
  const [results, fees, payments, assignments] = [
    useQuery({
      queryKey: ["student", "results", student.id],
      queryFn: async () => {
        const { data, error } = await supabase
          .from("results")
          .select("id")
          .eq("student_id", student.id)
          .eq("published", true);
        if (error) throw error;
        return data;
      },
    }),
    useQuery({
      queryKey: ["student", "fee-total", student.id],
      queryFn: async () => {
        const { data, error } = await supabase
          .from("fees")
          .select("amount")
          .eq("student_id", student.id);
        if (error) throw error;
        return data;
      },
    }),
    useQuery({
      queryKey: ["student", "payment-total", student.id],
      queryFn: async () => {
        const { data, error } = await supabase
          .from("payments")
          .select("amount")
          .eq("student_id", student.id)
          .eq("status", "confirmed");
        if (error) throw error;
        return data;
      },
    }),
    useQuery({
      queryKey: ["student", "assignments", student.id, activeCourseId],
      enabled: !!activeCourseId,
      queryFn: async () => {
        const { data, error } = await supabase
          .from("assignments")
          .select("id")
          .eq("course_id", activeCourseId!)
          .eq("published", true);
        if (error) throw error;
        return data;
      },
    }),
  ];
  const balance =
    (fees.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0) -
    (payments.data ?? []).reduce((sum, row) => sum + Number(row.amount), 0);
  const metrics = [
    {
      title: "Courses",
      value: coursesQuery.isLoading ? "…" : String(coursesQuery.data?.length ?? 0),
      icon: BookOpen,
    },
    {
      title: "Results published",
      value: results.isLoading ? "…" : String(results.data?.length ?? 0),
      icon: FileText,
    },
    {
      title: "Assignments",
      value: assignments.isLoading ? "…" : String(assignments.data?.length ?? 0),
      icon: ClipboardList,
    },
    {
      title: "Fee balance",
      value: fees.isLoading || payments.isLoading ? "…" : (formatKES(balance) ?? "KES 0"),
      icon: Wallet,
    },
  ];
  const navMap: PortalSection[] = ["online", "results", "assignments", "fees"];
  return (
    <div className="space-y-6">
      <section
        data-scroll-reveal
        className="rounded-2xl bg-gradient-brand p-6 text-brand-foreground shadow-card sm:p-8"
      >
        <p className="text-sm font-semibold text-brand-foreground/75">
          Student number · {student.student_number}
        </p>
        <h2 className="mt-2 text-2xl font-bold sm:text-3xl">Welcome, {student.first_name}</h2>
        <p className="mt-2 text-sm text-brand-foreground/80">
          {coursesQuery.data?.length
            ? `${coursesQuery.data.length} course${coursesQuery.data.length === 1 ? "" : "s"} enrolled`
            : "Your student information and learning services"}
        </p>
      </section>
      <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold text-brand">Your courses</h3>
        {coursesQuery.isLoading ? (
          <p className="mt-2 text-sm text-muted-foreground">Loading course enrolments…</p>
        ) : coursesQuery.error ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Could not load all your courses: {coursesQuery.error.message}
          </p>
        ) : coursesQuery.data?.length ? (
          <ul className="mt-3 divide-y">
            {coursesQuery.data.map((course) => (
              <li
                key={course.course_id}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div>
                  <p className="font-medium">{course.title}</p>
                  {course.duration && (
                    <p className="text-xs text-muted-foreground">{course.duration}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {course.modes.map((mode) => (
                    <Badge key={`${course.course_id}-${mode}`} variant="outline">
                      {mode}
                    </Badge>
                  ))}
                  {course.statuses.map((status) => (
                    <Badge key={`${course.course_id}-${status}`} variant="secondary">
                      {status.replaceAll("_", " ")}
                    </Badge>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={course.course_id === activeCourseId ? "secondary" : "outline"}
                  disabled={
                    !course.statuses.includes("active") && !course.statuses.includes("assigned")
                  }
                  onClick={() => onCourseChange(course.course_id)}
                >
                  {course.course_id === activeCourseId ? "Selected course" : "View course"}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">No course enrolments are recorded.</p>
        )}
      </section>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ title, value, icon: Icon }, index) => (
          <button
            key={title}
            type="button"
            data-scroll-reveal
            onClick={() => {
              const destination = navMap[index];
              if (destination) onNavigate(destination);
            }}
            className="rounded-xl border bg-card p-5 text-left shadow-card"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-primary">
              <Icon className="h-4 w-4" />
            </span>
            <p className="mt-4 text-sm text-muted-foreground">{title}</p>
            <p className="mt-1 truncate font-semibold text-brand">{value}</p>
          </button>
        ))}
      </div>
      {selectedLevelId && (
        <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-semibold text-brand">
                {selectedCourse?.title ? `${selectedCourse.title} level` : "Your course level"}
              </h3>
              {levelQuery.isLoading ? (
                <p className="mt-2 text-sm text-muted-foreground">Loading your level…</p>
              ) : levelQuery.error ? (
                <p role="alert" className="mt-2 text-sm text-destructive">
                  Could not load your course level: {levelQuery.error.message}
                </p>
              ) : (
                <p className="mt-1 text-lg font-semibold">
                  {levelQuery.data?.name ?? "Course level"}
                  {levelQuery.data?.code ? ` · ${levelQuery.data.code}` : ""}
                </p>
              )}
            </div>
            {(levelQuery.data?.fee_structure_path || levelQuery.data?.fee_structure_url) && (
              <FeeStructureActions
                path={levelQuery.data.fee_structure_path}
                url={levelQuery.data.fee_structure_url}
                filename={
                  levelQuery.data.fee_structure_file_name ??
                  `${levelQuery.data.name}-fee-structure.pdf`
                }
                title={`${levelQuery.data.name} fee structure`}
              />
            )}
          </div>
          {levelQuery.data && (
            <p className="mt-2 text-sm text-muted-foreground">
              Level fee: {formatKES(levelQuery.data.total_fee)}
            </p>
          )}
          {levelUnits.error ? (
            <p role="alert" className="mt-3 text-sm text-destructive">
              Could not load your units: {levelUnits.error.message}
            </p>
          ) : levelUnits.data?.length ? (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {levelUnits.data.map((unit) => (
                <li key={unit.id} className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                  {unit.code && <strong>{unit.code} · </strong>}
                  {unit.title}
                  {unit.semester && (
                    <span className="block text-xs text-muted-foreground">{unit.semester}</span>
                  )}
                </li>
              ))}
            </ul>
          ) : levelUnits.isLoading ? (
            <p className="mt-3 text-sm text-muted-foreground">Loading your units…</p>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              No units are assigned to this level yet.
            </p>
          )}
        </section>
      )}
      <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
        <h3 className="font-semibold text-brand">Your enrolment</h3>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted-foreground">Student number</dt>
            <dd className="font-medium">{student.student_number}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Status</dt>
            <dd>
              <Badge>{student.status}</Badge>
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Study mode</dt>
            <dd className="font-medium">{student.study_mode.replace("_", " ")}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Current semester</dt>
            <dd className="font-medium">{student.current_semester ?? "Not set"}</dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

function OnlineStudentOverview({
  student,
  onNavigate,
}: {
  student: Student;
  onNavigate: (section: PortalSection) => void;
}) {
  const selectedLevel = useQuery({
    queryKey: ["student", "online-course-level", student.level_id],
    enabled: Boolean(student.level_id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("course_levels")
        .select("name,code,fee_structure_url,fee_structure_path,fee_structure_file_name,total_fee")
        .eq("id", student.level_id!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const courses = useQuery({
    queryKey: ["student", "online-course-enrollments", student.id],
    queryFn: async () => {
      const { data: enrollments, error: enrollmentError } = await supabase
        .from("online_course_enrollments")
        .select("id,course_id,status,tuition_fee,exam_fee,certificate_fee")
        .eq("student_id", student.id)
        .eq("status", "active")
        .order("created_at");
      if (enrollmentError) throw enrollmentError;
      const ids = (enrollments ?? []).map((enrollment) => enrollment.course_id);
      if (!ids.length) return [];
      const { data: courseRecords, error: courseError } = await supabase
        .from("courses")
        .select("id,title,duration,image_url")
        .in("id", ids);
      if (courseError) throw courseError;
      const byId = new Map((courseRecords ?? []).map((course) => [course.id, course]));
      return (enrollments ?? []).flatMap((enrollment) => {
        const course = byId.get(enrollment.course_id);
        return course ? [{ ...enrollment, course }] : [];
      });
    },
  });
  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-gradient-brand p-6 text-brand-foreground shadow-card sm:p-8">
        <p className="text-sm font-semibold text-brand-foreground/75">
          Online learner · {student.student_number}
        </p>
        <h2 className="mt-2 text-2xl font-bold sm:text-3xl">Welcome, {student.first_name}</h2>
        <p className="mt-2 max-w-2xl text-sm text-brand-foreground/80">
          Your workspace is focused on your online learning, course fees, and account. Course
          lessons and materials are managed in the LMS.
        </p>
      </section>
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold text-brand">Your online courses</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Only courses assigned to your online learner account appear here.
            </p>
          </div>
          <Button type="button" onClick={() => onNavigate("online")}>
            Open my LMS
          </Button>
        </div>
        {courses.isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground">Loading your online courses…</p>
        ) : courses.error ? (
          <p role="alert" className="mt-4 text-sm text-destructive">
            Could not load online courses: {courses.error.message}
          </p>
        ) : courses.data?.length ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {courses.data.map(({ id, course, tuition_fee, exam_fee, certificate_fee }) => (
              <article key={id} className="overflow-hidden rounded-xl border">
                {course.image_url && (
                  <img
                    src={course.image_url}
                    alt=""
                    className="h-32 w-full object-cover"
                    loading="lazy"
                  />
                )}
                <div className="p-4">
                  <h4 className="font-semibold text-brand">{course.title}</h4>
                  {course.duration && (
                    <p className="mt-1 text-xs text-muted-foreground">{course.duration}</p>
                  )}
                  <p className="mt-3 text-sm">Tuition: {formatKES(tuition_fee)}</p>
                  {exam_fee > 0 && <p className="text-sm">Examination: {formatKES(exam_fee)}</p>}
                  {certificate_fee > 0 && (
                    <p className="text-sm">Certificate: {formatKES(certificate_fee)}</p>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            No active online LMS course is linked to this account yet. Contact admissions if you
            have recently been admitted.
          </p>
        )}
      </section>
      {selectedLevel.data && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5 shadow-card">
          <div>
            <h3 className="font-semibold text-brand">
              {selectedLevel.data.name}
              {selectedLevel.data.code ? ` · ${selectedLevel.data.code}` : ""}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Level fee: {formatKES(selectedLevel.data.total_fee)}
            </p>
          </div>
          {(selectedLevel.data.fee_structure_path || selectedLevel.data.fee_structure_url) && (
            <FeeStructureActions
              path={selectedLevel.data.fee_structure_path}
              url={selectedLevel.data.fee_structure_url}
              filename={
                selectedLevel.data.fee_structure_file_name ??
                `${selectedLevel.data.name}-fee-structure.pdf`
              }
              title={`${selectedLevel.data.name} fee structure`}
            />
          )}
        </section>
      )}
      {selectedLevel.error && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive"
        >
          Could not load your fee structure details: {selectedLevel.error.message}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={() => onNavigate("fees")}
          className="rounded-xl border bg-card p-5 text-left shadow-card hover:border-primary"
        >
          <Wallet className="h-5 w-5 text-primary" />
          <p className="mt-3 font-semibold text-brand">Fees & payments</p>
          <p className="mt-1 text-sm text-muted-foreground">Review balances and payment history.</p>
        </button>
        <button
          type="button"
          onClick={() => onNavigate("profile")}
          className="rounded-xl border bg-card p-5 text-left shadow-card hover:border-primary"
        >
          <UserRound className="h-5 w-5 text-primary" />
          <p className="mt-3 font-semibold text-brand">My account</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your learner profile and contact details.
          </p>
        </button>
      </div>
    </div>
  );
}

function LearningSection({
  courseId,
  levelId,
  studentId,
  enrolled,
}: {
  courseId: string | null;
  levelId: string | null;
  studentId: string;
  enrolled: boolean;
}) {
  const query = useQuery({
    queryKey: ["student", "materials", courseId, levelId],
    enabled: !!courseId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("learning_materials")
        .select("*")
        .eq("course_id", courseId!)
        .eq("published", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return filterMaterialsForLevel(data, levelId);
    },
  });
  return (
    <div className="space-y-5">
      <section className="space-y-3 rounded-xl border bg-card p-5 shadow-card">
        <div>
          <h2 className="font-semibold text-brand">Module downloads</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Download official documents for your enrolled course.
          </p>
        </div>
        {courseId && enrolled ? (
          <AdmissionLetterDownload studentId={studentId} courseId={courseId} />
        ) : (
          <p className="text-sm text-muted-foreground">
            Your admission letter will be available here after you are enrolled in a course.
          </p>
        )}
      </section>
      {!courseId ? (
        <Empty
          title="No course assigned"
          detail="Learning materials will appear after a course has been assigned to your student profile."
        />
      ) : query.isLoading ? (
        <Loading />
      ) : query.error ? (
        <ErrorCard error={query.error.message} retry={() => query.refetch()} />
      ) : query.data?.length ? (
        <div className="space-y-3">
          {query.data.map((material) => (
            <article
              key={material.id}
              data-scroll-reveal
              className="rounded-xl border bg-card p-5 shadow-card"
            >
              <h2 className="font-semibold text-brand">{material.title}</h2>
              <p className="mt-1 text-xs uppercase tracking-wide text-primary">
                {material.material_type}
              </p>
              {material.description && (
                <p className="mt-2 text-sm text-muted-foreground">{material.description}</p>
              )}
              <LearningMaterialViewer
                title={material.title}
                materialType={material.material_type}
                url={material.external_url}
                filePath={material.file_path}
                className="mt-3"
              />
            </article>
          ))}
        </div>
      ) : (
        <Empty
          title="No learning materials yet"
          detail="Your instructor has not published course materials yet."
        />
      )}
    </div>
  );
}

type OnlineEnrollment = Tables<"online_course_enrollments">;
type OnlineLessonProgress =
  Database["public"]["Functions"]["list_online_course_lessons"]["Returns"][number];
type PaymentStage = "tuition_30" | "tuition_balance" | "certificate_fee" | "exam_fee";

function OnlineCoursesSection({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const [enrollmentId, setEnrollmentId] = useState("");
  const enrollmentsQuery = useQuery({
    queryKey: ["student", "online-enrollments", student.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("online_course_enrollments")
        .select("*")
        .eq("student_id", student.id)
        .eq("status", "active")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (!data.length) return [];
      const { data: courses, error: courseError } = await supabase
        .from("courses")
        .select(
          "id,title,duration,online_syllabus,online_intro_video_url,online_lecturer_name,online_lecturer_email,online_lecturer_phone",
        )
        .in(
          "id",
          data.map((enrollment) => enrollment.course_id),
        );
      if (courseError) throw courseError;
      const courseById = new Map(courses.map((course) => [course.id, course]));
      return data.map((enrollment) => ({
        enrollment,
        course: courseById.get(enrollment.course_id),
      }));
    },
  });
  useEffect(() => {
    const enrollments = enrollmentsQuery.data ?? [];
    if (!enrollments.some((item) => item.enrollment.id === enrollmentId))
      setEnrollmentId(enrollments[0]?.enrollment.id ?? "");
  }, [enrollmentId, enrollmentsQuery.data]);
  const selected = enrollmentsQuery.data?.find((item) => item.enrollment.id === enrollmentId);
  const selectedEnrollment = selected?.enrollment;
  const lessonsQuery = useQuery({
    queryKey: ["student", "online-lessons", selectedEnrollment?.course_id],
    enabled: !!selectedEnrollment,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_online_course_lessons", {
        _course_id: selectedEnrollment!.course_id,
      });
      if (error) throw error;
      return data;
    },
  });
  const paymentsQuery = useQuery({
    queryKey: ["student", "online-payments", selectedEnrollment?.id],
    enabled: !!selectedEnrollment,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("online_course_payments")
        .select("*")
        .eq("enrollment_id", selectedEnrollment!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const paymentMutation = useMutation({
    mutationFn: async (stage: PaymentStage) => {
      if (!selectedEnrollment) throw new Error("Choose an online course first.");
      const { data, error } = await supabase.functions.invoke("create-online-payment", {
        body: { enrollmentId: selectedEnrollment.id, stage },
      });
      if (error) {
        if ("context" in error && error.context instanceof Response) {
          const response = await error.context
            .clone()
            .json()
            .catch(() => null);
          if (typeof response?.error === "string") throw new Error(response.error);
        }
        throw error;
      }
      if (!data?.success) throw new Error(data?.error ?? "Payment request could not be started.");
      return data;
    },
    onSuccess: async () => {
      toast.success("PayHero payment request sent", {
        description:
          "Approve the mobile money prompt. Access is updated when the payment is verified.",
      });
      await queryClient.invalidateQueries({ queryKey: ["student", "online-payments"] });
    },
    onError: (error) => toast.error("Could not start payment", { description: error.message }),
  });
  const completeLesson = useMutation({
    mutationFn: async (lessonId: string) => {
      const { error } = await supabase.rpc("complete_online_lesson", { _lesson_id: lessonId });
      if (error) throw error;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["student", "online-lessons"] });
    },
    onError: (error) =>
      toast.error("Could not save lesson progress", { description: error.message }),
  });

  if (enrollmentsQuery.isLoading) return <Loading />;
  if (enrollmentsQuery.error)
    return (
      <ErrorCard error={enrollmentsQuery.error.message} retry={() => enrollmentsQuery.refetch()} />
    );
  if (!enrollmentsQuery.data?.length)
    return (
      <Empty
        title="No online courses enrolled"
        detail="Choose a course from the public Online Courses catalogue to create your student number and start learning."
      />
    );

  const confirmedPayments =
    paymentsQuery.data?.filter((payment) => payment.status === "confirmed") ?? [];
  const tuitionPaid = confirmedPayments
    .filter((payment) => payment.stage === "tuition_30" || payment.stage === "tuition_balance")
    .reduce((sum, payment) => sum + Number(payment.amount), 0);
  const initialAmount = Math.ceil(Number(selectedEnrollment?.tuition_fee ?? 0) * 0.3);
  const tuitionTarget = Number(selectedEnrollment?.tuition_fee ?? 0);
  const allLessons = lessonsQuery.data ?? [];
  const allLessonsCompleted =
    allLessons.length > 0 && allLessons.every((lesson) => lesson.completed);
  const payPending = paymentMutation.isPending;

  return (
    <div className="space-y-5">
      <label className="block max-w-xl space-y-1.5 text-sm font-medium">
        Enrolled courses
        <select
          className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          value={enrollmentId}
          onChange={(event) => setEnrollmentId(event.target.value)}
        >
          {enrollmentsQuery.data.map(({ enrollment, course }) => (
            <option key={enrollment.id} value={enrollment.id}>
              {course?.title ?? "Online course"}
            </option>
          ))}
        </select>
      </label>
      {selectedEnrollment && selected?.course && (
        <>
          <section className="rounded-xl border bg-card p-5 shadow-card">
            <h2 className="text-xl font-semibold text-brand">{selected.course.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {selected.course.duration ?? "Online study"}
              {selected.course.online_lecturer_name
                ? ` · Lecturer: ${selected.course.online_lecturer_name}`
                : ""}
            </p>
            {selected.course.online_intro_video_url && (
              <a
                className="mt-2 inline-block text-sm font-medium text-primary hover:underline"
                href={selected.course.online_intro_video_url}
                target="_blank"
                rel="noreferrer"
              >
                Watch course introduction ↗
              </a>
            )}
            <div className="mt-4 border-t pt-4">
              <h3 className="font-semibold text-brand">Module downloads</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Download your official admission letter for this enrolled course.
              </p>
              <AdmissionLetterDownload studentId={student.id} courseId={selected.course.id} />
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <FeeMetric label="Tuition paid" value={formatKES(tuitionPaid) ?? "KES 0"} />
              <FeeMetric
                label="Tuition balance"
                value={formatKES(Math.max(0, tuitionTarget - tuitionPaid)) ?? "KES 0"}
              />
              <FeeMetric
                label="Exam + certificate fees"
                value={
                  formatKES(
                    Number(selectedEnrollment.exam_fee ?? 0) +
                      Number(selectedEnrollment.certificate_fee ?? 0),
                  ) ?? "KES 0"
                }
              />
            </div>
            {paymentsQuery.error && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                Could not load verified online payments: {paymentsQuery.error.message}
              </p>
            )}
            {tuitionPaid < initialAmount && initialAmount > 0 ? (
              <Button
                className="mt-4"
                disabled={payPending}
                onClick={() => paymentMutation.mutate("tuition_30")}
              >
                {payPending
                  ? "Connecting to PayHero…"
                  : `Pay 30% tuition (${formatKES(initialAmount - tuitionPaid)})`}
              </Button>
            ) : tuitionPaid < tuitionTarget ? (
              <Button
                className="mt-4"
                disabled={payPending}
                onClick={() => paymentMutation.mutate("tuition_balance")}
              >
                {payPending
                  ? "Connecting to PayHero…"
                  : `Pay remaining tuition (${formatKES(tuitionTarget - tuitionPaid)})`}
              </Button>
            ) : (
              <p className="mt-4 text-sm font-medium text-primary">Tuition paid in full.</p>
            )}
          </section>

          {lessonsQuery.error ? (
            <ErrorCard error={lessonsQuery.error.message} retry={() => lessonsQuery.refetch()} />
          ) : lessonsQuery.isLoading ? (
            <Loading />
          ) : (
            <section className="space-y-3">
              <h2 className="font-semibold text-brand">Course outline and lessons</h2>
              {allLessons.length ? (
                allLessons.map((lesson) => (
                  <OnlineLessonCard
                    key={lesson.id}
                    lesson={lesson}
                    completing={completeLesson.isPending}
                    onComplete={() => completeLesson.mutate(lesson.id)}
                  />
                ))
              ) : (
                <Empty
                  title="Course outline coming soon"
                  detail="The lecturer has not published lessons for this course yet."
                />
              )}
            </section>
          )}

          {tuitionPaid >= tuitionTarget && allLessonsCompleted && (
            <section className="rounded-xl border bg-card p-5 shadow-card">
              <h2 className="font-semibold text-brand">Examination and certificate</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                These are separate course charges. Payment is confirmed against your student number.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {Number(selectedEnrollment.exam_fee ?? 0) > 0 && (
                  <Button
                    variant="outline"
                    disabled={
                      payPending ||
                      confirmedPayments.some((payment) => payment.stage === "exam_fee")
                    }
                    onClick={() => paymentMutation.mutate("exam_fee")}
                  >
                    Pay exam fee · {formatKES(Number(selectedEnrollment.exam_fee ?? 0))}
                  </Button>
                )}
                {Number(selectedEnrollment.certificate_fee ?? 0) > 0 && (
                  <Button
                    variant="outline"
                    disabled={
                      payPending ||
                      confirmedPayments.some((payment) => payment.stage === "certificate_fee")
                    }
                    onClick={() => paymentMutation.mutate("certificate_fee")}
                  >
                    Pay certificate fee ·{" "}
                    {formatKES(Number(selectedEnrollment.certificate_fee ?? 0))}
                  </Button>
                )}
              </div>
            </section>
          )}
        </>
      )}
      {paymentsQuery.data && (
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-semibold text-brand">Online payment history</h2>
          <div className="mt-2 divide-y">
            {paymentsQuery.data.map((payment) => (
              <div key={payment.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span>
                  {payment.stage.replaceAll("_", " ")} · {payment.reference}
                </span>
                <span>
                  {formatKES(Number(payment.amount))} · {payment.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function OnlineLessonCard({
  lesson,
  completing,
  onComplete,
}: {
  lesson: OnlineLessonProgress & {
    completed: boolean;
    locked: boolean;
  };
  completing: boolean;
  onComplete: () => void;
}) {
  return (
    <article className="rounded-xl border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-brand">{lesson.title}</h3>
          <p className="text-xs text-muted-foreground">
            {lesson.section_title} · {Math.ceil(lesson.duration_seconds / 60)} min
            {lesson.is_preview ? " · Free preview" : ""}
          </p>
        </div>
        <Badge variant={lesson.locked ? "outline" : lesson.completed ? "default" : "secondary"}>
          {lesson.locked ? "Locked" : lesson.completed ? "Completed" : "Available"}
        </Badge>
      </div>
      {lesson.description && (
        <p className="mt-2 text-sm text-muted-foreground">{lesson.description}</p>
      )}
      {lesson.locked ? (
        <p className="mt-3 text-sm text-muted-foreground">
          Complete the free preview and pay the required tuition stage to unlock this lesson.
        </p>
      ) : (
        <>
          {lesson.notes && <div className="mt-3 whitespace-pre-line text-sm">{lesson.notes}</div>}
          {lesson.video_url && (
            <a
              className="mt-3 inline-block text-sm font-medium text-primary hover:underline"
              href={lesson.video_url}
              target="_blank"
              rel="noreferrer"
            >
              Watch lesson video ↗
            </a>
          )}
          {lesson.file_path && (
            <PrivateStorageMedia path={lesson.file_path} label="Open lesson file" />
          )}
          {!lesson.completed && (
            <Button
              className="mt-3"
              size="sm"
              variant="outline"
              disabled={completing}
              onClick={onComplete}
            >
              Mark lesson complete
            </Button>
          )}
        </>
      )}
    </article>
  );
}

function FeeMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  );
}

function AssignmentsSection({ student, courseId }: { student: Student; courseId: string | null }) {
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const assignmentsQuery = useQuery({
    queryKey: ["student", "assignment-list", student.id, courseId],
    enabled: !!courseId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("assignments")
        .select("*")
        .eq("course_id", courseId!)
        .eq("published", true)
        .order("due_date", { ascending: true });
      if (error) throw error;
      return data;
    },
  });
  const submissionsQuery = useQuery({
    queryKey: ["student", "assignment-submissions", student.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("submissions")
        .select("*")
        .eq("student_id", student.id);
      if (error) throw error;
      return data;
    },
  });
  useEffect(() => {
    const timer = window.setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!courseId)
    return (
      <Empty
        title="No course assigned"
        detail="Assignments will appear after your course has been assigned."
      />
    );
  if (assignmentsQuery.isLoading) return <Loading />;
  if (assignmentsQuery.error)
    return (
      <ErrorCard
        error={assignmentsQuery.error.message}
        retry={() => void assignmentsQuery.refetch()}
      />
    );
  return assignmentsQuery.data?.length ? (
    <div className="space-y-3">
      {submissionsQuery.error && (
        <ErrorCard
          error={`Assignments loaded, but submission status could not be checked: ${submissionsQuery.error.message}`}
          retry={() => void submissionsQuery.refetch()}
        />
      )}
      {assignmentsQuery.data.map((assignment) => {
        const submission = submissionsQuery.data?.find(
          (row) => row.assignment_id === assignment.id,
        );
        const submissionOpen = isAssignmentOpenForSubmission(assignment.due_date, currentTime);
        const deadlinePassed = !submissionOpen;
        return (
          <article
            key={assignment.id}
            data-scroll-reveal
            className="rounded-xl border bg-card p-5 shadow-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h2 className="font-semibold text-brand">{assignment.title}</h2>
              <Badge variant={submission ? "default" : "secondary"}>
                {submission?.grade
                  ? "Marked"
                  : submission
                    ? "Submitted"
                    : deadlinePassed
                      ? "Closed"
                      : "Not submitted"}
              </Badge>
            </div>
            {assignment.instructions && (
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
                {assignment.instructions}
              </p>
            )}
            {assignment.due_date && (
              <p className="mt-3 text-xs text-muted-foreground">
                Submission deadline: {new Date(assignment.due_date).toLocaleString("en-KE")}
              </p>
            )}
            {assignment.file_path && (
              <PrivateStorageMedia path={assignment.file_path} label="Open assignment file" />
            )}
            {submission?.feedback && (
              <p className="mt-3 rounded-lg bg-accent p-3 text-sm">
                Feedback: {submission.feedback}
              </p>
            )}
            {submission?.grade && (
              <p className="mt-3 text-sm font-medium">Grade: {submission.grade}</p>
            )}
            {submission?.comment && (
              <p className="mt-3 whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm">
                Your submission: {submission.comment}
              </p>
            )}
            {submissionsQuery.isLoading ? (
              <p className="mt-4 border-t pt-4 text-sm text-muted-foreground">
                Checking your submission…
              </p>
            ) : submissionsQuery.error ? null : submission ? (
              <div className="mt-4 space-y-2 border-t pt-4">
                <SubmissionFileDownloads paths={submissionFilePaths(submission)} />
                <p className="text-sm text-muted-foreground">
                  Submitted {new Date(submission.submitted_at).toLocaleString("en-KE")}.
                  {submissionFilePaths(submission).length > 1
                    ? ` ${submissionFilePaths(submission).length} files attached.`
                    : ""}
                </p>
              </div>
            ) : deadlinePassed ? (
              <p className="mt-4 border-t pt-4 text-sm font-medium text-muted-foreground">
                Submission closed. This assignment remains available for revision.
              </p>
            ) : (
              <SubmitAssignment
                student={student}
                assignmentId={assignment.id}
                dueDate={assignment.due_date ?? ""}
              />
            )}
          </article>
        );
      })}
    </div>
  ) : (
    <Empty
      title="No assignments yet"
      detail="Published assignments for your course level will appear here."
    />
  );
}

function SubmitAssignment({
  student,
  assignmentId,
  dueDate,
}: {
  student: Student;
  assignmentId: string;
  dueDate: string;
}) {
  const queryClient = useQueryClient();
  const [files, setFiles] = useState<File[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!isAssignmentOpenForSubmission(dueDate)) {
      toast.error("The submission deadline has passed.");
      return;
    }
    if (!files.length && !comment.trim()) {
      toast.error("Add a file or a submission comment.");
      return;
    }
    const maxFileSize = 50 * 1024 * 1024;
    if (files.some((file) => file.size > maxFileSize)) {
      toast.error("Submission file is too large", {
        description: "Each submission file must be up to 50 MB.",
      });
      return;
    }
    setBusy(true);
    const uploadedPaths: string[] = [];
    try {
      for (const file of files) {
        const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        const path = `${student.id}/${assignmentId}/${crypto.randomUUID()}-${safeFileName}`;
        const { error: uploadError } = await supabase.storage
          .from("submissions")
          .upload(path, file, {
            ...(file.type ? { contentType: file.type } : {}),
            upsert: false,
          });
        if (uploadError) {
          let description = uploadError.message;
          if (uploadedPaths.length) {
            const { error: cleanupError } = await supabase.storage
              .from("submissions")
              .remove(uploadedPaths);
            if (cleanupError) {
              description += ` Earlier uploaded files could not be cleaned up: ${cleanupError.message}`;
            }
          }
          toast.error("Could not upload submission files", { description });
          return;
        }
        uploadedPaths.push(path);
      }

      const { error: saveError } = await supabase.from("submissions").insert({
        assignment_id: assignmentId,
        student_id: student.id,
        file_path: uploadedPaths[0] ?? null,
        file_paths: uploadedPaths,
        comment: comment.trim() || null,
      });

      if (saveError) {
        let description = saveError.message;
        if (uploadedPaths.length) {
          const { error: cleanupError } = await supabase.storage
            .from("submissions")
            .remove(uploadedPaths);
          if (cleanupError) {
            description += ` The uploaded file could not be cleaned up: ${cleanupError.message}`;
          }
        }
        toast.error("Could not submit assignment", { description });
        return;
      }

      toast.success("Assignment submitted");
      setFiles([]);
      setComment("");
      await queryClient.invalidateQueries({
        queryKey: ["student", "assignment-submissions", student.id],
      });
    } catch (error) {
      let description =
        error instanceof Error ? error.message : "The submission could not be saved.";
      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage
          .from("submissions")
          .remove(uploadedPaths);
        if (cleanupError) {
          description += ` Uploaded files could not be cleaned up: ${cleanupError.message}`;
        }
      }
      toast.error("Could not submit assignment", { description });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-4 space-y-2 border-t pt-4">
      <label className="block text-sm font-medium">
        Your comment
        <Textarea rows={2} value={comment} onChange={(event) => setComment(event.target.value)} />
      </label>
      <label className="block text-sm font-medium">
        Submission files
        <input
          className="mt-1 block w-full text-sm"
          type="file"
          multiple
          disabled={busy}
          onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
        />
        <span className="mt-1 block text-xs text-muted-foreground">
          You can attach multiple files. Each file must be 50 MB or smaller.
        </span>
      </label>
      <Button
        className="mt-2"
        size="sm"
        disabled={busy}
        loading={busy}
        onClick={() => void submit()}
      >
        {busy ? "Submitting…" : "Submit assignment"}
      </Button>
    </div>
  );
}

function ResultsSection({ studentId }: { studentId: string }) {
  const query = useQuery({
    queryKey: ["student", "results", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("results")
        .select("*")
        .eq("student_id", studentId)
        .eq("published", true)
        .order("academic_year", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  if (query.isLoading) return <Loading />;
  if (query.error) return <ErrorCard error={query.error.message} retry={() => query.refetch()} />;
  return query.data?.length ? (
    <div className="overflow-x-auto rounded-xl border bg-card shadow-card">
      <table className="w-full min-w-[580px] text-left text-sm">
        <thead>
          <tr className="border-b text-xs uppercase text-muted-foreground">
            <th className="px-4 py-3">Unit</th>
            <th className="px-4 py-3">Semester</th>
            <th className="px-4 py-3">Year</th>
            <th className="px-4 py-3">Score</th>
            <th className="px-4 py-3">Grade</th>
          </tr>
        </thead>
        <tbody>
          {query.data.map((result) => (
            <tr key={result.id} className="border-b last:border-0">
              <td className="px-4 py-3 font-medium">{result.unit_name}</td>
              <td className="px-4 py-3">{result.semester ?? "—"}</td>
              <td className="px-4 py-3">{result.academic_year ?? "—"}</td>
              <td className="px-4 py-3">{result.score === null ? "—" : `${result.score}%`}</td>
              <td className="px-4 py-3">{result.grade ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <Empty
      title="No results published"
      detail="Published results will appear here after assessment."
    />
  );
}

function showReceiptPopup(windowRef: Window, ready: boolean) {
  if (windowRef.closed) return;
  windowRef.document.title = ready ? "Receipt download started" : "Preparing your receipt";
  windowRef.document.head.innerHTML = `<meta name="viewport" content="width=device-width, initial-scale=1"><style>
    *{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f4f1ed;color:#211d1c;font:14px Inter,Arial,sans-serif}
    main{width:min(410px,100%);text-align:center;animation:card-in .45s cubic-bezier(.2,.8,.2,1) both}
    .printer{position:relative;z-index:2;padding:14px 14px 12px;border:1px solid #45413f;border-radius:24px;background:linear-gradient(145deg,#383533,#211f1e);box-shadow:0 18px 34px #211d1c35,0 5px 0 #171615}
    .printer-top{display:flex;align-items:center;justify-content:space-between;margin:0 2px 11px;color:#f7f4f1}
    .brand{display:grid;width:24px;height:24px;place-items:center;border-radius:5px;background:#f1582b;color:#fff;font-size:14px;font-weight:800}
    .home{border:0;border-radius:999px;background:#55514f;padding:7px 12px;color:#fff;font-size:11px;font-weight:700}
    .screen{padding:15px;border:1px solid #363331;border-radius:14px;background:#151413;color:#f8f6f4;text-align:left}
    .summary{display:flex;justify-content:space-between;gap:12px}
    .plan{font-size:13px;font-weight:700}.caption{margin-top:3px;color:#a8a3a0;font-size:11px}
    .status{display:flex;align-items:center;gap:8px;margin-top:16px;color:#c7c2bf;font-size:11px}
    .status-mark{display:grid;width:15px;height:15px;place-items:center;border-radius:50%;background:#f1582b;color:#fff}
    .done .status-mark{background:#399b6c}
    .slot{height:7px;margin:13px 10px 0;border-radius:9px;background:#111;box-shadow:inset 0 2px 3px #000}
    .paper-window{height:244px;margin:-1px 42px 0;overflow:hidden;background:#d8d4d0;box-shadow:inset 0 4px 8px #0002}
    .paper{position:relative;min-height:238px;padding:17px 18px 20px;background:repeating-linear-gradient(to bottom,#fff 0,#fff 11px,#f7f5f2 12px,#fff 13px);color:#373331;text-align:left;box-shadow:0 8px 14px #0002;transform:translateY(-102%);animation:paper-feed 1.5s cubic-bezier(.2,.75,.25,1) .15s forwards}
    .paper:after{position:absolute;right:0;bottom:-1px;left:0;height:9px;background:linear-gradient(135deg,#d8d4d0 25%,transparent 25%) 0 0/12px 9px,linear-gradient(225deg,#d8d4d0 25%,transparent 25%) 0 0/12px 9px;content:""}
    .paper-brand{font-size:10px;font-weight:800;letter-spacing:.13em;text-align:center}
    .paper-title{margin-top:5px;font-size:8px;letter-spacing:.16em;text-align:center}
    .rule{margin:13px 0;border:0;border-top:1px dashed #c9c4c0}
    .paper-line{display:flex;justify-content:space-between;gap:8px;font-size:8px;line-height:1.8}
    .paper-line strong{font-weight:700}
    .barcode{height:25px;margin:13px auto 0;width:67%;background:repeating-linear-gradient(90deg,#282523 0,#282523 1px,transparent 1px,transparent 3px,#282523 3px,#282523 5px,transparent 5px,transparent 7px)}
    .order-code{margin-top:4px;color:#77716d;font-size:7px;letter-spacing:.2em;text-align:center}
    .message{margin:21px 0 0;color:#57514e;font-size:14px;font-weight:700}
    .detail{margin:6px 0 0;color:#77716d;font-size:12px;line-height:1.5}
    .ready-mark{display:inline-grid;width:17px;height:17px;place-items:center;border-radius:50%;background:#399b6c;color:white;animation:ready-pop .4s cubic-bezier(.2,.8,.2,1) both}
    @keyframes card-in{from{opacity:0;transform:translateY(10px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
    @keyframes paper-feed{0%{transform:translateY(-102%)}18%{transform:translateY(-92%)}38%{transform:translateY(-58%)}58%{transform:translateY(-43%)}78%,100%{transform:translateY(0)}}
    @keyframes ready-pop{0%{transform:scale(.5) rotate(-12deg);opacity:0}70%{transform:scale(1.18) rotate(4deg);opacity:1}100%{transform:scale(1) rotate(0)}}
    @media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;scroll-behavior:auto!important}.paper{transform:translateY(0)}}
  </style>`;
  windowRef.document.body.innerHTML = ready
    ? `<main role="status" aria-live="polite"><div class="printer"><div class="printer-top"><span class="brand" aria-hidden="true">P</span><span class="home">PROFIA INSTITUTE</span></div><div class="screen"><div class="summary"><div><div class="plan">Fee payment</div><div class="caption">Official school receipt</div></div><div class="plan">PDF</div></div><div class="status done"><span class="status-mark">✓</span>Receipt ready</div></div><div class="slot"></div></div><div class="paper-window" aria-hidden="true"><div class="paper"><div class="paper-brand">PROFIA INSTITUTE</div><div class="paper-title">OFFICIAL FEE RECEIPT</div><hr class="rule"><div class="paper-line"><span>Document</span><strong>PDF RECEIPT</strong></div><hr class="rule"><div class="paper-line"><strong>Thank you for your payment</strong></div><div class="barcode"></div><div class="order-code">SECURE RECEIPT</div></div></div><p class="message"><span class="ready-mark">✓</span> Receipt ready</p><p class="detail">Your secure receipt download has started.</p></main>`
    : `<main role="status" aria-live="polite"><div class="printer"><div class="printer-top"><span class="brand" aria-hidden="true">P</span><span class="home">PROFIA INSTITUTE</span></div><div class="screen"><div class="summary"><div><div class="plan">Fee payment</div><div class="caption">Preparing official receipt</div></div><div class="plan">PDF</div></div><div class="status"><span class="status-mark">•</span>Printing your receipt</div></div><div class="slot"></div></div><div class="paper-window" aria-hidden="true"><div class="paper"><div class="paper-brand">PROFIA INSTITUTE</div><div class="paper-title">OFFICIAL FEE RECEIPT</div><hr class="rule"><div class="paper-line"><span>Document</span><strong>PDF RECEIPT</strong></div><hr class="rule"><div class="paper-line"><strong>Thank you for your payment</strong></div><div class="barcode"></div><div class="order-code">SECURE RECEIPT</div></div></div><p class="message">Preparing your receipt</p><p class="detail">Creating your secure, school-branded PDF…</p></main>`;
}

function StudentCourseUnitPicker({ student, courseId }: { student: Student; courseId: string }) {
  const queryClient = useQueryClient();
  const [selectedUnitIds, setSelectedUnitIds] = useState<string[]>([]);
  const unitsQuery = useQuery({
    queryKey: ["student", "course-unit-selections", student.id, courseId],
    queryFn: async () => {
      const [academic, online, units, selections] = await Promise.all([
        supabase
          .from("enrollments")
          .select("level_id")
          .eq("student_id", student.id)
          .eq("course_id", courseId)
          .eq("status", "active"),
        supabase
          .from("online_course_enrollments")
          .select("level_id")
          .eq("student_id", student.id)
          .eq("course_id", courseId)
          .eq("status", "active"),
        supabase
          .from("course_units")
          .select("id,code,title,semester,level_id")
          .eq("course_id", courseId)
          .order("sort_order")
          .order("title"),
        supabase
          .from("student_course_units")
          .select("unit_id")
          .eq("student_id", student.id)
          .eq("course_id", courseId),
      ]);
      if (academic.error) throw academic.error;
      if (online.error) throw online.error;
      if (units.error) throw units.error;
      if (selections.error) throw selections.error;
      const activeEnrollments = [...(academic.data ?? []), ...(online.data ?? [])];
      if (!activeEnrollments.length && student.course_id !== courseId) {
        throw new Error("You are not actively enrolled in this course.");
      }
      const activeLevelIds = new Set(
        activeEnrollments.flatMap((enrollment) =>
          enrollment.level_id ? [enrollment.level_id] : [],
        ),
      );
      if (!activeLevelIds.size && student.course_id === courseId && student.level_id) {
        activeLevelIds.add(student.level_id);
      }
      return {
        units: (units.data ?? []).filter(
          (unit) =>
            unit.level_id === null || !activeLevelIds.size || activeLevelIds.has(unit.level_id),
        ),
        selectedIds: (selections.data ?? []).map((selection) => selection.unit_id),
      };
    },
  });
  useEffect(() => {
    setSelectedUnitIds(unitsQuery.data?.selectedIds ?? []);
  }, [unitsQuery.data]);
  const saveUnits = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("save_my_course_unit_selections", {
        _course_id: courseId,
        _unit_ids: selectedUnitIds,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Your course unit choices are saved");
      await queryClient.invalidateQueries({
        queryKey: ["student", "course-unit-selections", student.id, courseId],
      });
    },
    onError: (error) =>
      toast.error("Could not save your unit choices", { description: error.message }),
  });

  if (unitsQuery.isLoading)
    return (
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Choose your course units</h2>
        <p className="mt-2 text-sm text-muted-foreground">Loading available units…</p>
      </section>
    );
  if (unitsQuery.error)
    return (
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Choose your course units</h2>
        <p role="alert" className="mt-2 text-sm text-destructive">
          Could not load course units: {unitsQuery.error.message}
        </p>
      </section>
    );
  const units = unitsQuery.data?.units ?? [];
  return (
    <section className="rounded-xl border bg-card p-5 shadow-card">
      <h2 className="font-semibold text-brand">Choose your course units</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Select the units you are taking. You can change your selections at any time.
      </p>
      {units.length ? (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {units.map((unit) => (
            <li key={unit.id}>
              <label className="flex h-full cursor-pointer gap-2 rounded-lg border p-3 text-sm">
                <input
                  type="checkbox"
                  checked={selectedUnitIds.includes(unit.id)}
                  onChange={(event) =>
                    setSelectedUnitIds((current) =>
                      event.target.checked
                        ? [...current, unit.id]
                        : current.filter((id) => id !== unit.id),
                    )
                  }
                />
                <span>
                  {unit.code ? `${unit.code} · ` : ""}
                  {unit.title}
                  {unit.semester && (
                    <span className="block text-xs text-muted-foreground">{unit.semester}</span>
                  )}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          No units have been configured for this course level yet.
        </p>
      )}
      <Button
        type="button"
        className="mt-4"
        disabled={saveUnits.isPending || !units.length}
        onClick={() => saveUnits.mutate()}
      >
        {saveUnits.isPending ? "Saving choices…" : "Save unit choices"}
      </Button>
    </section>
  );
}

function StudentProgressionSection({
  student,
  activeCourseId,
}: {
  student: Student;
  activeCourseId: string | null;
}) {
  const queryClient = useQueryClient();
  const [levelId, setLevelId] = useState("");
  const [message, setMessage] = useState("");
  const courseId = activeCourseId ?? student.course_id;
  const studentCoursesQuery = useQuery({
    queryKey: ["student", "course-enrollments", student.id],
    queryFn: () => fetchStudentCourses(student),
    staleTime: 20_000,
  });
  const selectedCourse = studentCoursesQuery.data?.find((course) => course.course_id === courseId);
  const currentLevelId =
    selectedCourse?.level_id ?? (courseId === student.course_id ? student.level_id : null);
  const levelsQuery = useQuery({
    queryKey: ["student", "course-levels", courseId],
    enabled: Boolean(courseId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("course_levels")
        .select("id,name,description,total_fee,sort_order")
        .eq("course_id", courseId!)
        .eq("published", true)
        .order("sort_order");
      if (error) throw error;
      return data;
    },
  });
  const unitsQuery = useQuery({
    queryKey: ["student", "course-level-units", courseId],
    enabled: Boolean(courseId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("course_units")
        .select("id,level_id,title,code,semester")
        .eq("course_id", courseId!)
        .order("sort_order");
      if (error) throw error;
      return data;
    },
  });
  const applicationsQuery = useQuery({
    queryKey: ["student", "level-applications", student.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_level_applications")
        .select("id,level_id,status,student_message,admin_message,created_at")
        .eq("student_id", student.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const applyMutation = useMutation({
    mutationFn: async () => {
      if (!levelId) throw new Error("Choose the level you want to apply for.");
      const { error } = await supabase.rpc("submit_student_level_application", {
        _level_id: levelId,
        _message: message.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Level application sent", {
        description:
          "The administration has been notified. Your current units remain active until approval.",
      });
      setLevelId("");
      setMessage("");
      await queryClient.invalidateQueries({
        queryKey: ["student", "level-applications", student.id],
      });
    },
    onError: (error) =>
      toast.error("Could not submit level application", { description: error.message }),
  });
  if (!courseId)
    return (
      <PortalMessage title="Course not assigned" detail="Contact the administration for help." />
    );
  if (
    levelsQuery.isLoading ||
    unitsQuery.isLoading ||
    applicationsQuery.isLoading ||
    studentCoursesQuery.isLoading
  )
    return <Loading />;
  if (levelsQuery.error || unitsQuery.error || applicationsQuery.error || studentCoursesQuery.error)
    return (
      <ErrorCard
        error={
          levelsQuery.error?.message ??
          unitsQuery.error?.message ??
          applicationsQuery.error?.message ??
          studentCoursesQuery.error?.message ??
          "Could not load course levels."
        }
        retry={() => {
          void levelsQuery.refetch();
          void unitsQuery.refetch();
          void applicationsQuery.refetch();
          void studentCoursesQuery.refetch();
        }}
      />
    );
  const levels = levelsQuery.data ?? [];
  const currentLevel = levels.find((level) => level.id === currentLevelId) ?? levels[0];
  const nextLevels = levels.filter((level) => level.sort_order > (currentLevel?.sort_order ?? 0));
  const names = new Map(levels.map((level) => [level.id, level.name]));
  const hasPending = applicationsQuery.data?.some(
    (application) => application.status === "pending",
  );
  return (
    <div className="space-y-5">
      {courseId && <StudentCourseUnitPicker student={student} courseId={courseId} />}
      <section className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Course curriculum by level</h2>
        <div className="mt-4 space-y-3">
          {levels.map((level) => {
            const units = (unitsQuery.data ?? []).filter((unit) => unit.level_id === level.id);
            return (
              <details
                key={level.id}
                className="rounded-lg border p-4"
                open={level.id === currentLevelId}
              >
                <summary className="cursor-pointer font-semibold">
                  {level.name}
                  {level.id === currentLevelId ? " · Current level" : ""}
                  {level.total_fee > 0 ? ` · ${formatKES(level.total_fee)}` : ""}
                </summary>
                {level.description && (
                  <p className="mt-2 text-sm text-muted-foreground">{level.description}</p>
                )}
                {units.length ? (
                  <ul className="mt-3 divide-y">
                    {units.map((unit) => (
                      <li
                        key={unit.id}
                        className="flex flex-wrap justify-between gap-2 py-2 text-sm"
                      >
                        <span>{unit.title}</span>
                        <span className="text-muted-foreground">
                          {[unit.code, unit.semester].filter(Boolean).join(" · ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-sm text-muted-foreground">Units are being updated.</p>
                )}
              </details>
            );
          })}
        </div>
      </section>
      {courseId === student.course_id && (
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-semibold text-brand">Apply to progress to another level</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Review the curriculum above before applying. Administration approval is required before
            your student record and units are moved to the new level.
          </p>
          {hasPending ? (
            <p className="mt-4 rounded-lg bg-muted p-3 text-sm" role="status">
              Your level application is awaiting review.
            </p>
          ) : nextLevels.length ? (
            <form
              className="mt-4 grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                applyMutation.mutate();
              }}
            >
              <label className="grid gap-1.5 text-sm font-medium">
                Requested level
                <select
                  className="h-10 rounded-md border bg-background px-3"
                  required
                  value={levelId}
                  onChange={(event) => setLevelId(event.target.value)}
                >
                  <option value="">Select a higher level</option>
                  {nextLevels.map((level) => (
                    <option key={level.id} value={level.id}>
                      {level.name} ·{" "}
                      {(unitsQuery.data ?? []).filter((unit) => unit.level_id === level.id).length}{" "}
                      units
                    </option>
                  ))}
                </select>
              </label>
              {levelId && (
                <div className="rounded-lg bg-muted/50 p-3 text-sm">
                  <p className="font-semibold">Units in {names.get(levelId)}:</p>
                  <ul className="mt-2 list-inside list-disc">
                    {(unitsQuery.data ?? [])
                      .filter((unit) => unit.level_id === levelId)
                      .map((unit) => (
                        <li key={unit.id}>{unit.title}</li>
                      ))}
                  </ul>
                </div>
              )}
              <Textarea
                rows={3}
                maxLength={1000}
                placeholder="Optional message for the administration"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
              <Button
                disabled={applyMutation.isPending || !levelId}
                loading={applyMutation.isPending}
              >
                {applyMutation.isPending ? "Submitting…" : "Submit level application"}
              </Button>
            </form>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              No higher published level is currently available for your course.
            </p>
          )}
          {!!applicationsQuery.data?.length && (
            <div className="mt-5 border-t pt-4">
              <h3 className="font-semibold text-brand">Application history</h3>
              <ul className="mt-2 divide-y">
                {applicationsQuery.data.map((application) => (
                  <li key={application.id} className="py-3 text-sm">
                    <p className="font-medium">
                      {names.get(application.level_id) ?? "Course level"} · {application.status}
                    </p>
                    {application.admin_message && (
                      <p className="mt-1 text-muted-foreground">{application.admin_message}</p>
                    )}
                    <p className="mt-1 text-xs text-muted-foreground">
                      {new Date(application.created_at).toLocaleDateString("en-KE")}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function RequiredFacilitatorEvaluations({
  studentName,
  evaluation,
  remainingCount,
  onSignOut,
}: {
  studentName: string;
  evaluation: PendingFacilitatorEvaluation;
  remainingCount: number;
  onSignOut: () => void;
}) {
  const queryClient = useQueryClient();
  const [ratings, setRatings] = useState({
    punctuality: "",
    contentDelivery: "",
    studentTreatment: "",
    communicationSupport: "",
    overall: "",
  });
  const [comments, setComments] = useState("");
  const submitMutation = useMutation({
    mutationFn: async () => {
      if (Object.values(ratings).some((value) => !value)) {
        throw new Error("Rate each category before submitting.");
      }
      const { error } = await supabase.rpc("submit_my_facilitator_evaluation", {
        _period_id: evaluation.period_id,
        _facilitator_id: evaluation.facilitator_id,
        _unit_id: evaluation.unit_id,
        _punctuality: Number(ratings.punctuality),
        _content_delivery: Number(ratings.contentDelivery),
        _student_treatment: Number(ratings.studentTreatment),
        _communication_support: Number(ratings.communicationSupport),
        _overall_rating: Number(ratings.overall),
        _comments: comments.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Evaluation submitted", {
        description: "Thank you. Your next required evaluation will be shown now.",
      });
      setRatings({
        punctuality: "",
        contentDelivery: "",
        studentTreatment: "",
        communicationSupport: "",
        overall: "",
      });
      setComments("");
      await queryClient.invalidateQueries({
        queryKey: ["student", "pending-facilitator-evaluations"],
      });
    },
    onError: (error) =>
      toast.error("Could not submit evaluation", {
        description: error instanceof Error ? error.message : "The evaluation could not be saved.",
      }),
  });

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitMutation.mutate();
  }

  const ratingOptions = [
    { value: "1", label: "1 - Needs significant improvement" },
    { value: "2", label: "2 - Needs improvement" },
    { value: "3", label: "3 - Satisfactory" },
    { value: "4", label: "4 - Very good" },
    { value: "5", label: "5 - Excellent" },
  ];
  const criteria: {
    key: keyof typeof ratings;
    label: string;
  }[] = [
    { key: "punctuality", label: "Punctuality and time management" },
    { key: "contentDelivery", label: "Clarity and delivery of learning content" },
    { key: "studentTreatment", label: "Respectful and fair treatment of students" },
    { key: "communicationSupport", label: "Communication and learner support" },
    { key: "overall", label: "Overall facilitator rating" },
  ];

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <section className="w-full max-w-2xl rounded-xl border bg-card p-5 shadow-card sm:p-7">
        <p className="eyebrow">Required term evaluation</p>
        <h1 className="mt-1 text-2xl font-bold text-brand">Evaluate your facilitator</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Hello {studentName}. Complete each required evaluation to continue to your student portal.
          You have {remainingCount} evaluation{remainingCount === 1 ? "" : "s"} to submit.
        </p>
        <div className="mt-5 rounded-lg border bg-muted/30 p-4">
          <p className="font-semibold text-brand">{evaluation.facilitator_name}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {evaluation.unit_title} · {evaluation.term_label}, {evaluation.academic_year}
          </p>
        </div>
        <form className="mt-5 space-y-4" onSubmit={submit}>
          {criteria.map(({ key, label }) => (
            <label key={key} className="block space-y-1.5 text-sm font-medium">
              {label}
              <select
                className="h-10 w-full rounded-md border border-input bg-background px-3"
                required
                value={ratings[key]}
                onChange={(event) =>
                  setRatings((current) => ({ ...current, [key]: event.target.value }))
                }
              >
                <option value="">Choose a rating</option>
                {ratingOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="block space-y-1.5 text-sm font-medium">
            Suggestions or comments (optional)
            <Textarea
              maxLength={2000}
              rows={4}
              value={comments}
              onChange={(event) => setComments(event.target.value)}
              placeholder="Share a constructive suggestion or something the facilitator does well."
            />
          </label>
          <p className="text-xs text-muted-foreground">
            Your named response is visible only to the Super Admin and staff members explicitly
            authorized by the Super Admin. Facilitators cannot view individual responses.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={submitMutation.isPending}>
              {submitMutation.isPending ? "Submitting…" : "Submit and continue"}
            </Button>
            <Button type="button" variant="outline" onClick={onSignOut}>
              <LogOut /> Sign out
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}

function StudentFeedbackSection({ studentId }: { studentId: string }) {
  const queryClient = useQueryClient();
  const [category, setCategory] = useState("course");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const feedbackQuery = useQuery({
    queryKey: ["student", "course-feedback", studentId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_course_feedback")
        .select("id,category,subject,body,status,admin_reply,created_at")
        .eq("student_id", studentId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const submitMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("student_course_feedback").insert({
        student_id: studentId,
        category,
        subject: subject.trim(),
        body: body.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("Feedback sent to the administration");
      setSubject("");
      setBody("");
      await queryClient.invalidateQueries({ queryKey: ["student", "course-feedback", studentId] });
    },
    onError: (error) => toast.error("Could not submit feedback", { description: error.message }),
  });
  if (feedbackQuery.isLoading) return <Loading />;
  if (feedbackQuery.error)
    return <ErrorCard error={feedbackQuery.error.message} retry={() => feedbackQuery.refetch()} />;
  return (
    <div className="space-y-5">
      <form
        className="grid gap-3 rounded-xl border bg-card p-5 shadow-card"
        onSubmit={(event) => {
          event.preventDefault();
          submitMutation.mutate();
        }}
      >
        <div>
          <h2 className="font-semibold text-brand">Share feedback or report an issue</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Tell the administration about your course, progress, curriculum, or learning experience.
          </p>
        </div>
        <select
          className="h-10 rounded-md border bg-background px-3"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
        >
          <option value="course">Course experience</option>
          <option value="progress">Progress and support</option>
          <option value="curriculum">Curriculum or units</option>
          <option value="other">Other report</option>
        </select>
        <Input
          required
          maxLength={160}
          placeholder="Subject"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
        />
        <Textarea
          required
          minLength={1}
          maxLength={5000}
          rows={5}
          placeholder="Describe your feedback or report"
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <Button disabled={submitMutation.isPending} loading={submitMutation.isPending}>
          {submitMutation.isPending ? "Sending…" : "Send feedback"}
        </Button>
      </form>
      {!!feedbackQuery.data?.length && (
        <section className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-semibold text-brand">Previous feedback</h2>
          <ul className="mt-3 divide-y">
            {feedbackQuery.data.map((item) => (
              <li key={item.id} className="py-3">
                <p className="font-medium">{item.subject}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">
                  {item.body}
                </p>
                <p className="mt-1 text-xs capitalize text-muted-foreground">
                  {item.category} · {item.status}
                </p>
                {item.admin_reply && (
                  <p className="mt-2 rounded-md bg-muted p-3 text-sm">
                    Admin response: {item.admin_reply}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function StudentMessagesSection({ studentId, userId }: { studentId: string; userId: string }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const conversationQuery = useQuery({
    queryKey: ["portal-conversation", studentId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_or_create_student_conversation");
      if (error) throw error;
      return data;
    },
  });
  const messagesQuery = useQuery({
    queryKey: ["portal-messages", conversationQuery.data],
    enabled: Boolean(conversationQuery.data),
    refetchInterval: 10_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("portal_messages")
        .select("id,sender_id,body,read_at,created_at")
        .eq("conversation_id", conversationQuery.data!)
        .order("created_at");
      if (error) throw error;
      return data;
    },
  });
  useEffect(() => {
    const unread =
      messagesQuery.data?.filter((message) => message.sender_id !== userId && !message.read_at) ??
      [];
    if (!unread.length) return;
    void supabase
      .from("portal_messages")
      .update({ read_at: new Date().toISOString() })
      .in(
        "id",
        unread.map((message) => message.id),
      )
      .then(({ error }) => {
        if (error) toast.error("Could not mark messages as read", { description: error.message });
        else
          void queryClient.invalidateQueries({
            queryKey: ["portal-messages", conversationQuery.data],
          });
      });
  }, [conversationQuery.data, messagesQuery.data, queryClient, userId]);
  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!conversationQuery.data) throw new Error("Your message thread is not ready.");
      const { error } = await supabase.from("portal_messages").insert({
        conversation_id: conversationQuery.data,
        sender_id: userId,
        body: body.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setBody("");
      await queryClient.invalidateQueries({
        queryKey: ["portal-messages", conversationQuery.data],
      });
    },
    onError: (error) => toast.error("Could not send message", { description: error.message }),
  });
  if (conversationQuery.error)
    return (
      <ErrorCard
        error={conversationQuery.error.message}
        retry={() => conversationQuery.refetch()}
      />
    );
  if (messagesQuery.error)
    return <ErrorCard error={messagesQuery.error.message} retry={() => messagesQuery.refetch()} />;
  return (
    <section className="rounded-xl border bg-card p-5 shadow-card">
      <h2 className="font-semibold text-brand">Message the administration</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Send a private message and receive replies here. New messages trigger in-app notifications.
      </p>
      {messagesQuery.isLoading ? (
        <Loading />
      ) : (
        <ol className="mt-4 max-h-[28rem] space-y-3 overflow-y-auto rounded-lg bg-muted/40 p-3">
          {messagesQuery.data?.length ? (
            messagesQuery.data.map((message) => (
              <li
                key={message.id}
                className={`max-w-[85%] rounded-lg p-3 text-sm ${message.sender_id === userId ? "ml-auto bg-primary text-primary-foreground" : "bg-background shadow-sm"}`}
              >
                <p className="whitespace-pre-wrap">{message.body}</p>
                <time className="mt-2 block text-[10px] opacity-70">
                  {new Date(message.created_at).toLocaleString("en-KE")}
                </time>
              </li>
            ))
          ) : (
            <li className="py-8 text-center text-sm text-muted-foreground">
              Start a conversation with the administration.
            </li>
          )}
        </ol>
      )}
      <form
        className="mt-4 grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          sendMutation.mutate();
        }}
      >
        <Textarea
          required
          maxLength={5000}
          rows={3}
          placeholder="Write your message"
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
        <Button
          className="justify-self-end"
          disabled={sendMutation.isPending || !body.trim()}
          loading={sendMutation.isPending}
        >
          <Mail className="mr-2 h-4 w-4" />
          {sendMutation.isPending ? "Sending…" : "Send message"}
        </Button>
      </form>
    </section>
  );
}

function FeesSection({
  studentId,
  studentNumber,
  userId,
}: {
  studentId: string;
  studentNumber: string;
  userId: string;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("");
  const [receiptReadyId, setReceiptReadyId] = useState<string | null>(null);
  const receiptReadyTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (receiptReadyTimer.current !== null) window.clearTimeout(receiptReadyTimer.current);
    },
    [],
  );
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!receiptPreviewUrl) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setReceiptPreviewUrl(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      URL.revokeObjectURL(receiptPreviewUrl);
    };
  }, [receiptPreviewUrl]);
  const query = useQuery({
    queryKey: ["student", "fees", studentId],
    queryFn: async () => {
      const [fees, payments, notifications] = await Promise.all([
        supabase
          .from("fees")
          .select("*")
          .eq("student_id", studentId)
          .order("created_at", { ascending: false }),
        supabase
          .from("payments")
          .select("*")
          .eq("student_id", studentId)
          .eq("status", "confirmed")
          .order("paid_at", { ascending: false }),
        supabase
          .from("notifications")
          .select("id,title,body,created_at")
          .eq("user_id", userId)
          .eq("category", "fees")
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      if (fees.error) throw fees.error;
      if (payments.error) throw payments.error;
      if (notifications.error) throw notifications.error;
      return {
        fees: fees.data,
        payments: payments.data,
        notifications: notifications.data,
      };
    },
    refetchOnWindowFocus: "always",
  });
  const paymentMutation = useMutation({
    mutationFn: async () => {
      const parsedAmount = Number(amount);
      if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0)
        throw new Error("Enter a whole-number amount greater than zero.");
      const { data, error } = await supabase.functions.invoke("create-fee-payment", {
        body: { amount: parsedAmount },
      });
      if (error) {
        if ("context" in error && error.context instanceof Response) {
          const response = await error.context
            .clone()
            .json()
            .catch(() => null);
          if (typeof response?.error === "string") throw new Error(response.error);
        }
        throw error;
      }
      if (!data?.success) throw new Error(data?.error ?? "Payment request could not be started.");
      return data;
    },
    onSuccess: async (data) => {
      toast.success("PayHero payment prompt sent", {
        description: `Approve the KES ${formatKES(Number(data.amount))} prompt on your phone. Your account will update after PayHero confirms payment.`,
      });
      setAmount("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["student", "fees", studentId] }),
        queryClient.invalidateQueries({ queryKey: ["student", "fee-total", studentId] }),
        queryClient.invalidateQueries({ queryKey: ["student", "payment-total", studentId] }),
      ]);
    },
    onError: (error) =>
      toast.error("Could not start payment", {
        description: error instanceof Error ? error.message : "Please retry.",
      }),
  });
  const statementMutation = useMutation({
    mutationFn: async (windowRef: Window) => {
      const { data, error } = await supabase.functions.invoke("generate-fee-statement");
      if (error) {
        if ("context" in error && error.context instanceof Response) {
          const response = await error.context
            .clone()
            .json()
            .catch(() => null);
          if (typeof response?.error === "string") throw new Error(response.error);
        }
        throw error;
      }
      if (!data?.success || typeof data.signedUrl !== "string")
        throw new Error(data?.error ?? "Could not prepare your fee statement.");
      return { signedUrl: data.signedUrl, windowRef };
    },
    onSuccess: ({ signedUrl, windowRef }) => {
      windowRef.location.href = signedUrl;
      void queryClient.invalidateQueries({ queryKey: ["student", "fees", studentId] });
    },
    onError: (error, windowRef) => {
      windowRef.close();
      toast.error("Could not download fee statement", {
        description: error instanceof Error ? error.message : "Please retry.",
      });
    },
  });
  const receiptMutation = useMutation({
    mutationFn: async (
      variables:
        | { paymentId: string; mode: "view" }
        | { paymentId: string; mode: "download"; windowRef: Window },
    ) => {
      const { paymentId, mode } = variables;
      const { data, error } = await supabase.functions.invoke("generate-fee-receipt", {
        body: { paymentId, mode },
      });
      if (error) {
        if ("context" in error && error.context instanceof Response) {
          const response = await error.context
            .clone()
            .json()
            .catch(() => null);
          if (typeof response?.error === "string") throw new Error(response.error);
        }
        throw error;
      }
      if (!(data instanceof Blob) || data.type !== "application/pdf")
        throw new Error("The receipt service returned an invalid PDF.");
      return { pdf: data, ...variables };
    },
    onSuccess: (result) => {
      const { pdf, mode, paymentId } = result;
      const objectUrl = URL.createObjectURL(pdf);
      if (mode === "view") {
        setReceiptPreviewUrl(objectUrl);
      } else {
        const { windowRef } = result;
        const download = document.createElement("a");
        download.href = objectUrl;
        download.download = "Profia-fee-receipt.pdf";
        document.body.append(download);
        download.click();
        download.remove();
        showReceiptPopup(windowRef, true);
        setReceiptReadyId(paymentId);
        if (receiptReadyTimer.current !== null) window.clearTimeout(receiptReadyTimer.current);
        receiptReadyTimer.current = window.setTimeout(() => {
          setReceiptReadyId(null);
          receiptReadyTimer.current = null;
          windowRef.close();
        }, 1600);
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
      void queryClient.invalidateQueries({ queryKey: ["student", "fees", studentId] });
    },
    onError: (error, variables) => {
      if (variables.mode === "download") variables.windowRef.close();
      toast.error("Could not download receipt", {
        description: error instanceof Error ? error.message : "Please retry.",
      });
    },
  });
  function openReceipt(paymentId: string, mode: "view" | "download") {
    if (mode === "view") {
      receiptMutation.mutate({ paymentId, mode });
      return;
    }
    const windowRef = window.open("about:blank", "_blank");
    if (!windowRef) {
      toast.error("Allow pop-ups to download your receipt.");
      return;
    }
    showReceiptPopup(windowRef, false);
    receiptMutation.mutate({ paymentId, mode, windowRef });
  }
  function downloadStatement() {
    const windowRef = window.open("about:blank", "_blank");
    if (!windowRef) {
      toast.error("Allow pop-ups to download your fee statement.");
      return;
    }
    statementMutation.mutate(windowRef);
  }
  if (query.isLoading) return <Loading />;
  if (query.error) return <ErrorCard error={query.error.message} retry={() => query.refetch()} />;
  const billed = query.data?.fees.reduce((sum, fee) => sum + Number(fee.amount), 0) ?? 0;
  const paid = query.data?.payments.reduce((sum, payment) => sum + Number(payment.amount), 0) ?? 0;
  const hasCredit = paid > billed;
  const balanceLabel = hasCredit ? "Credit" : "Balance";
  const balanceAmount = Math.abs(billed - paid);
  const outstanding = Math.max(0, billed - paid);
  const ledger = [
    ...(query.data?.fees ?? []).map((fee) => ({
      id: `fee-${fee.id}`,
      date: fee.created_at,
      description: `${fee.description}${fee.due_date ? ` · Due ${fee.due_date}` : ""}`,
      debit: Number(fee.amount),
      credit: 0,
      order: 0,
    })),
    ...(query.data?.payments ?? []).map((payment) => ({
      id: `payment-${payment.id}`,
      date: payment.paid_at,
      description: `${payment.provider === "payhero" ? "M-Pesa" : payment.method}${payment.reference ? ` · ${payment.reference}` : ""}`,
      debit: 0,
      credit: Number(payment.amount),
      order: 1,
    })),
  ]
    .sort((left, right) => {
      const byDate = new Date(left.date).getTime() - new Date(right.date).getTime();
      return byDate || left.order - right.order || left.id.localeCompare(right.id);
    })
    .reduce<
      Array<{
        id: string;
        date: string;
        description: string;
        debit: number;
        credit: number;
        balance: number;
      }>
    >((rows, item) => {
      const previousBalance = rows.at(-1)?.balance ?? 0;
      rows.push({ ...item, balance: previousBalance + item.debit - item.credit });
      return rows;
    }, []);
  return (
    <div className="space-y-4">
      <section className="rounded-xl border bg-card p-4 shadow-card">
        <p className="text-sm text-muted-foreground">
          Current running {balanceLabel.toLowerCase()}
        </p>
        <p className="mt-1 text-2xl font-bold text-brand">{formatKES(balanceAmount)}</p>
      </section>
      <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-brand">Pay fees with PayHero</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Request a secure mobile money prompt for your registered phone. Your student account
              is credited automatically after PayHero confirms the payment.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={query.isFetching || statementMutation.isPending}
            onClick={() => void query.refetch()}
          >
            <RefreshCw /> Refresh balance
          </Button>
        </div>
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            paymentMutation.mutate();
          }}
        >
          <label className="min-w-52 flex-1 space-y-1.5 text-sm font-medium">
            Amount to pay (KES)
            <Input
              type="number"
              min="1"
              max={Math.floor(outstanding)}
              step="1"
              required
              disabled={outstanding < 1 || paymentMutation.isPending}
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder={`Balance: ${formatKES(outstanding)}`}
            />
          </label>
          <Button
            type="submit"
            disabled={outstanding < 1 || paymentMutation.isPending}
            loading={paymentMutation.isPending}
          >
            {paymentMutation.isPending ? "Sending prompt…" : "Send payment prompt"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={statementMutation.isPending}
            loading={statementMutation.isPending}
            onClick={downloadStatement}
          >
            <Download />
            {statementMutation.isPending ? "Preparing…" : "Download fee statement"}
          </Button>
        </form>
        <p className="mt-3 text-xs text-muted-foreground">
          The PayHero channel must be connected to the school’s Equity Bank Paybill. Only approve a
          prompt you requested.
        </p>
      </section>
      <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Fee statement · {studentNumber}</h2>
        {ledger.length ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-muted-foreground">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Description</th>
                  <th className="px-3 py-2 text-right">Fees (KES)</th>
                  <th className="px-3 py-2 text-right">Paid (KES)</th>
                  <th className="px-3 py-2 text-right">Running balance (KES)</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <tr key={entry.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap px-3 py-3">
                      {new Date(entry.date).toLocaleDateString("en-KE")}
                    </td>
                    <td className="px-3 py-3">{entry.description}</td>
                    <td className="px-3 py-3 text-right">
                      {entry.debit ? formatKES(entry.debit) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {entry.credit ? formatKES(entry.credit) : "—"}
                    </td>
                    <td className="px-3 py-3 text-right font-semibold">
                      {formatKES(entry.balance)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            No fee charges or confirmed payments have been recorded.
          </p>
        )}
      </section>
      <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Confirmed payments</h2>
        {query.data?.payments.length ? (
          <div className="mt-3 divide-y">
            {query.data.payments.map((payment) => (
              <div key={payment.id} className="flex justify-between gap-3 py-3 text-sm">
                <span>
                  {payment.provider === "payhero" ? "M-Pesa" : payment.method} ·{" "}
                  {new Date(payment.paid_at).toLocaleDateString("en-KE")}
                  {payment.provider !== "payhero" && payment.reference
                    ? ` · ${payment.reference}`
                    : ""}
                </span>
                <span className="flex flex-wrap items-center gap-1 font-semibold">
                  {formatKES(payment.amount)}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={receiptMutation.isPending}
                    onClick={() => openReceipt(payment.id, "view")}
                  >
                    <Eye />
                    {receiptMutation.isPending &&
                    receiptMutation.variables?.paymentId === payment.id
                      ? "Preparing…"
                      : "View"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={receiptMutation.isPending}
                    data-document-download="false"
                    onClick={() => openReceipt(payment.id, "download")}
                    className={
                      receiptMutation.isPending &&
                      receiptMutation.variables?.paymentId === payment.id
                        ? "receipt-download-active"
                        : undefined
                    }
                  >
                    {receiptMutation.isPending &&
                    receiptMutation.variables?.paymentId === payment.id ? (
                      <Printer className="receipt-printing" />
                    ) : receiptReadyId === payment.id ? (
                      <CheckCircle2 className="receipt-ready text-success" />
                    ) : (
                      <Download />
                    )}
                    {receiptMutation.isPending &&
                    receiptMutation.variables?.paymentId === payment.id
                      ? "Preparing…"
                      : receiptReadyId === payment.id
                        ? "Download started"
                        : "Download"}
                  </Button>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            No confirmed payments have been recorded.
          </p>
        )}
      </section>
      {receiptPreviewUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setReceiptPreviewUrl(null);
          }}
        >
          <section
            aria-labelledby="fee-receipt-title"
            aria-modal="true"
            className="flex h-[90vh] w-full max-w-5xl flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg"
            role="dialog"
          >
            <header className="flex items-center justify-between">
              <h2 className="text-lg font-semibold leading-none" id="fee-receipt-title">
                Fee receipt
              </h2>
              <Button
                aria-label="Close receipt preview"
                onClick={() => setReceiptPreviewUrl(null)}
                size="icon"
                type="button"
                variant="ghost"
              >
                <X />
              </Button>
            </header>
            <iframe
              className="min-h-0 w-full flex-1 rounded-md border"
              src={receiptPreviewUrl}
              title="Fee receipt PDF preview"
              referrerPolicy="no-referrer"
            />
          </section>
        </div>
      )}
      {query.data?.notifications.length ? (
        <section data-scroll-reveal className="rounded-xl border bg-card p-5 shadow-card">
          <h2 className="font-semibold text-brand">Payment notifications</h2>
          <ul className="mt-3 divide-y">
            {query.data.notifications.map((notification) => (
              <li key={notification.id} className="py-3">
                <p className="text-sm font-medium">{notification.title}</p>
                <p className="mt-1 text-sm text-muted-foreground">{notification.body}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {new Date(notification.created_at).toLocaleString("en-KE")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function StudentSemesterRegistration({ student }: { student: Student }) {
  const queryClient = useQueryClient();
  const calendarQuery = useQuery({
    queryKey: ["student", "current-academic-term"],
    queryFn: async () => {
      const { data: term, error: termError } = await supabase
        .from("academic_terms")
        .select("id,academic_year_id,name,semester_number,starts_on,ends_on,is_current")
        .eq("is_current", true)
        .maybeSingle();
      if (termError) throw termError;
      if (!term) return null;
      const { data: year, error: yearError } = await supabase
        .from("academic_years")
        .select("name")
        .eq("id", term.academic_year_id)
        .maybeSingle();
      if (yearError) throw yearError;
      return { ...term, academic_year_name: year?.name ?? "Academic year" };
    },
  });
  const registrationsQuery = useQuery({
    queryKey: ["student", "semester-registrations", student.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("student_semester_registrations")
        .select("*")
        .eq("student_id", student.id)
        .order("registered_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  const registerMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("register_for_current_semester");
      if (error) throw error;
      if (!data) throw new Error("The registration did not return a confirmation.");
      return data;
    },
    onSuccess: async () => {
      toast.success("Semester registration confirmed");
      await queryClient.invalidateQueries({
        queryKey: ["student", "semester-registrations", student.id],
      });
    },
    onError: (error: Error) =>
      toast.error("Could not register for the semester", { description: error.message }),
  });

  if (calendarQuery.isLoading || registrationsQuery.isLoading)
    return <p className="text-sm text-muted-foreground">Loading semester registration…</p>;
  if (calendarQuery.error || registrationsQuery.error) {
    const error = calendarQuery.error ?? registrationsQuery.error;
    return (
      <p
        role="alert"
        className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
      >
        Could not load semester registration: {error?.message}
      </p>
    );
  }

  const term = calendarQuery.data ?? null;
  const withinDates = isCurrentSemesterRegistrationOpen(term);
  const existingRegistration = term
    ? registrationsQuery.data?.find((registration) => registration.academic_term_id === term.id)
    : undefined;

  return (
    <section className="space-y-5 rounded-xl border bg-card p-5 shadow-card">
      <div>
        <h2 className="font-semibold text-brand">Semester registration</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Register for the current semester configured by the Institute. Registration is available
          only during its published dates.
        </p>
      </div>
      {term ? (
        <div className="rounded-lg border bg-cream p-4">
          <p className="font-semibold text-brand">
            {term.name} · {term.academic_year_name}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Semester {term.semester_number ?? "not configured"} · {term.starts_on} – {term.ends_on}
          </p>
          {existingRegistration ? (
            <p className="mt-3 text-sm font-medium text-success">
              You are registered. Confirmation:{" "}
              {new Date(existingRegistration.registered_at).toLocaleDateString()}
            </p>
          ) : student.status !== "active" ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Only active student records can register for a semester.
            </p>
          ) : withinDates ? (
            <Button
              className="mt-3"
              disabled={registerMutation.isPending}
              onClick={() => registerMutation.mutate()}
            >
              {registerMutation.isPending ? "Registering…" : "Register for this semester"}
            </Button>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              Registration is closed. Check back during the current semester dates.
            </p>
          )}
        </div>
      ) : (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          No current semester has been configured by the academic office.
        </p>
      )}
      {registrationsQuery.data && registrationsQuery.data.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">Your registration history</h3>
          <ul className="mt-2 divide-y">
            {registrationsQuery.data.map((registration) => (
              <li
                key={registration.id}
                className="flex flex-wrap justify-between gap-2 py-2 text-sm"
              >
                <span>
                  Semester {registration.semester_number} · {registration.term_name} ·{" "}
                  {registration.academic_year_name}
                </span>
                <span className="text-muted-foreground">
                  {new Date(registration.registered_at).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ProfileSection({
  student,
  userId,
  photo,
  photoError,
  refresh,
}: {
  student: Student;
  userId: string;
  photo: ProfilePhoto | null;
  photoError: Error | null;
  refresh: () => void;
}) {
  const [phone, setPhone] = useState(student.phone ?? "");
  const [altPhone, setAltPhone] = useState(student.alt_phone ?? "");
  const [town, setTown] = useState(student.town ?? "");
  const [address, setAddress] = useState(student.address ?? "");
  const [busy, setBusy] = useState(false);
  const [whatsappConsentBusy, setWhatsappConsentBusy] = useState(false);
  const [smsConsentBusy, setSmsConsentBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  async function uploadPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!(PROFILE_PHOTO_TYPES as readonly string[]).includes(file.type)) {
      toast.error("Choose a JPG, PNG or WebP image.");
      return;
    }
    if (file.size > PROFILE_PHOTO_MAX_BYTES) {
      toast.error("Profile photos must be 5 MB or smaller.");
      return;
    }

    const extension =
      file.type === "image/jpeg" ? "jpg" : file.type === "image/png" ? "png" : "webp";
    const path = `${userId}/profile.${extension}`;
    setPhotoBusy(true);
    const { error: uploadError } = await supabase.storage
      .from("profile-photos")
      .upload(path, file, { upsert: true, contentType: file.type, cacheControl: "3600" });
    if (uploadError) {
      setPhotoBusy(false);
      toast.error("Could not upload profile photo", { description: uploadError.message });
      return;
    }

    const { data, error: profileError } = await supabase
      .from("profiles")
      .update({ avatar_url: path })
      .eq("id", userId)
      .select("id")
      .maybeSingle();
    if (profileError || !data) {
      if (photo?.path !== path) {
        const { error: cleanupError } = await supabase.storage
          .from("profile-photos")
          .remove([path]);
        if (cleanupError)
          console.error("Could not clean up an unlinked profile photo:", cleanupError.message);
      }
      setPhotoBusy(false);
      toast.error("Could not save profile photo", {
        description: profileError?.message ?? "Your profile could not be updated.",
      });
      return;
    }

    if (photo?.path && photo.path !== path) {
      const { error: removeError } = await supabase.storage
        .from("profile-photos")
        .remove([photo.path]);
      if (removeError)
        toast.error("Photo updated, but the previous photo could not be removed", {
          description: removeError.message,
        });
    }

    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["profile-photo", userId] }),
      queryClient.invalidateQueries({ queryKey: ["admin", "student-profile-photos"] }),
    ]);
    setPhotoBusy(false);
    toast.success("Profile photo updated");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const { error } = await supabase.rpc("update_my_contact", {
      _phone: phone,
      _alt_phone: altPhone,
      _town: town,
      _address: address,
    });
    setBusy(false);
    if (error) toast.error("Could not save contact details", { description: error.message });
    else {
      toast.success("Contact details saved");
      refresh();
    }
  }
  async function updateLearningWhatsappConsent(enabled: boolean) {
    setWhatsappConsentBusy(true);
    const { error } = await supabase.rpc("update_my_learning_whatsapp_consent", {
      _enabled: enabled,
    });
    setWhatsappConsentBusy(false);
    if (error) {
      toast.error("Could not update WhatsApp preferences", { description: error.message });
      return;
    }
    toast.success(
      enabled ? "WhatsApp learning updates enabled" : "WhatsApp learning updates stopped",
    );
    refresh();
  }
  async function updateWhatsappNotificationsConsent(enabled: boolean) {
    setWhatsappConsentBusy(true);
    const { error } = await supabase.rpc("update_my_whatsapp_notifications_consent", {
      _enabled: enabled,
      _phone: student.phone ?? "",
    });
    setWhatsappConsentBusy(false);
    if (error) {
      toast.error("Could not update WhatsApp preferences", { description: error.message });
      return;
    }
    toast.success(
      enabled ? "WhatsApp system notifications enabled" : "WhatsApp system notifications stopped",
    );
    refresh();
  }
  async function updateSmsNotificationsConsent(category: "system" | "learning", enabled: boolean) {
    setSmsConsentBusy(true);
    const { error } = await supabase.rpc("update_my_sms_notifications_consent", {
      _category: category,
      _enabled: enabled,
    });
    setSmsConsentBusy(false);
    if (error) {
      toast.error("Could not update SMS preferences", { description: error.message });
      return;
    }
    toast.success(
      enabled ? `SMS ${category} notifications enabled` : `SMS ${category} notifications stopped`,
    );
    refresh();
  }
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.8fr)]">
      <form onSubmit={save} className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
        <div className="flex items-center gap-4 border-b pb-4">
          <ProfilePhotoAvatar
            src={photo?.url}
            name={`${student.first_name} ${student.last_name}`}
            className="h-16 w-16 text-lg"
          />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-brand">Profile photo</h2>
            <p className="mt-1 text-xs text-muted-foreground">JPG, PNG or WebP · up to 5 MB</p>
            {photoError && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                Could not load profile photo: {photoError.message}
              </p>
            )}
          </div>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Choose profile photo"
            onChange={(event) => void uploadPhoto(event)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={photoBusy}
            onClick={() => photoInputRef.current?.click()}
          >
            <Camera />
            {photoBusy ? "Uploading…" : "Upload"}
          </Button>
        </div>
        <h2 className="font-semibold text-brand">Update contact details</h2>
        <label className="block space-y-1.5 text-sm font-medium">
          Phone
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          Alternative phone
          <Input value={altPhone} onChange={(e) => setAltPhone(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          Town
          <Input value={town} onChange={(e) => setTown(e.target.value)} />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          Address
          <Textarea rows={3} value={address} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <Button disabled={busy} loading={busy}>
          {busy ? "Saving…" : "Save contact details"}
        </Button>
      </form>
      <section className="h-fit rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">WhatsApp learning updates</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose whether to receive WhatsApp notifications about new assignments and CATs. Email
          notifications are not affected.
        </p>
        <label className="mt-4 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={student.whatsapp_learning_opt_in}
            disabled={whatsappConsentBusy || (!student.phone && !student.whatsapp_learning_opt_in)}
            onChange={(event) => void updateLearningWhatsappConsent(event.target.checked)}
          />
          <span>
            I agree to receive WhatsApp notifications about new learning materials, assignments, and
            CATs at {student.phone || "the phone number in my profile"}.
          </span>
        </label>
        {!student.phone && (
          <p className="mt-3 text-xs text-muted-foreground">
            Add a mobile number in your contact details before enabling WhatsApp updates.
          </p>
        )}
      </section>
      <section className="h-fit rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">WhatsApp system notifications</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Optionally receive transactional reminders such as fee balance and course progression
          notices by WhatsApp. Email notifications are unchanged; learning updates use the separate
          preference above.
        </p>
        <label className="mt-4 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={student.whatsapp_notifications_opt_in}
            disabled={
              whatsappConsentBusy || (!student.phone && !student.whatsapp_notifications_opt_in)
            }
            onChange={(event) => void updateWhatsappNotificationsConsent(event.target.checked)}
          />
          <span>
            I agree to receive optional WhatsApp system notifications at{" "}
            {student.phone || "the phone number in my profile"}.
          </span>
        </label>
      </section>
      <section className="h-fit rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">SMS learning updates</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Optionally receive SMS notifications about new learning materials, assignments, and CATs.
          Email and WhatsApp preferences are not affected.
        </p>
        <label className="mt-4 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={student.sms_learning_opt_in}
            disabled={smsConsentBusy || (!student.phone && !student.sms_learning_opt_in)}
            onChange={(event) =>
              void updateSmsNotificationsConsent("learning", event.target.checked)
            }
          />
          <span>
            I agree to receive optional SMS learning updates at{" "}
            {student.phone || "the phone number in my profile"}.
          </span>
        </label>
      </section>
      <section className="h-fit rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">SMS system notifications</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Optionally receive SMS reminders about fees, course progression, and other student account
          updates. Email notifications remain unchanged.
        </p>
        <label className="mt-4 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={student.sms_notifications_opt_in}
            disabled={smsConsentBusy || (!student.phone && !student.sms_notifications_opt_in)}
            onChange={(event) => void updateSmsNotificationsConsent("system", event.target.checked)}
          />
          <span>
            I agree to receive optional SMS system notifications at{" "}
            {student.phone || "the phone number in my profile"}.
          </span>
        </label>
      </section>
      <section className="h-fit rounded-xl border bg-card p-5 shadow-card">
        <h2 className="font-semibold text-brand">Student record</h2>
        <dl className="mt-4 space-y-3 text-sm">
          {[
            ["Student number", student.student_number],
            ["Name", `${student.first_name} ${student.middle_name ?? ""} ${student.last_name}`],
            ["Email", student.email],
            ["National ID", student.national_id ?? "Not provided"],
            ["Status", student.status],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">
          For corrections to your name, email or national ID, contact the registrar.
        </p>
      </section>
      {student.identity_card_published ? (
        <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card lg:col-span-2">
          <div>
            <h2 className="font-semibold text-brand">My student identity card</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              View both sides of your school ID. Download the front and back as separate PNG images
              or a two-page, print-ready PDF.
            </p>
          </div>
          <IdentityCard
            identityType="student"
            name={[student.first_name, student.middle_name, student.last_name]
              .filter(Boolean)
              .join(" ")}
            identityNumber={student.student_number}
            role="Student"
            photoUrl={photo?.url}
          />
        </section>
      ) : (
        <section
          className="rounded-xl border bg-card p-5 shadow-card lg:col-span-2"
          aria-label="Student identity card"
        >
          <h2 className="font-semibold text-brand">Student identity card</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your identity card will appear here after the registrar publishes it.
          </p>
        </section>
      )}
    </div>
  );
}

function PrivateStorageMedia({
  path,
  label,
  contentType,
}: {
  path: string;
  label: string;
  contentType?: string;
}) {
  const fileQuery = useQuery({
    queryKey: ["student", "learning-file-url", path],
    queryFn: async () => {
      const { data, error } = await supabase.storage.from("learning").createSignedUrl(path, 300);
      if (error) throw error;
      return data.signedUrl;
    },
    staleTime: 4 * 60_000,
  });
  const extension = path.split(".").pop()?.toLowerCase();
  const isVideo = contentType
    ? contentType === "video"
    : ["mp4", "m4v", "webm", "mov", "ogg"].includes(extension ?? "");
  const isAudio = contentType
    ? contentType === "audio"
    : ["mp3", "wav", "m4a", "oga"].includes(extension ?? "");
  const isImage = contentType
    ? contentType === "image"
    : ["jpg", "jpeg", "png", "gif", "webp"].includes(extension ?? "");

  if (fileQuery.isLoading)
    return <p className="mt-3 text-sm text-muted-foreground">Preparing {label.toLowerCase()}…</p>;
  if (fileQuery.error)
    return <ErrorCard error={fileQuery.error.message} retry={() => void fileQuery.refetch()} />;
  if (isVideo)
    return (
      <video
        className="mt-4 max-h-[32rem] w-full rounded-lg bg-black"
        src={fileQuery.data}
        controls
        playsInline
        preload="metadata"
      >
        Your browser does not support video playback.
      </video>
    );
  if (isAudio)
    return (
      <audio className="mt-4 w-full" src={fileQuery.data} controls preload="metadata">
        Your browser does not support audio playback.
      </audio>
    );
  if (isImage)
    return (
      <a href={fileQuery.data} target="_blank" rel="noreferrer">
        <img
          className="mt-4 max-h-[32rem] max-w-full rounded-lg object-contain"
          src={fileQuery.data}
          alt={label}
          loading="lazy"
        />
      </a>
    );
  return (
    <a
      className="mt-3 inline-flex text-sm font-medium text-primary hover:underline"
      href={fileQuery.data}
      target="_blank"
      rel="noreferrer"
      download
    >
      {label} ↗
    </a>
  );
}

function PortalMessage({
  title,
  detail,
  retry,
  action,
}: {
  title: string;
  detail?: string;
  retry?: () => void;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <section className="w-full max-w-xl rounded-xl border bg-card p-6 shadow-card">
        <h1 className="text-xl font-bold text-brand">{title}</h1>
        {detail && (
          <p role="alert" className="mt-3 text-sm text-muted-foreground">
            {detail}
          </p>
        )}
        {retry && (
          <Button variant="outline" className="mt-4" onClick={retry}>
            Retry
          </Button>
        )}
        {action && <div className="mt-4">{action}</div>}
      </section>
    </div>
  );
}
function Loading() {
  return (
    <div role="status" aria-label="Loading student information" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="loading-shimmer h-24 rounded-xl" />
        <div className="loading-shimmer h-24 rounded-xl" />
        <div className="loading-shimmer h-24 rounded-xl" />
      </div>
      <div className="loading-shimmer h-40 rounded-xl" />
    </div>
  );
}
function ErrorCard({ error, retry }: { error: string; retry: () => void }) {
  return (
    <section className="rounded-xl border border-destructive/30 bg-card p-5">
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
      <Button variant="outline" className="mt-3" onClick={retry}>
        Retry
      </Button>
    </section>
  );
}
function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <section className="rounded-xl border border-dashed bg-card p-8 text-center">
      <h2 className="font-semibold text-brand">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
    </section>
  );
}
