import type { ReactNode } from 'react';
import type { Category } from '@illi-knows/shared';

/**
 * A bold line illustration per category, drawn on top of the category's pattern.
 * White lines (.ln), plus fills in the tile's accent color (.ac): orange on blue tiles, blue on orange ones.
 * Decorative: the tile's text already says the category.
 */
const ART: Record<Category, ReactNode> = {
  Music: (
    <>
      <path className="ln" d="M48 84V30l44-10v54" />
      <path className="fill" d="M48 30l44-10v12l-44 10z" />
      <ellipse className="ac ln" cx="38" cy="86" rx="12" ry="9" transform="rotate(-20 38 86)" />
      <ellipse className="ac ln" cx="82" cy="76" rx="12" ry="9" transform="rotate(-20 82 76)" />
      <path className="ln thin" d="M18 26l4 8 8 4-8 4-4 8-4-8-8-4 8-4zM104 92l3 6 6 3-6 3-3 6-3-6-6-3 6-3z" />
    </>
  ),
  Arts: (
    <>
      <g transform="rotate(14 74 56)">
        <path className="ac ln" d="M50 30q24-10 48 0 2 34-24 54-26-20-24-54z" />
        <path className="ln thin" d="M60 46q5-4 10 0M80 46q5-4 10 0M64 70q10-8 20 0" />
      </g>
      <g transform="rotate(-12 46 66)">
        <path className="fill ln" d="M22 40q24-10 48 0 2 34-24 54-26-20-24-54z" />
        <path className="acs thin" d="M32 54q5 4 10 0M52 54q5 4 10 0M36 72q10 9 20 0" />
      </g>
    </>
  ),
  Sports: (
    <>
      <path className="ln thin" d="M6 46h14M2 60h16M6 74h14" />
      <circle className="ac ln" cx="64" cy="60" r="36" />
      <path className="ln" d="M64 24v72M28 60h72M38 35q22 25 0 50M90 35q-22 25 0 50" />
    </>
  ),
  Career: (
    <>
      <path className="ln" d="M46 42V32q0-6 6-6h16q6 0 6 6v10" />
      <rect className="ac ln" x="18" y="42" width="84" height="56" rx="9" />
      <path className="ln" d="M18 64h84" />
      <rect className="fill ln" x="53" y="57" width="14" height="14" rx="3" />
    </>
  ),
  Talks: (
    <>
      <rect className="ac ln" x="44" y="16" width="30" height="50" rx="15" />
      <path className="ln thin" d="M50 32h18M50 42h18M50 52h18" />
      <path className="ln" d="M34 50q0 30 25 30t25-30M59 80v18M42 100h34" />
      <path className="ln thin" d="M92 30q8 10 0 20M100 22q14 18 0 36" />
    </>
  ),
  Workshops: (
    <>
      <g transform="rotate(38 60 62)">
        <path className="ln" d="M60 70V26" />
        <path className="fill" d="M55 26h10l-5-10z" />
        <rect className="ac ln" x="48" y="68" width="24" height="40" rx="9" />
        <path className="ln thin" d="M56 80v16M64 80v16" />
      </g>
      <g transform="rotate(-38 60 62)">
        <rect className="fill ln" x="55" y="44" width="10" height="64" rx="5" />
        <path className="ac ln" d="M30 24h52q8 0 8 8v6q0 8-8 8H30q-4 0-4-4V28q0-4 4-4z" />
      </g>
      <path className="ln thin" d="M14 22l3 6 6 3-6 3-3 6-3-6-6-3 6-3z" />
    </>
  ),
  Social: (
    <>
      <path className="ac ln" d="M24 100l20-58 38 38z" />
      <path className="ln thin" d="M37 62l20 20M31 80l12 12" />
      <path className="ln thin" d="M64 40q10-8 2-18t2-18M84 58q8-10 18-4t18-6" />
      <rect className="fill" x="76" y="22" width="8" height="8" rx="2" transform="rotate(20 80 26)" />
      <rect className="ac" x="96" y="38" width="8" height="8" rx="2" transform="rotate(-25 100 42)" />
      <circle className="fill" cx="100" cy="80" r="4" />
      <circle className="ac" cx="56" cy="20" r="4" />
      <circle className="fill" cx="104" cy="16" r="3" />
    </>
  ),
  Culture: (
    <>
      <circle className="ac ln" cx="60" cy="60" r="38" />
      <ellipse className="ln" cx="60" cy="60" rx="16" ry="38" />
      <path className="ln" d="M22 60h76M28 40h64M28 80h64" />
      <path className="ln thin" d="M104 18l3 6 6 3-6 3-3 6-3-6-6-3 6-3z" />
    </>
  ),
  Faith: (
    <>
      <path className="ln thin" d="M60 8v6M38 18l4 5M82 18l-4 5M30 38h6M84 38h6" />
      <path className="fill" d="M60 20q14 16 0 30-14-14 0-30z" />
      <path className="ln" d="M60 50v8" />
      <rect className="ac ln" x="44" y="58" width="32" height="44" rx="5" />
      <path className="ln" d="M30 104h60" />
    </>
  ),
  Service: (
    <>
      <path className="ac ln" d="M60 86L32 58a15 15 0 0 1 28-20 15 15 0 0 1 28 20z" />
      <path className="ln" d="M12 74q14 32 48 32t48-32" />
      <path className="ln thin" d="M24 86q-4-12 4-20M96 86q4-12-4-20" />
    </>
  )
};

export function CategoryArt({ category }: { category: Category }) {
  return (
    <svg className="catart" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      {ART[category]}
    </svg>
  );
}
