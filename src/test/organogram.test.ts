import { describe, expect, it } from "vitest";
import { buildOrganogram, type OrganogramEmployee } from "@/lib/organogram";

const employees: OrganogramEmployee[] = [
  {
    id: "principal",
    user_id: "principal-user",
    first_name: "Priya",
    middle_name: null,
    last_name: "Principal",
    job_title: "Principal",
    department: "Leadership",
    manager_employee_id: null,
    is_leadership: true,
    status: "active",
  },
  {
    id: "lecturer",
    user_id: "lecturer-user",
    first_name: "Alex",
    middle_name: null,
    last_name: "Lecturer",
    job_title: "Lecturer",
    department: "Academics",
    manager_employee_id: "principal",
    is_leadership: false,
    status: "active",
  },
  {
    id: "former",
    user_id: null,
    first_name: "Former",
    middle_name: null,
    last_name: "Employee",
    job_title: "Lecturer",
    department: "Academics",
    manager_employee_id: null,
    is_leadership: false,
    status: "exited",
  },
];

describe("school organogram", () => {
  it("builds employee reporting lines and places students under assigned facilitators", () => {
    const roots = buildOrganogram(
      employees,
      [
        {
          id: "student-1",
          first_name: "Sam",
          middle_name: null,
          last_name: "Student",
          student_number: "ST-1",
        },
      ],
      [{ facilitator_id: "lecturer-user", unit_id: "unit-1" }],
      [
        { student_id: "student-1", unit_id: "unit-1" },
        { student_id: "student-1", unit_id: "unit-1" },
      ],
      [{ id: "lecturer-user", full_name: "Alex Lecturer" }],
    );

    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({
      name: "Priya Principal",
      isLeadership: true,
      children: [
        {
          name: "Alex Lecturer",
          children: [{ name: "Sam Student", detail: "ST-1", kind: "student" }],
        },
      ],
    });
  });

  it("shows active students without a matching facilitator separately", () => {
    const roots = buildOrganogram(
      [],
      [
        {
          id: "student-1",
          first_name: "Sam",
          middle_name: null,
          last_name: "Student",
          student_number: "ST-1",
        },
      ],
      [],
      [],
      [],
    );

    expect(roots).toMatchObject([
      {
        name: "Students without an active facilitator assignment",
        children: [{ name: "Sam Student", detail: "ST-1" }],
      },
    ]);
  });

  it("keeps orphaned and cyclic employee records visible without recursing forever", () => {
    const cyclicEmployees = employees.slice(0, 2).map((employee, index) => ({
      ...employee,
      id: index === 0 ? "first" : "second",
      manager_employee_id: index === 0 ? "second" : "first",
    }));

    const roots = buildOrganogram(cyclicEmployees, [], [], [], []);

    expect(roots).toMatchObject([{ children: [{ children: [] }] }]);
  });
});
