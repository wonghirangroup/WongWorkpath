import mark from '../../assets/synczag-mark.png';

// SYNCZAG brand (CI 2569-11-26). The "A" is drawn without a crossbar (Λ) — an upturned V in Kanit.
// "ZAG" is one continuous Primary Blue → Cyan Teal gradient; "SYNC" is navy on light surfaces, white on dark.
export const BRAND_NAME = 'SYNCZAG';
export const BRAND_TAGLINE = 'Connect · Track · Achieve';

export function BrandMark({ className = '', alt = '' }: { className?: string; alt?: string }) {
  return <img src={mark} alt={alt} className={`object-contain select-none ${className}`} draggable={false} />;
}

export function Wordmark({ className = '', onDark = false }: { className?: string; onDark?: boolean }) {
  return (
    <span className={`sz-wordmark ${onDark ? 'sz-on-dark' : ''} ${className}`} aria-label={BRAND_NAME} role="img">
      <span aria-hidden="true">SYNC</span>
      <span aria-hidden="true" className="sz-zag">
        <i className="sz-z1">Z</i>
        <i className="sz-z2 sz-lam">V</i>
        <i className="sz-z3">G</i>
      </span>
    </span>
  );
}
