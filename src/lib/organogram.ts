export type OrganogramEmployee = {
  id: string;
  user_id: string | null;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  job_title: string;
  department: string;
  manager_employee_id: string | null;
  is_leadership: boolean;
  status: string;
};

export type OrganogramStudent = {
  id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  student_number: string;
};

export type OrganogramNode = {
  id: string;
  name: string;
  title: string;
  detail: string;
  kind: "employee" | "facilitator" | "student" | "group";
  isLeadership?: boolean;
  children: OrganogramNode[];
};

type FacilitatorAssignment = { facilitator_id: string; unit_id: string };
type StudentUnitSelection = { student_id: string; unit_id: string };
type Facilitator = { id: string; full_name: string | null };

export function buildOrganogram(
  employees: OrganogramEmployee[],
  students: OrganogramStudent[],
  assignments: FacilitatorAssignment[],
  selections: StudentUnitSelection[],
  facilitators: Facilitator[],
): OrganogramNode[] {
  const activeEmployees = employees.filter((employee) => employee.status !== "exited");
  const employeeById = new Map(activeEmployees.map((employee) => [employee.id, employee]));
  const nodes = new Map<string, OrganogramNode>();
  const childrenByManager = new Map<string, OrganogramNode[]>();

  for (const employee of activeEmployees) {
    const node: OrganogramNode = {
      id: `employee:${employee.id}`,
      name: [employee.first_name, employee.middle_name, employee.last_name]
        .filter(Boolean)
        .join(" "),
      title: employee.job_title,
      detail: employee.department,
      kind: "employee",
      isLeadership: employee.is_leadership,
      children: [],
    };
    nodes.set(employee.id, node);
    if (employee.manager_employee_id && employeeById.has(employee.manager_employee_id)) {
      const children = childrenByManager.get(employee.manager_employee_id) ?? [];
      children.push(node);
      childrenByManager.set(employee.manager_employee_id, children);
    }
  }

  const employeeByUserId = new Map(
    activeEmployees
      .filter((employee) => employee.user_id)
      .map((employee) => [employee.user_id!, employee]),
  );
  const facilitatorById = new Map(facilitators.map((facilitator) => [facilitator.id, facilitator]));
  const nodeByFacilitatorId = new Map<string, OrganogramNode>();

  for (const { facilitator_id } of assignments) {
    if (nodeByFacilitatorId.has(facilitator_id)) continue;
    const employee = employeeByUserId.get(facilitator_id);
    if (employee) {
      nodeByFacilitatorId.set(facilitator_id, nodes.get(employee.id)!);
      continue;
    }
    const profile = facilitatorById.get(facilitator_id);
    const name = profile?.full_name?.trim() || "Facilitator";
    nodeByFacilitatorId.set(facilitator_id, {
      id: `facilitator:${facilitator_id}`,
      name,
      title: "Facilitator",
      detail: "Teaching staff",
      kind: "facilitator",
      children: [],
    });
  }

  const studentById = new Map(students.map((student) => [student.id, student]));
  const facilitatorsByUnit = new Map<string, Set<string>>();
  for (const assignment of assignments) {
    const facilitatorIds = facilitatorsByUnit.get(assignment.unit_id) ?? new Set<string>();
    facilitatorIds.add(assignment.facilitator_id);
    facilitatorsByUnit.set(assignment.unit_id, facilitatorIds);
  }

  const assignedStudents = new Set<string>();
  const attachedStudents = new Set<string>();
  for (const selection of selections) {
    const student = studentById.get(selection.student_id);
    const assignedFacilitatorIds = facilitatorsByUnit.get(selection.unit_id);
    if (!student || !assignedFacilitatorIds) continue;

    for (const facilitatorId of assignedFacilitatorIds) {
      const facilitatorNode = nodeByFacilitatorId.get(facilitatorId);
      if (!facilitatorNode) continue;
      assignedStudents.add(student.id);
      const attachmentKey = `${facilitatorId}:${student.id}`;
      if (attachedStudents.has(attachmentKey)) continue;
      attachedStudents.add(attachmentKey);
      facilitatorNode.children.push({
        id: `student:${facilitatorId}:${student.id}`,
        name: [student.first_name, student.middle_name, student.last_name]
          .filter(Boolean)
          .join(" "),
        title: "Student",
        detail: student.student_number,
        kind: "student",
        children: [],
      });
    }
  }

  const compareNodes = (left: OrganogramNode, right: OrganogramNode) =>
    left.name.localeCompare(right.name);
  const sortChildren = (node: OrganogramNode) => {
    node.children.sort(compareNodes);
    node.children.forEach(sortChildren);
  };
  for (const employee of activeEmployees) {
    const node = nodes.get(employee.id)!;
    node.children.push(...(childrenByManager.get(employee.id) ?? []));
  }

  const roots = activeEmployees
    .filter(
      (employee) =>
        !employee.manager_employee_id || !employeeById.has(employee.manager_employee_id),
    )
    .map((employee) => nodes.get(employee.id)!);
  for (const [facilitatorId, node] of nodeByFacilitatorId) {
    if (!employeeByUserId.has(facilitatorId)) roots.push(node);
  }

  const visited = new Set<string>();
  const pruneCycles = (node: OrganogramNode): OrganogramNode | null => {
    if (visited.has(node.id)) return null;
    visited.add(node.id);
    const children = node.children
      .map(pruneCycles)
      .filter((child): child is OrganogramNode => child !== null);
    return { ...node, children };
  };
  const hierarchy = roots.map(pruneCycles).filter((node): node is OrganogramNode => node !== null);
  for (const employee of activeEmployees) {
    const node = nodes.get(employee.id)!;
    if (!visited.has(node.id)) {
      const visibleNode = pruneCycles(node);
      if (visibleNode) hierarchy.push(visibleNode);
    }
  }

  const unassignedStudents = students
    .filter((student) => !assignedStudents.has(student.id))
    .map((student): OrganogramNode => ({
      id: `student:unassigned:${student.id}`,
      name: [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(" "),
      title: "Student",
      detail: student.student_number,
      kind: "student",
      children: [],
    }))
    .sort(compareNodes);

  if (unassignedStudents.length) {
    hierarchy.push({
      id: "students:unassigned",
      name: "Students without an active facilitator assignment",
      title: `${unassignedStudents.length} students`,
      detail: "No active teaching assignment matches their selected course units",
      kind: "group",
      children: unassignedStudents,
    });
  }

  hierarchy.forEach(sortChildren);
  return hierarchy;
}
