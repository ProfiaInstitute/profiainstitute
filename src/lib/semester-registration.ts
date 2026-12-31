export type SemesterRegistrationWindow = {
  ends_on: string;
  is_current: boolean;
  semester_number: number | null;
  starts_on: string;
};

export function getSchoolDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function isCurrentSemesterRegistrationOpen(
  term: SemesterRegistrationWindow | null,
  schoolDate = getSchoolDate(),
) {
  return Boolean(
    term &&
    term.is_current &&
    term.semester_number !== null &&
    term.semester_number >= 1 &&
    term.semester_number <= 3 &&
    schoolDate >= term.starts_on &&
    schoolDate <= term.ends_on,
  );
}
