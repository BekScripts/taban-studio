/**
 * Column counts for a grid of cards, by how many cards there are.
 *
 * One column on phones, two from `md:`, and from `lg:` three wherever the
 * count allows. A last row is never left lopsided: a single card left over
 * on a row of two, and one or two left over on a row of three, are centred
 * under the rows above.
 */

export interface CardGrid {
  /** Classes for the list. */
  readonly list: string;
  /** Classes for the card at this position. */
  readonly item: (index: number) => string;
  /** The most columns the grid reaches: on screens from `lg:` up. */
  readonly columns: 1 | 2 | 3;
}

/**
 * The grid for `count` cards.
 *
 * A row of two is drawn on four tracks and a row of three on six, each card
 * spanning two, so that a short last row can start a track or two in, which
 * centres it.
 *
 * @param count - How many cards.
 * @param twoColumns - Counts that stay at two columns on wide screens, where
 *   two rows of two look better than three and one. Two cards always do.
 */
export function cardGrid(
  count: number,
  twoColumns: readonly number[] = [],
): CardGrid {
  if (count <= 1) {
    // A single card: half the width from `md:`, in the middle.
    return {
      list: "grid gap-5 md:mx-auto md:w-1/2",
      item: () => "",
      columns: 1,
    };
  }
  const last = count - 1;
  const odd = count % 2 === 1;
  if (count === 2 || twoColumns.includes(count)) {
    if (!odd) {
      return { list: "grid gap-5 md:grid-cols-2", item: () => "", columns: 2 };
    }
    return {
      list: "grid gap-5 md:grid-cols-4",
      item: (index) =>
        index === last ? "md:col-span-2 md:col-start-2" : "md:col-span-2",
      columns: 2,
    };
  }
  const left = count % 3;
  return {
    list: "grid gap-5 md:grid-cols-4 lg:grid-cols-6",
    item(index) {
      const classes = ["md:col-span-2"];
      // Between md and lg, in rows of two: centre a single last card.
      if (odd && index === last) classes.push("md:col-start-2");
      // From lg, in rows of three: centre a last row of one or of two.
      if (left === 1 && index === last) {
        classes.push("lg:col-start-3");
      } else if (left === 2 && index === last - 1) {
        classes.push("lg:col-start-2");
      } else if (odd && index === last) {
        classes.push("lg:col-start-auto");
      }
      return classes.join(" ");
    },
    columns: 3,
  };
}
