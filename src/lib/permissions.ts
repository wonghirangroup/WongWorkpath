import { AccountType, Employee } from '../types';

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  employee: 'พนักงาน',
  admin: 'Admin',
  superadmin: 'Super Admin',
  executive: 'ผู้บริหาร',
};

// admin/superadmin/executive reach Employee Management's full CRUD view; a plain employee gets
// the read-only directory view instead (see EmployeeDirectory.tsx / EmployeesPage.tsx).
export function canManageEmployees(actor: Pick<Employee, 'accountType'>): boolean {
  return actor.accountType === 'admin' || actor.accountType === 'superadmin' || actor.accountType === 'executive';
}

// ผู้บริหาร sees every project/task/doc/credential company-wide by default, regardless of
// ownership/membership — the one role exempt from every "รับผิดชอบ" scoping filter in the app.
export function canSeeAllProjects(actor: Pick<Employee, 'accountType'>): boolean {
  return actor.accountType === 'executive';
}

// Org structure (ผังองค์กร) editing is narrower than reaching Employee Management at all — a plain
// Admin can view the chart but not add/rename/delete divisions or sections; only Super Admin and
// ผู้บริหาร can.
export function canEditOrgStructure(actor: Pick<Employee, 'accountType'>): boolean {
  return actor.accountType === 'superadmin' || actor.accountType === 'executive';
}

function isAdminLike(accountType: AccountType): boolean {
  return accountType === 'admin' || accountType === 'superadmin' || accountType === 'executive';
}

// Who can delete a project from "จัดการงานและโครงการ" — a wider circle than canManageEmployees
// above, since executives (who never reach Employee Management) still need to be able to clean up
// projects.
// superadmin edits/deletes tasks, projects, meetings and project files directly like ผู้บริหาร (req 2569-12-03 ข้อ 4) —
// never other people's private items, the vault, or workflow steps. Mirrors server canOverrideActor.
export function canOverrideOwnership(actor: Pick<Employee, 'accountType'> | null | undefined): boolean {
  return actor?.accountType === 'executive' || actor?.accountType === 'superadmin';
}

export function canDeleteProject(actor: Pick<Employee, 'accountType'>): boolean {
  return actor.accountType === 'admin' || actor.accountType === 'superadmin' || actor.accountType === 'executive';
}

// superadmin/ผู้บริหาร can edit/delete anyone ("ผู้บริหาร ทำได้เหมือน Super Admin ทุกอย่าง" in
// Employee Management specifically). admin can edit/delete anyone EXCEPT another admin-like
// account (admin, superadmin, or executive) — matching "Admin ไม่สามารถแก้ไขหรือลบผู้ใช้ที่เป็น
// Admin/Super Admin/ผู้บริหาร ได้". Editing your own account is always allowed regardless of role.
export function canEditOrDeleteTarget(actor: Pick<Employee, 'id' | 'accountType'>, target: Pick<Employee, 'id' | 'accountType'>): boolean {
  if (actor.id === target.id) return true;
  // ผู้บริหารดูข้อมูลพนักงานได้แต่แก้/ลบคนอื่นไม่ได้แล้ว — superadmin เป็นคนแก้ (ผู้ใช้ 2569-12-08).
  if (actor.accountType === 'superadmin') return true;
  if (actor.accountType === 'admin') return !isAdminLike(target.accountType);
  return false;
}

// Role-based default for a Sidebar nav item id, before that account's own `restrictedMenuIds`
// override is applied on top (see `canAccessNavItem` below). "employees" is reachable by every
// role now — canManageEmployees only decides which of EmployeeManagement (full CRUD) vs
// EmployeeDirectory (read-only) a plain employee's visit renders (see EmployeesPage.tsx).
//
// admin/superadmin are pure back-office roles (2569-10-01 requirement) — they manage the employee
// roster and read the activity log (a tab inside "จัดการพนักงาน", not a separate nav item) and
// nothing else; every work module (dashboard included) is off-limits. "settings" stays reachable
// for everyone regardless of role so an account can always manage its own profile/password.
// executive is unaffected — still reaches every module, same as a plain employee.
export const EXECUTIVE_ONLY_NAV = ['approvals', 'assign'];
// Back-office menus of admin/superadmin (2569-12-01) — executives reach the same sections as tabs in จัดการพนักงาน.
// รูปแบบการส่งงาน moved here from the executive menu (ผู้ใช้ 2569-12-08) — admin sets the defaults.
export const ADMIN_ONLY_NAV = ['admin', 'inbox', 'org', 'logs', 'flows'];
export function isNavAllowedByRole(actor: Pick<Employee, 'accountType'>, navId: string): boolean {
  if (actor.accountType === 'admin' || actor.accountType === 'superadmin') {
    // แอดมินเห็นแค่เมนูหลังบ้าน (ผู้ใช้ 2569-12-08 — เอาเมนูงาน/ปฏิทิน/Drive ของ superadmin ใน v105 ออก)
    return navId === 'employees' || navId === 'settings' || navId === 'companies' || ADMIN_ONLY_NAV.includes(navId);
  }
  if (ADMIN_ONLY_NAV.includes(navId)) return false;
  // บริษัท (ผู้ใช้ 9 ธ.ค.): executives + admins only.
  if (navId === 'companies') return actor.accountType === 'executive';
  // Executive-only menus (redesign 2569-11-24): the approval queue, assigning work, and the
  // department submission routes executives define.
  if (EXECUTIVE_ONLY_NAV.includes(navId)) return actor.accountType === 'executive';
  // งานมอบหมาย (ผู้ใช้ 23 ธ.ค. 2569): executives see ฉันมอบหมาย | มอบหมายให้ฉัน inside มอบงานใหม่ instead.
  if (navId === 'delegated') return actor.accountType !== 'executive';
  return true;
}

export function canAccessNavItem(actor: Pick<Employee, 'accountType' | 'restrictedMenuIds'>, navId: string): boolean {
  if (!isNavAllowedByRole(actor, navId)) return false;
  return !actor.restrictedMenuIds?.includes(navId);
}
