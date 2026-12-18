import type { ReactNode } from "react";
import type { Review, ReviewsSection } from "@solise/site-types";

import {
  cardGrid,
  Heading,
  Icon,
  Section,
  useCardClasses,
  VisuallyHidden,
} from "../blocks/index.ts";

/** How each review source is named on the page. */
const SOURCES: Readonly<Record<Review["source"], string>> = {
  google: "Google",
  yelp: "Yelp",
  facebook: "Facebook",
  angi: "Angi",
  client_provided: "Provided by the business",
};

const MOST_STARS = 5;

/**
 * A review's star rating: the stars are decoration, hidden from screen
 * readers, and the rating is said in words beside them.
 */
function Stars({ rating }: { readonly rating: number }): ReactNode {
  return (
    <p>
      <span
        aria-hidden="true"
        className="inline-flex gap-1 text-lead text-primary"
      >
        {Array.from({ length: MOST_STARS }, (_, index) => (
          // Five stars, the first `rating` of them filled.
          <Icon key={index} name="star" filled={index < rating} />
        ))}
      </span>
      <VisuallyHidden>
        Rated {rating} out of {MOST_STARS}
      </VisuallyHidden>
    </p>
  );
}

/**
 * One review, exactly as stored: the whole text with its line breaks, never
 * shortened or clamped. The source links to the original review when the
 * site file has its address.
 */
function ReviewCard({
  review,
  featured = false,
}: {
  readonly review: Review;
  /** Shown large: the first review in the featured layout. */
  readonly featured?: boolean;
}): ReactNode {
  const source = SOURCES[review.source];
  const card = useCardClasses();
  return (
    <figure
      data-featured={featured ? "" : undefined}
      className={`flex h-full flex-col gap-3 ${featured ? "p-6 md:p-7" : "p-5"} ${card}`}
    >
      {featured ? (
        <span
          aria-hidden="true"
          className="font-heading text-display leading-none text-primary"
        >
          &ldquo;
        </span>
      ) : null}
      {review.rating == null ? null : <Stars rating={review.rating} />}
      <blockquote>
        <p
          className={
            featured ? "whitespace-pre-line text-lead" : "whitespace-pre-line"
          }
        >
          {review.text}
        </p>
      </blockquote>
      <figcaption className="mt-auto flex flex-wrap items-center gap-x-3">
        <strong>{review.reviewer_name}</strong>
        {review.source_url == null ? (
          <span className="text-small text-muted-text">{source}</span>
        ) : (
          <a
            href={review.source_url}
            className="inline-flex min-h-tap min-w-tap items-center gap-1 text-small"
          >
            {source}
            <Icon name="external-link" />
            <VisuallyHidden>
              : the review by {review.reviewer_name}
            </VisuallyHidden>
          </a>
        )}
      </figcaption>
    </figure>
  );
}

/**
 * The featured layout: the first review in the site file's order, large,
 * then the rest below it in the card grid. Never chosen by rating. With one
 * review, only the large card.
 */
function Featured({
  items,
}: {
  readonly items: ReviewsSection["items"];
}): ReactNode {
  const [first, ...rest] = items;
  const columns = cardGrid(rest.length);
  return (
    <>
      <div className="mt-6">
        <div className="mx-auto md:w-2/3">
          <ReviewCard review={first} featured={true} />
        </div>
      </div>
      {rest.length === 0 ? null : (
        <ul data-cards="" className={`mt-5 ${columns.list}`}>
          {rest.map((review, index) => (
            // The list is fixed for a render, so the index is a stable key.
            <li key={index} className={columns.item(index) || undefined}>
              <ReviewCard review={review} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * A carousel card's width from `md:` up, by how many cards there are. When
 * every card fits, they share the row and nothing scrolls. When they do not,
 * widths are chosen so the row ends part-way through a card (two and a
 * half, or three and a half), which shows there is more to scroll to.
 */
function carouselWidth(count: number): string {
  if (count <= 2) return "md:shrink md:flex-1";
  if (count === 3) return "md:w-2/5 lg:w-auto lg:shrink lg:flex-1";
  return "md:w-2/5 lg:w-2/7";
}

/**
 * What customers said: a heading, then each review in the site file's
 * order. Nothing is summed up: no average rating and no review count.
 *
 * - `carousel`: one row that scrolls sideways and snaps to each card, with
 *   no script, autoplay or arrow buttons. On phones a card is five sixths
 *   of the width, so the next one shows at the edge. On wider screens the
 *   cards fill the row if they all fit, and otherwise the row ends half-way
 *   through a card. The row can be focused and scrolled with the keyboard.
 * - `grid`: cards of equal height: one column on phones, two from `md:`,
 *   and three from `lg:` when there are three or more.
 * - `featured`: the first review, as written in the site file, shown large
 *   with a quote mark; the rest below it in the card grid. Never chosen by
 *   rating, and its text is in full like every review.
 */
export function Reviews({
  section,
}: {
  readonly section: ReviewsSection;
}): ReactNode {
  const count = section.items.length;
  const columns = cardGrid(count);
  const wide = carouselWidth(count);
  return (
    <Section section={section}>
      <Heading text={section.heading} />
      {section.layout === "carousel" ? (
        <div
          role="region"
          aria-label="Customer reviews: scroll sideways for more"
          tabIndex={0}
          // `relative`: the cards hold visually hidden text, which is
          // absolutely positioned. Without a positioned ancestor in here,
          // the hidden text of off-screen cards escapes the row's overflow
          // and widens the whole page.
          className="relative mt-6 snap-x snap-mandatory overflow-x-auto p-2"
        >
          <ul data-carousel="" className="flex gap-5">
            {section.items.map((review, index) => (
              // The list is fixed for a render, so the index is a stable key.
              <li key={index} className={`w-5/6 shrink-0 snap-start ${wide}`}>
                <ReviewCard review={review} />
              </li>
            ))}
          </ul>
        </div>
      ) : section.layout === "featured" ? (
        <Featured items={section.items} />
      ) : (
        <ul data-cards="" className={`mt-6 ${columns.list}`}>
          {section.items.map((review, index) => (
            <li key={index} className={columns.item(index) || undefined}>
              <ReviewCard review={review} />
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
