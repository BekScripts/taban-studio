/**
 * Column counts for a grid of cards, by how many cards there are.
 *
 * One column on phones, two from `md:`, and from `lg:` three wherever the
 * count allows. A last row is never left lopsided: one or two cards left
 * over on a row of three are centred under the rows above.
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
  if (count === 2 || twoColumns.includes(count)) {
    return { list: "grid gap-5 md:grid-cols-2", item: () => "", columns: 2 };
  }
  // Three columns, drawn on six tracks so that a short last row can start
  // one or two tracks in, which centres it.
  const left = count % 3;
  return {
    list: "grid gap-5 md:grid-cols-2 lg:grid-cols-6",
    item(index) {
      if (left === 1 && index === count - 1) {
        return "lg:col-span-2 lg:col-start-3";
      }
      if (left === 2 && index === count - 2) {
        return "lg:col-span-2 lg:col-start-2";
      }
      return "lg:col-span-2";
    },
    columns: 3,
  };
}
