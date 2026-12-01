import type { ReactNode } from 'react';
import type { Employee } from '../../types';
import { getAvatarColor } from '../../lib/avatarColor';
import {
  ACTION_LEVEL_LABEL, REPORT_RULES, VERDICT_LABEL, thDate, thDay, thRange,
  type ProjectLine, type ReportModel, type Tone,
} from '../../lib/reportModel';

// One component per section of "รายงานภาพรวมองค์กร". Plain markup + report.css classes (no Tailwind)
// so the very same components render on screen and, via renderToStaticMarkup, into the PDF.
// Interactive bits (opening a project) only appear when onOpenProject is passed (screen only).

export interface ReportMetaInfo { docNo: string; issuedAt: string; preparedBy?: string; team: string; project: string }
type Open = ((projectId: string) => void) | undefined;

const pctOf = (n: number, of: number) => (of ? Math.round((n / of) * 100) : 0);

function Section({ n, title, note, children }: { n: number; title: string; note?: string; children: ReactNode }) {
  return (
    <section className="rp-sec rp-pad">
      <div className="rp-sec-h">
        <h2><span className="rp-n">{String(n).padStart(2, '0')}</span>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      {children}
    </section>
  );
}

function ProjectName({ id, title, onOpen }: { id: string; title: string; onOpen: Open }) {
  return onOpen ? <button type="button" className="rp-link" onClick={() => onOpen(id)}>{title}</button> : <>{title}</>;
}

// ── 1. Header + scope chips ──────────────────────────────────────────────────────────────────────
export function ReportHeader({ meta, model, logoSrc }: { meta: ReportMetaInfo; model: ReportModel; logoSrc?: string }) {
  return (
    <>
      <header className="rp-pad rp-head">
        <div>
          <div className="rp-brand">{logoSrc ? <img src={logoSrc} alt="" /> : <span className="rp-brand-mark" aria-hidden="true">W</span>}WONG WORKPATH</div>
          <h1>รายงานภาพรวมองค์กร</h1>
          <p className="rp-sub">สรุปผลการดำเนินงานโครงการและงาน · เอกสารใช้ภายในองค์กร</p>
        </div>
        <dl className="rp-meta">
          <dt>เลขที่เอกสาร</dt><dd className="rp-code">{meta.docNo}</dd>
          <dt>วันที่ออกรายงาน</dt><dd className="rp-num">{meta.issuedAt}</dd>
          {meta.preparedBy && <><dt>ผู้จัดทำ</dt><dd>{meta.preparedBy}</dd></>}
        </dl>
      </header>
      <div className="rp-scope">
        <span className="rp-chip">ช่วงข้อมูล <b className="rp-num">{thRange(model.period.from, model.period.to)}</b> <span className="rp-num">({model.periodDays} วัน)</span></span>
        <span className="rp-chip">ทีม <b>{meta.team}</b></span>
        <span className="rp-chip">โครงการ <b>{meta.project}</b></span>
      </div>
    </>
  );
}

// ── 2. Executive summary: verdict + KPI row ─────────────────────────────────────────────────────
function Delta({ now, before, worseWhenUp, unit = '', neutral, noPrev }: { now: number; before: number; worseWhenUp?: boolean; unit?: string; neutral?: boolean; noPrev?: boolean }) {
  if (noPrev) return <span className="rp-muted">ช่วงก่อนไม่มีงานให้เทียบ</span>;
  const d = now - before;
  if (d === 0) return <>เท่ากับช่วงก่อน ({before}{unit})</>;
  const up = d > 0;
  const cls = neutral ? '' : (up === Boolean(worseWhenUp) ? 'rp-worse' : 'rp-better');
  return <span className={cls}>{up ? '▲' : '▼'} {Math.abs(d)}{unit === '%' ? ' จุด' : ''} จากช่วงก่อน ({before}{unit})</span>;
}

export function ExecutiveSummary({ model }: { model: ReportModel }) {
  const k = model.kpi;
  const lamp = model.verdict === 'ok' ? '✓' : '!';
  return (
    <Section n={1} title="บทสรุปผู้บริหาร">
      <div className={`rp-verdict rp-v-${model.verdict}`}>
        <div className="rp-lamp" aria-hidden="true">{lamp}</div>
        <div>
          <h3>สถานะรวม: {VERDICT_LABEL[model.verdict]}</h3>
          <ul>{model.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      </div>
      <div className="rp-kpis rp-num">
        <div className="rp-kpi">
          <div className="rp-lbl">อัตรางานเสร็จ</div>
          <div className="rp-val">{k.rate}<small>%</small></div>
          <div className="rp-delta"><Delta now={k.rate} before={k.ratePrev} unit="%" noPrev={k.totalPrev === 0} /></div>
        </div>
        <div className="rp-kpi">
          <div className="rp-lbl">งานล่าช้า</div>
          <div className="rp-val">{k.late}<small> / {k.total}</small></div>
          <div className={`rp-delta ${k.late ? 'rp-worse' : ''}`}>{pctOf(k.late, k.total)}% ของงานทั้งหมด</div>
          <div className="rp-delta"><Delta now={k.late} before={k.latePrev} worseWhenUp noPrev={k.totalPrev === 0} /></div>
        </div>
        <div className="rp-kpi">
          <div className="rp-lbl">งานทั้งหมด</div>
          <div className="rp-val">{k.total}</div>
          <div className="rp-delta"><Delta now={k.total} before={k.totalPrev} neutral /></div>
        </div>
        <div className="rp-kpi">
          <div className="rp-lbl">โครงการ</div>
          <div className="rp-val">{k.projects}</div>
          <div className="rp-delta">ดำเนินการ {k.active} · รอเริ่ม {k.waiting}</div>
          <div className="rp-delta"><Delta now={k.projects} before={k.projectsPrev} neutral /></div>
        </div>
      </div>
    </Section>
  );
}

// ── 3. Actions ──────────────────────────────────────────────────────────────────────────────────
export function ActionList({ model }: { model: ReportModel }) {
  return (
    <Section n={2} title="สิ่งที่ต้องดำเนินการ" note="เรียงตามความเร่งด่วน">
      {model.actions.length === 0 ? (
        <p className="rp-empty">ไม่มีเรื่องที่ต้องดำเนินการเป็นพิเศษในช่วงนี้</p>
      ) : (
        <ul className="rp-actions">
          {model.actions.map((a, i) => (
            <li key={i} className="rp-act">
              <span className={`rp-prio rp-p-${a.level}`}>{ACTION_LEVEL_LABEL[a.level]}</span>
              <div><p>{a.text}</p><p className="rp-why">{a.why}</p></div>
              <span className="rp-owner">{a.owner}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// ── 4. Late tasks & risk ────────────────────────────────────────────────────────────────────────
export function LateRisks({ model, employees }: { model: ReportModel; employees: Employee[] }) {
  const { rows, total, maxDays, byOwner, concentrated } = model.late;
  const top = byOwner[0]?.count ?? 1;
  return (
    <Section n={3} title="งานล่าช้าและความเสี่ยง" note={`งานที่เลยกำหนดและยังไม่เสร็จ ${total} งาน`}>
      {total === 0 ? <p className="rp-empty">ไม่มีงานล่าช้าในช่วงนี้</p> : (
        <div className="rp-risk">
          <div className="rp-tbl">
            <table>
              <thead><tr><th>งาน</th><th>ผู้รับผิดชอบ</th><th>กำหนดส่ง</th><th className="rp-r">เลยมา</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.task.id}>
                    <td>{r.task.title}{r.revise && <> <span className="rp-tag rp-t-warn">ต้องแก้ไข</span></>}{r.task.status === 'review' && <> <span className="rp-tag rp-t-info">รอตรวจ</span></>}<div className="rp-sm">{r.projectTitle}</div></td>
                    <td>{r.owners}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{r.task.dueDateISO ? thDay(r.task.dueDateISO) : '-'}</td>
                    <td><div className="rp-late"><span className="rp-bar"><i style={{ width: `${maxDays ? Math.max(4, (r.days / maxDays) * 100) : 0}%` }} /></span><b>{r.days} วัน</b></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <aside className="rp-panel">
            <h3>งานล่าช้าตามผู้รับผิดชอบ</h3>
            {byOwner.map((o) => {
              const emp = employees.find((e) => e.id === o.id);
              const name = emp?.name ?? o.name;
              return (
                <div key={o.id || 'none'} className="rp-who rp-num">
                  <span className="rp-ava" style={{ backgroundColor: o.id ? getAvatarColor(name) : '#94A3B8' }} aria-hidden="true">{o.name.trim().charAt(0) || '?'}</span>
                  <span><span className="rp-name">{o.name}</span><span className="rp-b"><i style={{ width: `${(o.count / top) * 100}%` }} /></span></span>
                  <b>{o.count}</b>
                </div>
              );
            })}
            {concentrated && (
              <p className="rp-note">{concentrated.name}ถือ {pctOf(concentrated.count, total)}% ของงานล่าช้าทั้งหมด (เกิน {Math.round(REPORT_RULES.workloadConcentration * 100)}%) ควรทบทวนการกระจายงาน</p>
            )}
          </aside>
        </div>
      )}
    </Section>
  );
}

// ── 5. Status & review ──────────────────────────────────────────────────────────────────────────
function StackBar({ parts, label }: { parts: { label: string; tone: Tone; count: number }[]; label: string }) {
  const total = parts.reduce((s, p) => s + p.count, 0);
  return (
    <>
      <div className="rp-stack" role="img" aria-label={`${label}: ${parts.filter((p) => p.count).map((p) => `${p.label} ${p.count}`).join(', ')}`}>
        {parts.filter((p) => p.count > 0).map((p) => <i key={p.label} className={`rp-c-${p.tone}`} style={{ width: `${(p.count / total) * 100}%` }} title={`${p.label} ${p.count}`} />)}
      </div>
      <div className="rp-legend rp-num">
        {parts.map((p) => <div key={p.label}><s className={`rp-c-${p.tone}`} />{p.label}<b>{p.count}</b><span className="rp-pct">{pctOf(p.count, total)}%</span></div>)}
      </div>
    </>
  );
}

export function StatusReview({ model }: { model: ReportModel }) {
  const { reviseLate, reviewLate, total: lateTotal } = model.late;
  const lateSeg = model.taskStatus.find((s) => s.id === 'late')!.count;
  const extra = [reviseLate ? `งานต้องแก้ไขที่เลยกำหนด ${reviseLate} งาน` : '', reviewLate ? `งานรอตรวจที่เลยกำหนด ${reviewLate} งาน` : ''].filter(Boolean);
  const r = model.review;
  return (
    <Section n={4} title="สถานะงานและผลการตรวจ" note="ณ วันออกรายงาน">
      <div className="rp-two">
        <div>
          <h3 className="rp-sub-h">สถานะงาน <span className="rp-num">{model.kpi.total} งาน</span></h3>
          {model.kpi.total ? <StackBar parts={model.taskStatus} label="สถานะงาน" /> : <p className="rp-empty">ไม่มีงานในช่วงนี้</p>}
          {lateTotal > 0 && (
            <p className="rp-sm" style={{ marginTop: 10 }}>
              ล่าช้ารวม {lateTotal} งาน{extra.length ? ` = ช่อง "ล่าช้า" ${lateSeg} งาน รวม${extra.join(' และ')}` : ''}
            </p>
          )}
        </div>
        <div>
          <h3 className="rp-sub-h">โครงการ <span className="rp-num">{model.kpi.projects} โครงการ</span></h3>
          {model.kpi.projects ? <StackBar parts={model.projectStatus} label="สถานะโครงการ" /> : <p className="rp-empty">ไม่มีโครงการในช่วงนี้</p>}
          <div className="rp-review">
            <b>ผลการตรวจ:</b> <span className="rp-num">อนุมัติ {r.approved} · รอตรวจ {r.inReview} · ส่งกลับแก้ไข {r.revise}</span>
            {r.latestNote && <div className="rp-sm">{r.latestNote.task} — ผู้ตรวจระบุ “{r.latestNote.note}”</div>}
          </div>
        </div>
      </div>
    </Section>
  );
}

// ── 6. Monthly trend ────────────────────────────────────────────────────────────────────────────
function TrendChart({ months }: { months: ReportModel['months'] }) {
  const max = Math.max(1, ...months.map((m) => m.total));
  const step = max <= 5 ? 1 : max <= 10 ? 2 : max <= 25 ? 5 : max <= 50 ? 10 : Math.ceil(max / 5 / 10) * 10;
  const top = Math.ceil(max / step) * step;
  const W = 640, L = 40, R = 630, T = 22, B = 180;
  const y = (v: number) => B - (v / top) * (B - T);
  const slot = (R - L) / months.length;
  const bw = 40;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v);
  return (
    <svg className="rp-chart" viewBox={`0 0 ${W} 210`} role="img" aria-label={`งานที่ครบกำหนดรายเดือน ${months[0].fullLabel} ถึง ${months[months.length - 1].fullLabel}`}>
      {ticks.map((v) => <line key={`g${v}`} className="rp-grid" x1={L} x2={R} y1={y(v)} y2={y(v)} />)}
      {ticks.map((v) => <text key={`t${v}`} x={L - 8} y={y(v) + 4} textAnchor="end">{v}</text>)}
      {months.map((m, i) => {
        const cx = L + slot * i + slot / 2;
        const x = cx - bw / 2;
        let acc = 0;
        const seg = (v: number, cls: string, label: string) => {
          if (!v) return null;
          const y1 = y(acc + v); const h = y(acc) - y1; acc += v;
          // 2px surface gap between stacked parts
          return <rect key={cls} className={cls} x={x} y={y1 + 1} width={bw} height={Math.max(0, h - 2)} rx={2}><title>{`${m.fullLabel} · ${label} ${v} งาน`}</title></rect>;
        };
        return (
          <g key={m.key}>
            {seg(m.done, 'rp-f-ok', 'เสร็จแล้ว')}
            {seg(m.late, 'rp-f-bad', 'ล่าช้า')}
            {seg(m.other, 'rp-f-neu', 'อื่น ๆ')}
            {m.total > 0
              ? <text className="rp-tot" x={cx} y={y(m.total) - 7} textAnchor="middle">{m.total}</text>
              : <text x={cx} y={B - 6} textAnchor="middle">ไม่มีงาน</text>}
            <text x={cx} y={200} textAnchor="middle">{m.label}</text>
          </g>
        );
      })}
    </svg>
  );
}

export function MonthlyTrend({ model }: { model: ReportModel }) {
  const rows = model.months.filter((m) => m.total > 0);
  const best = Math.max(...rows.map((m) => pctOf(m.done, m.total)), 0);
  return (
    <Section n={5} title="แนวโน้มรายเดือน" note="งานที่ครบกำหนดในแต่ละเดือน แยกตามผลลัพธ์ · 6 เดือนล่าสุด">
      <TrendChart months={model.months} />
      <div className="rp-chart-legend">
        <span><s className="rp-c-ok" />เสร็จแล้ว</span><span><s className="rp-c-bad" />ล่าช้า</span><span><s className="rp-c-neu" />อื่น ๆ</span>
        <span className="rp-muted">ตัวเลขบนแท่ง = งานที่ครบกำหนดทั้งหมด</span>
      </div>
      {rows.length > 0 && (
        <div className="rp-tbl" style={{ marginTop: 16 }}>
          <table>
            <thead><tr><th>เดือน</th><th className="rp-r">ครบกำหนด</th><th className="rp-r">เสร็จแล้ว</th><th className="rp-r">ล่าช้า</th><th className="rp-r">อัตราเสร็จ</th></tr></thead>
            <tbody>
              {rows.map((m) => {
                const rate = pctOf(m.done, m.total);
                return (
                  <tr key={m.key}>
                    <td>{m.fullLabel}{m.partialTo && <> <span className="rp-sm">(ถึง {m.partialTo})</span></>}</td>
                    <td className="rp-r">{m.total}</td><td className="rp-r">{m.done}</td><td className="rp-r">{m.late}</td>
                    <td className="rp-r">{rate === best && best > 0 && rows.length > 1 ? <b>{rate}%</b> : `${rate}%`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

// ── 7. Project progress (3 groups) ──────────────────────────────────────────────────────────────
function Prog({ v }: { v: number }) {
  return <div className="rp-prog"><span className="rp-bar"><i style={{ width: `${Math.max(0, Math.min(100, v))}%` }} /></span><span className="rp-num">{v}%</span></div>;
}

export function ProjectProgress({ model, onOpenProject }: { model: ReportModel; onOpenProject?: Open }) {
  const { withEnd, noEnd, waiting } = model.projectGroups;
  const none = !withEnd.length && !noEnd.length && !waiting.length;
  const head = (cols: string[]) => (
    <thead><tr>{cols.map((c, i) => <th key={c} className={i === 0 ? '' : c.startsWith('งาน') ? 'rp-c' : ''}>{c}</th>)}</tr></thead>
  );
  const tasksCell = (l: ProjectLine) => <td className="rp-c rp-num" style={{ whiteSpace: 'nowrap' }}>{l.done} / {l.total}</td>;
  return (
    <Section n={6} title="ความคืบหน้าโครงการ" note="งานนับเฉพาะในช่วงรายงาน (ตรงกับตัวเลขด้านบน) · % ความคืบหน้าคิดจากทั้งโครงการ">
      {none && <p className="rp-empty">ไม่มีโครงการในช่วงนี้</p>}
      {withEnd.length > 0 && (
        <>
          <div className="rp-group-h">มีกำหนดสิ้นสุด <span className="rp-tag rp-t-neu rp-num">{withEnd.length}</span></div>
          <div className="rp-tbl">
            <table>
              {head(['โครงการ', 'ความคืบหน้า', 'งาน (เสร็จ / ทั้งหมด)', 'สิ้นสุด', 'สถานะเวลา'])}
              <tbody>
                {withEnd.map((l) => (
                  <tr key={l.project.id}>
                    <td><ProjectName id={l.project.id} title={l.project.title} onOpen={onOpenProject} /></td>
                    <td><Prog v={l.progress} /></td>
                    {tasksCell(l)}
                    <td style={{ whiteSpace: 'nowrap' }}>{l.project.endDateISO ? thDate(l.project.endDateISO) : '-'}</td>
                    <td><span className={`rp-tag rp-t-${l.timeTone}`}>{l.timeText}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {noEnd.length > 0 && (
        <>
          <div className="rp-group-h">กำลังดำเนินการ แต่ยังไม่กำหนดวันสิ้นสุด <span className="rp-tag rp-t-warn rp-num">{noEnd.length}</span></div>
          <div className="rp-tbl">
            <table>
              {head(['โครงการ', 'ความคืบหน้า', 'งาน (เสร็จ / ทั้งหมด)', 'สถานะเวลา'])}
              <tbody>
                {noEnd.map((l) => (
                  <tr key={l.project.id}>
                    <td><ProjectName id={l.project.id} title={l.project.title} onOpen={onOpenProject} /></td>
                    <td><Prog v={l.progress} /></td>
                    {tasksCell(l)}
                    <td><span className="rp-tag rp-t-warn">ยังไม่กำหนดวันสิ้นสุด</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {waiting.length > 0 && (
        <>
          <div className="rp-group-h">รอเริ่ม (ร่าง) <span className="rp-tag rp-t-neu rp-num">{waiting.length}</span></div>
          <div className="rp-drafts">
            {waiting.map((l) => (
              <span key={l.project.id} className="rp-chip">
                <ProjectName id={l.project.id} title={l.project.title} onOpen={onOpenProject} />
                {l.daysLeft !== null && l.daysLeft < 0 && <span className="rp-tag rp-t-bad">เลย {-l.daysLeft} วัน</span>}
              </span>
            ))}
          </div>
        </>
      )}
    </Section>
  );
}

// ── 8. Data quality, or team performance when most projects have a team ─────────────────────────
export function DataQualityOrTeams({ model }: { model: ReportModel }) {
  if (model.showTeams) {
    return (
      <Section n={7} title="ผลงานรายทีม" note="อัตรางานเสร็จต่องานทั้งหมดของแต่ละทีมในช่วงนี้">
        <div className="rp-tbl">
          <table>
            <thead><tr><th>ทีม</th><th className="rp-r">โครงการ</th><th className="rp-r">งานทั้งหมด</th><th className="rp-r">เสร็จแล้ว</th><th className="rp-r">รอตรวจ</th><th className="rp-r">ต้องแก้ไข</th><th className="rp-r">ล่าช้า</th><th className="rp-r">อัตราเสร็จ</th></tr></thead>
            <tbody>
              {model.teams.map((t) => (
                <tr key={t.team}><td>{t.team}</td><td className="rp-r">{t.projects}</td><td className="rp-r">{t.total}</td><td className="rp-r">{t.done}</td><td className="rp-r">{t.review}</td><td className="rp-r">{t.revise}</td><td className="rp-r">{t.late}</td><td className="rp-r">{t.rate}%</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    );
  }
  const q = model.dataQuality;
  const noTasks = q.activeNoTasks;
  return (
    <Section n={7} title="ความครบถ้วนของข้อมูล" note="สิ่งที่ทำให้รายงานนี้อ่านผลได้ไม่ครบ">
      <div className="rp-dq rp-num">
        <div><b>{q.noTeam} / {q.total}</b><p>โครงการยังไม่ระบุทีม จึงยังสรุปผลรายทีมไม่ได้</p></div>
        <div><b>{q.activeNoEnd}</b><p>โครงการที่กำลังดำเนินการยังไม่มีวันสิ้นสุด ติดตามความล่าช้าระดับโครงการไม่ได้</p></div>
        <div><b>{noTasks.length}</b><p>โครงการกำลังดำเนินการแต่ยังไม่มีงาน{noTasks.length ? ` (${noTasks.slice(0, 3).map((p) => p.title).join(', ')}${noTasks.length > 3 ? ' ฯลฯ' : ''})` : ''}</p></div>
      </div>
    </Section>
  );
}

// ── 9. Sign-off + footnote ──────────────────────────────────────────────────────────────────────
export function SignOff({ preparedBy }: { preparedBy?: string }) {
  const date = <span className="rp-muted">วันที่ ...... / ...... / ......</span>;
  return (
    <>
      <div className="rp-pad rp-sign">
        <div><b>ผู้จัดทำรายงาน</b>{preparedBy ?? ' '}<br />{date}</div>
        <div><b>ผู้ตรวจสอบ</b>{' '}<br />{date}</div>
        <div><b>ผู้อนุมัติ</b>{' '}<br />{date}</div>
      </div>
      <div className="rp-foot">
        รายงานนี้สร้างอัตโนมัติจากระบบ SYNCZAG ตามข้อมูล ณ วันที่ออกรายงาน · "ล่าช้า" หมายถึงงานที่เลยกำหนดส่งและยังไม่เสร็จ (ยังไม่ผ่านการอนุมัติ) ณ วันออกรายงาน
        นับรวมงานที่อยู่ระหว่างรอตรวจหรือถูกส่งกลับแก้ไข · งานจะนับในช่วงรายงานเมื่อช่วงวันเริ่ม–กำหนดส่งคาบเกี่ยวกับช่วงนั้น
      </div>
    </>
  );
}
