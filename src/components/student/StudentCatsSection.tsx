import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CatDownloadButton } from "@/components/academics/CatDownloadButton";
import { supabase } from "@/integrations/supabase/client";
import {
  buildAnswerSheetQuestionList,
  downloadMarkedAnswerSheet,
  fetchAnswerSheetUnit,
} from "@/lib/answer-sheet";
import {
  catDateTimeLabel,
  parseCatSubmission,
  parseStudentCatAttempt,
  parseStudentCats,
  type CatOptionKey,
  type StudentCat,
  type StudentCatAttempt,
} from "@/lib/cats";

export function StudentCatsSection({
  courseId,
  kasnebNumber,
}: {
  courseId: string | null;
  kasnebNumber: string | null;
}) {
  const queryClient = useQueryClient();
  const [activeAttempt, setActiveAttempt] = useState<StudentCatAttempt | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [kasnebDraft, setKasnebDraft] = useState(kasnebNumber ?? "");
  const [savedKasnebNumber, setSavedKasnebNumber] = useState(kasnebNumber);
  const [savingQuestionId, setSavingQuestionId] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [studentName, setStudentName] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const submittingAttemptId = useRef<string | null>(null);
  const catsQuery = useQuery({
    queryKey: ["student", "cats", courseId],
    enabled: Boolean(courseId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_my_cats", { _course_id: courseId });
      if (error) throw error;
      return parseStudentCats(data);
    },
  });
  const activeAttemptId = activeAttempt?.id;
  const deadlineQuery = useQuery({
    queryKey: ["student", "cat-deadline", activeAttemptId],
    enabled: Boolean(activeAttemptId && !activeAttempt?.submittedAt),
    queryFn: async () => {
      if (!activeAttemptId) throw new Error("An active CAT attempt is required.");
      const { data, error } = await supabase.rpc("get_cat_attempt_deadline", {
        _attempt_id: activeAttemptId,
      });
      if (error) throw error;
      return data;
    },
    refetchInterval: 5_000,
  });
  const refetchDeadline = deadlineQuery.refetch;
  const saveKasnebNumber = useMutation({
    mutationFn: async () => {
      const value = kasnebDraft.trim().toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9 /.-]{1,39}$/.test(value)) {
        throw new Error(
          "Enter a valid KASNEB registration number using 2 to 40 letters, numbers, spaces, dots, slashes, or hyphens.",
        );
      }
      const { data, error } = await supabase.rpc("save_my_kasneb_number", {
        _kasneb_number: value,
      });
      if (error) throw error;
      return data;
    },
    onSuccess: async (value) => {
      setSavedKasnebNumber(value);
      setKasnebDraft(value);
      toast.success("KASNEB number saved to your student record");
      await queryClient.invalidateQueries({ queryKey: ["student", "record"] });
    },
    onError: (error) =>
      toast.error("Could not save your KASNEB number", { description: error.message }),
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!activeAttemptId || !deadlineQuery.data) return;
    setActiveAttempt((current) =>
      current?.id === activeAttemptId && current.deadline !== deadlineQuery.data
        ? { ...current, deadline: deadlineQuery.data }
        : current,
    );
  }, [activeAttemptId, deadlineQuery.data]);
  useEffect(() => {
    if (kasnebNumber) {
      setSavedKasnebNumber(kasnebNumber);
      setKasnebDraft(kasnebNumber);
    }
  }, [kasnebNumber]);

  useEffect(() => {
    const attemptId = activeAttempt?.id;
    if (!attemptId || activeAttempt?.submittedAt) return;

    let lastReportedAt = 0;
    let disposed = false;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      const occurredAt = Date.now();
      if (occurredAt - lastReportedAt < 10_000) return;
      lastReportedAt = occurredAt;

      void (async () => {
        try {
          const { error } = await supabase.rpc("record_cat_visibility_loss", {
            _attempt_id: attemptId,
          });
          if (error && !disposed) {
            console.error("Could not record CAT visibility event:", error);
            toast.error("CAT tab visibility could not be recorded", {
              description: error.message,
            });
          }
        } catch (error: unknown) {
          if (disposed) return;
          console.error("Could not record CAT visibility event:", error);
          toast.error("CAT tab visibility could not be recorded", {
            description: error instanceof Error ? error.message : "The monitoring request failed.",
          });
        }
      })();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeAttempt?.id, activeAttempt?.submittedAt]);

  useEffect(() => {
    if (!courseId) return;
    void (async () => {
      try {
        const [studentResult, courseResult] = await Promise.all([
          supabase.auth.getUser(),
          supabase.from("courses").select("title").eq("id", courseId).maybeSingle(),
        ]);
        if (studentResult.error) throw studentResult.error;
        const userId = studentResult.data.user?.id;
        if (!userId) return;
        const { data: profileData, error: profileError } = await supabase
          .from("students")
          .select("first_name,last_name")
          .eq("user_id", userId)
          .maybeSingle();
        if (profileError) throw profileError;
        const resolvedName = [profileData?.first_name, profileData?.last_name]
          .filter(Boolean)
          .join(" ");
        setStudentName(resolvedName);
        if (courseResult.error) throw courseResult.error;
        setCourseTitle(courseResult.data?.title ?? "");
      } catch {
        setStudentName("");
        setCourseTitle("");
      }
    })();
  }, [courseId]);

  const downloadGeneratedAnswerSheet = useCallback(
    async (attempt: StudentCatAttempt) => {
      if (!courseId || !courseTitle || !studentName) {
        toast.error("This CAT answer sheet is not ready yet. Please refresh and try again.");
        return;
      }

      try {
        const unit = await fetchAnswerSheetUnit(attempt.assessmentId);

        await downloadMarkedAnswerSheet(
          {
            courseName: courseTitle,
            unitName: unit.name,
            unitCode: unit.code,
            examName: attempt.title,
            studentName,
            kasnebNumber: savedKasnebNumber || kasnebDraft || "Not provided",
            questions: buildAnswerSheetQuestionList(
              attempt.questions.map((question) => ({
                id: question.id,
                selectedOption: question.selectedOption,
                correctOption: null,
                points: question.points,
              })),
            ),
          },
          `${studentName.replace(/\s+/g, "-")}-${attempt.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}-answer-sheet.docx`,
        );
      } catch (error) {
        toast.error("Could not generate the CAT answer sheet", {
          description:
            error instanceof Error ? error.message : "The unit details could not be loaded.",
        });
      }
    },
    [courseId, courseTitle, kasnebDraft, savedKasnebNumber, studentName],
  );

  const submitAttempt = useCallback(
    async (attemptId: string, automatic = false) => {
      if (submittingAttemptId.current === attemptId) return;
      submittingAttemptId.current = attemptId;
      setSubmitting(true);
      setSubmitError("");
      let result: ReturnType<typeof parseCatSubmission>;
      try {
        const { data, error } = await supabase.rpc("submit_cat_attempt", {
          _attempt_id: attemptId,
          _automatic: automatic,
        });
        if (error) throw error;
        result = parseCatSubmission(data);
      } catch (error) {
        submittingAttemptId.current = null;
        setSubmitting(false);
        const message =
          error instanceof Error
            ? error.message
            : error &&
                typeof error === "object" &&
                "message" in error &&
                typeof error.message === "string"
              ? error.message
              : "An unexpected error occurred.";
        if (automatic && message.includes("CAT time has not expired")) {
          const refreshedDeadline = await refetchDeadline();
          if (refreshedDeadline.data && Date.parse(refreshedDeadline.data) > Date.now()) {
            setSubmitError("");
            return;
          }
        }
        setSubmitError(message);
        toast.error("Could not submit CAT", { description: message });
        return;
      }
      setActiveAttempt((current) =>
        current?.id === attemptId
          ? {
              ...current,
              submittedAt: result.submittedAt,
              score: result.score,
              maxScore: result.maxScore,
              questions: [],
            }
          : current,
      );
      setSubmitting(false);
      setSubmitError("");
      if (result && activeAttempt && activeAttempt.id === attemptId) {
        downloadGeneratedAnswerSheet(activeAttempt);
      }
      toast.success(automatic ? "CAT time expired. Your answers were submitted." : "CAT submitted");
      void queryClient.invalidateQueries({ queryKey: ["student", "cats", courseId] });
    },
    [activeAttempt, courseId, downloadGeneratedAnswerSheet, queryClient, refetchDeadline],
  );

  useEffect(() => {
    if (!activeAttempt || activeAttempt.submittedAt || submitting || submitError) return;
    if (deadlineQuery.data && Date.parse(deadlineQuery.data) <= now) {
      void submitAttempt(activeAttempt.id, true);
    }
  }, [activeAttempt, deadlineQuery.data, now, submitError, submitAttempt, submitting]);

  async function startAttempt(cat: StudentCat) {
    if (!savedKasnebNumber) {
      toast.error("Enter your KASNEB number before starting a CAT.");
      return;
    }
    setStartingId(cat.id);
    try {
      const { data, error } = await supabase.rpc("start_cat_attempt_with_order", {
        _assessment_id: cat.id,
      });
      if (error) throw error;
      const attempt = parseStudentCatAttempt(data);
      setActiveAttempt(attempt);
      setCurrentQuestionIndex(0);
      setSubmitError("");
      submittingAttemptId.current = attempt.submittedAt ? attempt.id : null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      toast.error("Could not open CAT", {
        description: message,
      });
      void catsQuery.refetch();
    } finally {
      setStartingId(null);
    }
  }

  async function saveAnswer(questionId: string, selectedOption: CatOptionKey) {
    if (!activeAttempt || savingQuestionId) return;
    setSavingQuestionId(questionId);
    try {
      const { error } = await supabase.rpc("save_cat_answer", {
        _attempt_id: activeAttempt.id,
        _question_id: questionId,
        _selected_option: selectedOption,
      });
      if (error) throw error;
      setActiveAttempt((current) =>
        current?.id === activeAttempt.id
          ? {
              ...current,
              questions: current.questions.map((question) =>
                question.id === questionId ? { ...question, selectedOption } : question,
              ),
            }
          : current,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "An unexpected error occurred.";
      toast.error("Could not save answer", { description: message });
    } finally {
      setSavingQuestionId(null);
    }
  }

  if (!courseId) {
    return (
      <EmptyCats
        title="No course assigned"
        detail="Your course must be assigned before course CATs can appear."
      />
    );
  }
  if (catsQuery.isLoading) {
    return (
      <p className="rounded-lg border bg-card p-5 text-sm text-muted-foreground">Loading CATs…</p>
    );
  }
  if (catsQuery.error) {
    return (
      <div
        role="alert"
        className="rounded-lg border border-destructive/40 bg-card p-5 text-sm text-destructive"
      >
        Could not load CATs: {catsQuery.error.message}
        <Button
          className="ml-3"
          size="sm"
          variant="outline"
          onClick={() => void catsQuery.refetch()}
        >
          Retry
        </Button>
      </div>
    );
  }

  if (!savedKasnebNumber) {
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          saveKasnebNumber.mutate();
        }}
        className="max-w-2xl space-y-4 rounded-xl border bg-card p-5 shadow-card"
      >
        <div>
          <h2 className="font-semibold text-brand">Set up your KASNEB CAT details</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Enter your KASNEB registration number once before your first CAT. It will be saved to
            your student record and reused for future CAT results.
          </p>
        </div>
        <label className="grid gap-1.5 text-sm font-medium">
          KASNEB registration number
          <Input
            required
            minLength={2}
            maxLength={40}
            autoComplete="off"
            value={kasnebDraft}
            onChange={(event) => setKasnebDraft(event.target.value)}
            placeholder="Enter your KASNEB number"
          />
        </label>
        {saveKasnebNumber.error && (
          <p role="alert" className="text-sm text-destructive">
            {saveKasnebNumber.error.message}
          </p>
        )}
        <Button
          type="submit"
          disabled={saveKasnebNumber.isPending}
          loading={saveKasnebNumber.isPending}
        >
          {saveKasnebNumber.isPending ? "Saving…" : "Save and continue"}
        </Button>
      </form>
    );
  }

  if (activeAttempt) {
    const secondsRemaining = Math.max(
      0,
      Math.ceil((Date.parse(deadlineQuery.data ?? activeAttempt.deadline) - now) / 1000),
    );
    if (activeAttempt.submittedAt) {
      return (
        <section className="space-y-4 rounded-xl border bg-card p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-3">
                <img
                  src="/favicon.png"
                  alt="Profia Institute"
                  className="h-10 w-10 shrink-0 object-contain"
                />
                <h2 className="font-semibold text-brand">{activeAttempt.title}</h2>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">CAT submitted</p>
            </div>
            <Badge>Result</Badge>
          </div>
          <p className="rounded-lg bg-accent p-4 text-lg font-semibold">
            Your mark: {activeAttempt.score} / {activeAttempt.maxScore}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              onClick={() => downloadGeneratedAnswerSheet(activeAttempt)}
              disabled={!courseTitle || !studentName}
            >
              Download answer sheet
            </Button>
            <Button variant="outline" onClick={() => setActiveAttempt(null)}>
              Back to CATs
            </Button>
          </div>
        </section>
      );
    }
    return (
      <section className="space-y-5 rounded-xl border bg-card p-5 shadow-card">
        {deadlineQuery.error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
            <p role="alert" className="text-destructive">
              Could not check your latest CAT deadline: {deadlineQuery.error.message}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2"
              onClick={() => void deadlineQuery.refetch()}
            >
              Retry deadline check
            </Button>
          </div>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-3">
              <img
                src="/favicon.png"
                alt="Profia Institute"
                className="h-10 w-10 shrink-0 object-contain"
              />
              <h2 className="font-semibold text-brand">{activeAttempt.title}</h2>
            </div>
            {activeAttempt.instructions && (
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">
                {activeAttempt.instructions}
              </p>
            )}
          </div>
          <Badge variant={secondsRemaining > 0 ? "default" : "destructive"} className="gap-1">
            <Clock3 className="h-3.5 w-3.5" /> {formatCountdown(secondsRemaining)}
          </Badge>
        </div>
        <p className="text-xs text-muted-foreground">
          Your answers are saved as you choose them. You can submit only once; leaving this page
          does not stop the timer.
        </p>
        <p className="rounded-md border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
          Hiding this CAT page or switching tabs is recorded for staff review. These events can have
          legitimate causes and do not automatically affect your mark.
        </p>
        {(() => {
          const question = activeAttempt.questions[currentQuestionIndex];
          if (!question) return null;
          return (
            <div className="space-y-4 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Question {currentQuestionIndex + 1} of {activeAttempt.questions.length}
                </h3>
                <span className="text-sm text-muted-foreground">{question.points} marks</span>
              </div>
              {question.sharedPrompt && (
                <aside className="space-y-2 rounded-md bg-muted/50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand">
                    {question.sharedGroup}
                    {question.groupPosition ? ` · Step ${question.groupPosition}` : ""}
                  </p>
                  <p className="whitespace-pre-wrap text-sm">{question.sharedPrompt}</p>
                </aside>
              )}
              <p className="whitespace-pre-wrap font-medium">{question.prompt}</p>
              <div className="space-y-2">
                {question.options.map((option) => (
                  <label
                    key={option.key}
                    className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm hover:bg-muted/40"
                  >
                    <input
                      type="radio"
                      name={`question-${question.id}`}
                      value={option.key}
                      checked={question.selectedOption === option.key}
                      disabled={submitting || secondsRemaining <= 0 || Boolean(savingQuestionId)}
                      onChange={() => void saveAnswer(question.id, option.key)}
                      className="mt-0.5 accent-primary"
                    />
                    <span>
                      <strong>{option.key}.</strong> {option.text}
                    </span>
                  </label>
                ))}
              </div>
              {savingQuestionId === question.id && (
                <p role="status" className="text-xs text-muted-foreground">
                  Saving answer…
                </p>
              )}
            </div>
          );
        })()}
        {submitError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 p-3 text-sm text-destructive"
          >
            Submission failed: {submitError}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-t pt-4">
          <Button
            type="button"
            variant="outline"
            disabled={currentQuestionIndex === 0 || submitting || Boolean(savingQuestionId)}
            onClick={() => setCurrentQuestionIndex((index) => Math.max(0, index - 1))}
          >
            Previous question
          </Button>
          {currentQuestionIndex < activeAttempt.questions.length - 1 ? (
            <Button
              type="button"
              disabled={
                submitting ||
                Boolean(savingQuestionId) ||
                !activeAttempt.questions[currentQuestionIndex]?.selectedOption
              }
              onClick={() =>
                setCurrentQuestionIndex((index) =>
                  Math.min(activeAttempt.questions.length - 1, index + 1),
                )
              }
            >
              Next question
            </Button>
          ) : (
            <Button
              type="button"
              disabled={
                submitting ||
                Boolean(savingQuestionId) ||
                !activeAttempt.questions[currentQuestionIndex]?.selectedOption
              }
              onClick={() => void submitAttempt(activeAttempt.id)}
            >
              {submitting ? "Submitting…" : "Submit CAT"}
            </Button>
          )}
          {submitError && (
            <Button
              variant="outline"
              disabled={submitting || Boolean(savingQuestionId)}
              onClick={() => void submitAttempt(activeAttempt.id, secondsRemaining <= 0)}
            >
              Retry submission
            </Button>
          )}
        </div>
      </section>
    );
  }

  return catsQuery.data?.length ? (
    <div className="space-y-3">
      {catsQuery.data.map((cat) => (
        <CatStudentCard
          key={cat.id}
          cat={cat}
          busy={startingId === cat.id}
          onStart={() => void startAttempt(cat)}
        />
      ))}
    </div>
  ) : (
    <EmptyCats
      title="No CATs yet"
      detail="CATs published for your course level will appear here."
    />
  );
}

function CatStudentCard({
  cat,
  busy,
  onStart,
}: {
  cat: StudentCat;
  busy: boolean;
  onStart: () => void;
}) {
  const now = Date.now();
  const submitted = Boolean(cat.submittedAt);
  const isOpen = now >= Date.parse(cat.opensAt) && now < Date.parse(cat.closesAt);
  const badge = submitted
    ? "Submitted"
    : cat.inProgress
      ? "In progress"
      : isOpen
        ? "Open"
        : now < Date.parse(cat.opensAt)
          ? "Upcoming"
          : "Closed";

  return (
    <article className="rounded-xl border bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-brand">{cat.title}</h2>
          <p className="mt-1 text-sm font-medium">CAT download name: {cat.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {cat.durationMinutes} minute time limit · Opens {catDateTimeLabel(cat.opensAt)} · Closes{" "}
            {catDateTimeLabel(cat.closesAt)}
          </p>
        </div>
        <Badge variant={submitted ? "default" : isOpen || cat.inProgress ? "secondary" : "outline"}>
          {badge}
        </Badge>
      </div>
      {cat.instructions && (
        <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{cat.instructions}</p>
      )}
      {cat.downloadFilePath && cat.downloadFileName && (
        <div className="mt-4">
          <CatDownloadButton
            path={cat.downloadFilePath}
            filename={cat.downloadFileName}
            name={cat.name}
          />
        </div>
      )}
      {submitted ? (
        <p className="mt-4 rounded-lg bg-accent p-3 text-sm font-semibold">
          Your mark: {cat.score} / {cat.maxScore}
        </p>
      ) : cat.inProgress ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Attempt started {cat.startedAt ? catDateTimeLabel(cat.startedAt) : ""}. Resume to continue
          before its timer expires.
        </p>
      ) : !isOpen ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {now < Date.parse(cat.opensAt)
            ? "This CAT is not available yet."
            : "The access window for this CAT has closed."}
        </p>
      ) : null}
      {!submitted && (isOpen || cat.inProgress) && (
        <>
          <p className="mt-4 text-xs text-muted-foreground">
            CAT tab-visibility events are logged for staff review only; they do not automatically
            affect your mark.
          </p>
          <Button className="mt-4" disabled={busy} loading={busy} onClick={onStart}>
            {busy ? "Opening CAT…" : cat.inProgress ? "Resume CAT" : "Start CAT"}
          </Button>
        </>
      )}
    </article>
  );
}

function EmptyCats({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-xl border bg-card p-6 text-center">
      <h2 className="font-semibold text-brand">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{detail}</p>
    </div>
  );
}

function formatCountdown(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}
