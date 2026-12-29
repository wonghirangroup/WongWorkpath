import { Download, ExternalLink } from 'lucide-react';
import { LinkedDoc } from '../../types';
import { getItemVisual } from '../../lib/docFiles';
import { LinkPreviewCard } from '../ui/LinkPreview';

// One clickable file/link row (a link opens in a new tab, a real file downloads).
export function DocRow({ doc }: { doc: LinkedDoc }) {
  const { Icon, color } = getItemVisual(doc);
  const isLink = doc.kind === 'link';
  const row = (
    <a
      href={isLink ? doc.url : doc.fileDataUrl}
      download={isLink ? undefined : doc.name}
      target={isLink ? '_blank' : undefined}
      rel={isLink ? 'noopener noreferrer' : undefined}
      className="flex items-center gap-2.5 p-2.5 border border-line rounded-xl bg-white hover:bg-soft transition-colors"
    >
      <div className="w-8 h-8 rounded-lg bg-soft flex items-center justify-center shrink-0">
        <Icon size={16} className={color} />
      </div>
      <span className="truncate flex-1 text-xs font-medium text-ink">{doc.name}</span>
      {isLink ? <ExternalLink size={13} className="text-ink-3 shrink-0" /> : <Download size={13} className="text-ink-3 shrink-0" />}
    </a>
  );
  return isLink && doc.url ? <LinkPreviewCard url={doc.url} fallback={row} /> : row;
}
