/** Drawn marks for the community pages, in the same 24px stroke as the campus icon set. */
const paths = {
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z',
  comment: 'M5 6.5h14V16h-8.5L7 19v-3H5V6.5Z',
  bookmark: 'M7 4.5h10V20l-5-3.5L7 20V4.5Z',
  link:
    'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1',
  image: 'M4.5 5.5h15v13h-15v-13Zm0 9.5 4-4 4 4 3-3 3.5 3.5M15 9.4v.1',
  thumb:
    'M8 11v8H5v-8h3Zm0 0 3.5-6.5c1.3 0 2 1 1.8 2.3L12.8 10H18a1.5 1.5 0 0 1 1.5 1.8l-1 5.7a1.8 1.8 0 0 1-1.8 1.5H8',
} as const;

export type GlyphName = keyof typeof paths;

export function Glyph({
  name,
  size = 16,
  filled = false,
}: {
  name: GlyphName;
  size?: number;
  /** Solid marks an active state such as a liked post or a saved bookmark. */
  filled?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      aria-hidden="true"
      focusable="false"
      style={{ display: 'inline-block', flexShrink: 0, verticalAlign: '-0.15em' }}
    >
      <path
        d={paths[name]}
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
