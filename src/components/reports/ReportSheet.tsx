import type { Employee } from '../../types';
import type { ReportModel } from '../../lib/reportModel';
import reportCss from './report.css?raw';
import { pdfFileName, printWithFileName } from '../../lib/reports';
import {
  ActionList, DataQualityOrTeams, ExecutiveSummary, LateRisks, MonthlyTrend, ProjectProgress, ReportHeader, SignOff, StatusReview,
  type ReportMetaInfo,
} from './ReportSections';

export type { ReportMetaInfo };

interface Props {
  model: ReportModel;
  meta: ReportMetaInfo;
  employees: Employee[];
  logoSrc?: string;
  onOpenProject?: (projectId: string) => void;
}

// The report in reading order: verdict → actions → risks → status → trend → projects → data → sign-off.
export default function ReportSheet({ model, meta, employees, logoSrc, onOpenProject }: Props) {
  return (
    <article className="wwp-report" aria-label="รายงานภาพรวมองค์กร">
      <ReportHeader meta={meta} model={model} logoSrc={logoSrc} />
      <ExecutiveSummary model={model} />
      <ActionList model={model} />
      <LateRisks model={model} employees={employees} />
      <StatusReview model={model} />
      <MonthlyTrend model={model} />
      <ProjectProgress model={model} onOpenProject={onOpenProject} />
      <DataQualityOrTeams model={model} />
      <SignOff preparedBy={meta.preparedBy} />
    </article>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
/** Document number + issue time for a report generated now. */
export function issueStamp(now = new Date()) {
  return {
    docNo: `WWP-RPT-${now.getFullYear() + 543}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`,
    issuedAt: `${now.getDate()} ${TH_MONTH[now.getMonth()]} ${now.getFullYear() + 543} · ${pad(now.getHours())}:${pad(now.getMinutes())} น.`,
  };
}

/** Prints the same sheet (static, no buttons) from a hidden frame → the browser's "บันทึกเป็น PDF".
 *  react-dom/server (~500 KB) is fetched only here, when someone actually exports (2569-12-03). */
export async function printReportSheet(props: Omit<Props, 'onOpenProject'>) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const logo = props.logoSrc ? new URL(props.logoSrc, window.location.href).href : undefined;
  const body = renderToStaticMarkup(<ReportSheet {...props} logoSrc={logo} />);
  const doc = `<!doctype html><html lang="th"><head><meta charset="utf-8"><title>รายงานภาพรวมองค์กร ${props.meta.docNo}</title>`
    + '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Kanit:wght@300;400;500;600;700&display=swap">'
    + `<style>html,body{margin:0;background:#fff}${reportCss}</style></head><body>${body}</body></html>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const w = frame.contentWindow!;
  w.document.open(); w.document.write(doc); w.document.close();
  // Wait for the web fonts (capped) so the PDF never falls back to a system face.
  setTimeout(() => {
    const ready = w.document.fonts?.ready ?? Promise.resolve();
    Promise.race([ready, new Promise((r) => setTimeout(r, 2500))]).then(() => {
      printWithFileName(w, pdfFileName('รายงานภาพรวมองค์กร'));
      setTimeout(() => frame.remove(), 1000);
    });
  }, 50);
}
