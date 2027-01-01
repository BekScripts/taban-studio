/**
 * An unknown client or site: the same words as `app/not-found.tsx`, inside
 * the team shell. The layout already gives the page its `<main>`; the root
 * one brings its own, for a path that matches no route.
 */
import link from "../../components/link.module.css";

export const metadata = { title: "Page not found" };

export default function TeamNotFound() {
  return (
    <section aria-labelledby="not-found-title">
      <h1 id="not-found-title">Page not found</h1>
      <p>There is nothing at this address.</p>
      <p>
        <a href="/" className={link.alone}>
          Go to the start page
        </a>
      </p>
    </section>
  );
}
