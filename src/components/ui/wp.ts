// Shared class names for the redesign (mockup 2569-11-24) so every page reads as one system.
// Colors come from the @theme tokens in src/index.css (ink / line / soft / canvas / brand).
export const CARD = 'bg-white rounded-2xl border border-line shadow-card';
export const CARD_H = 'flex items-start justify-between gap-3 px-[18px] pt-4 pb-3';
export const CARD_TITLE = 'text-[15.5px] font-bold text-ink';
export const CARD_SUB = 'text-[12.5px] text-ink-3 mt-0.5';
// Secondary links are gray, never orange (CLAUDE.md §9.3).
export const LINK = 'inline-flex items-center gap-0.5 text-[13px] font-medium text-ink-3 hover:text-ink cursor-pointer whitespace-nowrap shrink-0';
export const BTN = 'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors';
export const BTN_SM = 'inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-[9px] border border-line-2 bg-white text-[12.5px] font-semibold text-ink hover:bg-soft cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors';
export const BTN_PRI = 'inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] bg-brand hover:bg-brand-hover text-white text-[13px] font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors';
export const PILL = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap';
// Row action buttons share one width so a list reads as a column (mockup).
export const BTN_ROW = 'inline-flex items-center justify-center gap-1.5 h-9 min-w-[124px] px-3.5 rounded-[10px] border border-line-2 bg-white text-[13px] font-semibold text-ink hover:bg-soft active:scale-[.98] cursor-pointer transition';

// Status colors used everywhere (CLAUDE.md §9.6) — soft SYNCZAG set (2569-11-26): pale fill, mid-dark text.
export const TONE = {
  late: { fg: '#9E3A4B', bg: '#FBEFF1', dot: '#E0566F' },
  revise: { fg: '#86561A', bg: '#FFF6E8', dot: '#E59A1A' },
  work: { fg: '#2B4E8F', bg: '#EDF2FC', dot: '#3D74E0' },
  review: { fg: '#4A5A75', bg: '#EFF2F7', dot: '#7C8BA5' },
  done: { fg: '#1F6F66', bg: '#E8F5F3', dot: '#00A99D' },
  draft: { fg: '#5B6B86', bg: '#F1F4F8', dot: '#A3B0C4' },
} as const;
export type Tone = keyof typeof TONE;

export const NOT_READY = 'ยังไม่เปิดใช้งาน · รอระบบหลังบ้าน';
