/** What every page title ends with: the root layout and each segment layout share it. */
export const TITLE_TEMPLATE = '%s｜nuni';

/**
 * The title of a route segment's layout.
 *
 * A layout that names itself with a plain string drops the template for the routes
 * beneath it, so a nested page would lose the site name. Handing the template on
 * keeps it, whether or not the segment has nested pages today.
 */
export function segmentTitle(name: string) {
  return { default: name, template: TITLE_TEMPLATE };
}
