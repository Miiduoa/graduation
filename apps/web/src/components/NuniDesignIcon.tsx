/** Local exports from the approved nuni Figma component library.
 * Intrinsic dimensions are retained; wrappers must not stretch these assets. */
const assets = {
  mark: ['146a630cc6425838.svg', 36],
  markHeader: ['52feecdf05f83c04.svg', 32],
  markWelcome: ['93c4274d17bfa772.svg', 48],
  calendar: ['96cd4976ba24bd8a.svg', 22],
  course: ['3afe85b62de3a54e.svg', 22],
  services: ['6cc54417e4673a50.svg', 22],
  social: ['c3166bb1ee2013cf.svg', 22],
  profile: ['fafc97b1725632bf.svg', 22],
  account: ['a40cec05802e164f.svg', 28],
  attachment: ['0dc907c76969bebb.svg', 24],
  microphone: ['65c9ea6f7078d68e.svg', 24],
} as const;

export function NuniDesignIcon({ name }: { name: keyof typeof assets }) {
  const [file, size] = assets[name];
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/design/nuni/${file}`}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      data-nuni-design-icon={name}
      draggable={false}
    />
  );
}
