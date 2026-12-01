import { ArrowLeftRight, CalendarDays, CalendarSearch, Database, FlaskConical, RefreshCw, Send, ShieldCheck, type LucideIcon } from 'lucide-react';

// ⚠️ PREVIEW ONLY (redesign branch) — these templates are hard-coded defaults shown in the
// template picker before "สร้างโครงการใหม่". Picking one does not yet change how the created
// project's tasks are submitted/reviewed: the three workflows below need new DB tables/routes
// (review chain, hand-off step, recurring rounds) that don't exist yet.

// The three submission workflows from the requirement. Every template is built on one of them.
export type WorkflowKind = 'single' | 'handoff' | 'recurring';

export interface WorkflowMeta {
  kind: WorkflowKind;
  label: string;
  summary: string;
  examples: string[]; // "ตัวอย่าง" chips on the template card
  steps: string[];
  rules: string[];
  icon: LucideIcon;
  accent: string; // icon/text color
  tint: string; // soft background behind the icon
}

export const WORKFLOWS: Record<WorkflowKind, WorkflowMeta> = {
  single: {
    kind: 'single',
    label: 'งานส่งครั้งเดียว',
    summary: 'ส่งงานเพียงครั้งเดียว ตรวจผ่านแล้วจบงาน ไม่ต้องมีการส่งต่อ',
    examples: ['ส่งมอบระบบ', 'ส่งไฟล์งาน'],
    steps: ['ส่งงาน', 'หัวหน้าทีมตรวจ', 'ผู้บริหารอนุมัติ'],
    rules: [
      'แนบไฟล์ ภาพ ลิงก์ หรือ Google Drive ได้',
      'ส่งงานเพิ่มในงานเดิมได้เรื่อยๆ จนกว่างานจะเสร็จ',
    ],
    icon: Send,
    accent: '#0041B8',
    tint: '#E8F1FF',
  },
  handoff: {
    kind: 'handoff',
    label: 'งานส่งต่อ',
    summary: 'ส่งงานเป็นลำดับขั้น มีหลายผู้รับช่วง เช่น ส่งให้ตรวจ → แก้ไข → อนุมัติ',
    examples: ['ทดสอบระบบ', 'ปรับแก้และตรวจ'],
    steps: ['ส่งงาน', 'หัวหน้าตรวจ', 'ทำต่อและส่งงาน', 'ผู้บริหารตรวจ'],
    rules: [
      'กำหนด phase (เช่น Design → Development → Testing) และคนทำแต่ละ phase ไว้ตอนสร้างงาน',
      'หัวหน้าตรวจแต่ละ phase แล้วส่งต่อ · ผู้บริหารตรวจครั้งเดียวตอนท้าย · ไม่ผ่าน → ส่งกลับแก้ใน phase เดิม',
      'ดู timeline ของ phase ก่อนหน้าย้อนหลังได้',
    ],
    icon: ArrowLeftRight,
    accent: '#1D4ED8',
    tint: '#EFF6FF',
  },
  recurring: {
    kind: 'recurring',
    label: 'งานประจำ',
    summary: 'งานที่ต้องส่งซ้ำตามรอบเวลา เช่น รายวัน รายสัปดาห์ หรือรายเดือน',
    examples: ['รายงานระบบ', 'สำรองข้อมูล'],
    steps: ['เตรียมผล', 'ประชุมและสรุป', 'ตรวจสรุปรอบนั้น'],
    rules: [
      'แต่ละรอบมีไฟล์ ผลตรวจ และความคืบหน้าของตัวเอง',
      'ไม่ผ่าน → แก้ในรอบเดิม',
      'เปิดดูรอบย้อนหลังได้',
    ],
    icon: CalendarDays,
    accent: '#15803D',
    tint: '#F0FDF4',
  },
};

export const WORKFLOW_ORDER: WorkflowKind[] = ['single', 'handoff', 'recurring'];

export interface WorkTemplate {
  id: string;
  name: string;
  description: string; // one line under the name on the picker card
  examples: string; // "เช่น ..." line under the description
  topics: string[]; // what each submission covers, shown as "หัวข้อคุย · ข้อสรุป · งานต่อ"
  workflow: WorkflowKind;
  steps?: string[]; // overrides the workflow's generic step names when this template has its own
  recurrence?: string; // only for workflow === 'recurring'
  icon: LucideIcon;
  accent: string;
  tint: string;
}

// Templates per แผนก/ตำแหน่ง. Only IT has content in the design so far — more departments get
// added here (later: an admin-editable DB table) once their real routines are collected.
export const DEPARTMENT_TEMPLATES: { department: string; label: string; templates: WorkTemplate[] }[] = [
  {
    department: 'แผนกเทคโนโลยีและไอที',
    label: 'ทีม IT',
    templates: [
      {
        id: 'it-weekly-meeting',
        name: 'การประชุม',
        description: 'งานประชุมประจำ',
        examples: 'ทีมงาน, ติดตามความคืบหน้า, สรุปงาน',
        topics: ['หัวข้อคุย', 'ข้อสรุป', 'งานต่อ'],
        workflow: 'recurring',
        steps: ['เตรียมวาระ', 'ประชุมและสรุป', 'ตรวจสรุปรอบนั้น'],
        recurrence: 'ทุกสัปดาห์',
        icon: CalendarSearch,
        accent: '#0041B8',
        tint: '#E8F1FF',
      },
      {
        id: 'it-system-test',
        name: 'ทดสอบระบบ',
        description: 'งานทดสอบระบบตามรอบ',
        examples: 'UAT, Regression, Performance',
        topics: ['รายการทดสอบ', 'ผลตรวจ', 'ปัญหาที่พบ'],
        workflow: 'recurring',
        steps: ['เตรียมผลทดสอบ', 'ประชุมและสรุป', 'ตรวจสรุปรอบนั้น'],
        recurrence: 'ทุกวันพุธ',
        icon: FlaskConical,
        accent: '#1D4ED8',
        tint: '#EFF6FF',
      },
      {
        id: 'it-maintenance',
        name: 'บำรุงรักษาระบบ',
        description: 'งานดูแลและบำรุงรักษาระบบ',
        examples: 'อัปเดต, สำรองข้อมูล, ตรวจความพร้อม',
        topics: ['รายการที่ดูแล', 'ผลการตรวจ', 'สิ่งที่ต้องแก้'],
        workflow: 'recurring',
        steps: ['ตรวจและอัปเดตระบบ', 'บันทึกผล', 'ตรวจรอบนั้น'],
        recurrence: 'ทุกเดือน',
        icon: RefreshCw,
        accent: '#0E7490',
        tint: '#ECFEFF',
      },
      {
        id: 'it-backup',
        name: 'สำรองและจัดการข้อมูล',
        description: 'งานสำรองข้อมูล ตรวจสอบ และจัดการข้อมูลตามรอบ',
        examples: 'Backup, Restore test, ล้างข้อมูลเก่า',
        topics: ['เช็กระบบ', 'สำรองข้อมูล', 'หลักฐาน'],
        workflow: 'recurring',
        steps: ['สำรองและตรวจข้อมูล', 'แนบหลักฐาน', 'ตรวจรอบนั้น'],
        recurrence: 'ทุกเดือน',
        icon: Database,
        accent: '#15803D',
        tint: '#F0FDF4',
      },
      {
        id: 'it-security',
        name: 'ตรวจสอบความปลอดภัย',
        description: 'งานตรวจสอบความปลอดภัยระบบ',
        examples: 'Patch, Vulnerability, Log',
        topics: ['รายการตรวจ', 'ช่องโหว่ที่พบ', 'การแก้ไข'],
        workflow: 'recurring',
        steps: ['ตรวจความปลอดภัย', 'สรุปช่องโหว่', 'ตรวจรอบนั้น'],
        recurrence: 'ทุกเดือน',
        icon: ShieldCheck,
        accent: '#7C3AED',
        tint: '#F5F3FF',
      },
    ],
  },
];
