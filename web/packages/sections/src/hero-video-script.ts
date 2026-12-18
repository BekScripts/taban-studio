/**
 * The one script a site may carry (ADR 0015): the background video's pause
 * and play button, inlined at the end of `<body>` on a page whose first
 * section is a `cover` hero with a video, and on no other page.
 *
 * It keeps these rules, and the tests hold it to them:
 *
 * - under 1 KB, inline, no dependencies, and nothing from the site file in it;
 * - no network request of its own: the only thing it loads is the page's own
 *   video, by calling `play()`;
 * - it waits for the page's `load`, so the poster, fonts and headline come
 *   first, and the hero is already finished before any video arrives;
 * - never for a visitor who asks for reduced motion or turns on data saving,
 *   and it stops and hides the video if reduced motion is turned on later;
 * - the video and the button stay `hidden` until the video is playing, so
 *   without the script, or before the video arrives, the hero is its poster
 *   and nothing moves.
 *
 * The button holds two icons in spans: pause first, play second.
 */
export const HERO_VIDEO_SCRIPT = `(()=>{const d=document,v=d.querySelector("[data-hero-video]"),b=d.querySelector("[data-video-toggle]");if(!v||!b)return;const m=matchMedia("(prefers-reduced-motion: reduce)"),c=navigator.connection,i=b.querySelectorAll("span"),s=p=>{b.dataset.state=p?"paused":"playing";b.setAttribute("aria-label",(p?"Play":"Pause")+" the background video");i[0].hidden=p;i[1].hidden=!p},go=()=>{if(m.matches||c&&c.saveData)return;v.muted=!0;v.play().then(()=>{v.hidden=!1;b.hidden=!1;s(!1)},()=>{})};b.addEventListener("click",()=>{if(v.paused){v.play();s(!1)}else{v.pause();s(!0)}});m.addEventListener("change",()=>{if(m.matches){v.pause();v.hidden=!0;b.hidden=!0}});if(d.readyState==="complete")go();else addEventListener("load",go)})();`;

/** Where `renderPage` puts the script: React writes the empty element. */
export const HERO_VIDEO_SLOT = '<script data-hero-video=""></script>';
