import {
  createHomepageBannerIndicator,
  createHomepageBannerSlide,
  fetchHomepageBanners,
  nextHomepageSlideIndex
} from "./homepage-banner-carousel.js";

"use strict";

(() => {
  const carousel = document.querySelector(".home-hero-carousel");
  const ticker = document.querySelector("#breaking-news-ticker");
  const tickerTrack = document.querySelector("#breaking-news-track");
  const tickerViewport = document.querySelector("#breaking-news-viewport");
  const apiBase = window.location.hostname === "onyilobenedictameh.github.io"
    ? "https://sjstcm.vercel.app"
    : window.location.origin;

  if (ticker && tickerTrack && tickerViewport) {
    let tickerHovered = false;
    let tickerFocused = false;
    let tickerReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncTickerPause = () => {
      const paused = tickerHovered || tickerFocused || tickerReducedMotion;
      ticker.classList.toggle("is-paused", paused);
    };
    syncTickerPause();
    ticker.addEventListener("mouseenter", () => { tickerHovered = true; syncTickerPause(); });
    ticker.addEventListener("mouseleave", () => { tickerHovered = false; syncTickerPause(); });
    ticker.addEventListener("focusin", () => { tickerFocused = true; syncTickerPause(); });
    ticker.addEventListener("focusout", event => { if (!ticker.contains(event.relatedTarget)) { tickerFocused = false; syncTickerPause(); } });
    reducedMotion.addEventListener?.("change", event => { tickerReducedMotion = event.matches; syncTickerPause(); });

    const fetchFeed = async path => {
      const response = await fetch(new URL(path, apiBase), { credentials: apiBase === window.location.origin ? "include" : "omit" });
      if (!response.ok) throw new Error(`${path} returned ${response.status}`);
      const items = await response.json();
      if (!Array.isArray(items)) throw new Error(`${path} returned invalid data`);
      return items;
    };
    const normalizeHeadline = value => String(value || "").normalize("NFKD").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    const articleUrl = article => `news.html?article=${encodeURIComponent(article.slug || article.id)}`;
    const destinationArticleId = destination => {
      if (!destination) return "";
      try {
        const url = new URL(destination, window.location.href);
        return /(?:^|\/)news\.html$/i.test(url.pathname) ? url.searchParams.get("article") || "" : "";
      } catch { return ""; }
    };
    const createEntry = (headline, href, isBreaking) => {
      const entry = document.createElement("span");
      entry.className = `breaking-news-item${isBreaking ? " is-breaking" : ""}`;
      if (isBreaking) {
        const badge = document.createElement("span");
        badge.className = "breaking-news-badge";
        badge.textContent = "Breaking";
        entry.append(badge);
      }
      const link = document.createElement("a");
      link.href = href || "news.html";
      link.textContent = headline;
      entry.append(link);
      return entry;
    };

    Promise.allSettled([fetchFeed("/api/news"), fetchFeed("/api/breaking-news")]).then(results => {
      const newsResult = results[0], breakingResult = results[1];
      const published = newsResult.status === "fulfilled"
        ? newsResult.value.filter(item => item?.isPublished === true && item.title && (item.slug || item.id))
        : [];
      const announcements = breakingResult.status === "fulfilled"
        ? breakingResult.value.filter(item => item && typeof item.headline === "string" && item.headline.trim())
        : [];
      const items = [];
      const includedNews = new Set();

      for (const announcement of announcements) {
        const normalized = normalizeHeadline(announcement.headline);
        const destinationId = destinationArticleId(announcement.destinationUrl);
        const matchingArticle = published.find(article =>
          (destinationId && [article.slug, article.id].some(id => String(id || "").toLocaleLowerCase() === destinationId.toLocaleLowerCase())) ||
          (normalized && normalized === normalizeHeadline(article.title))
        );
        if (matchingArticle && includedNews.has(matchingArticle.id)) continue;
        if (matchingArticle) includedNews.add(matchingArticle.id);
        items.push({
          headline: announcement.headline,
          href: announcement.destinationUrl || (matchingArticle ? articleUrl(matchingArticle) : "news.html"),
          isBreaking: true
        });
      }

      for (const article of published) {
        if (includedNews.has(article.id)) continue;
        items.push({ headline: article.title, href: articleUrl(article), isBreaking: false });
      }

      tickerTrack.replaceChildren();
      if (items.length) {
        for (const item of items) tickerTrack.append(createEntry(item.headline, item.href, item.isBreaking));
        const duplicate = tickerTrack.cloneNode(true);
        duplicate.removeAttribute("id");
        duplicate.setAttribute("aria-hidden", "true");
        duplicate.inert = true;
        tickerTrack.append(...duplicate.childNodes);
        ticker.classList.add("has-items");
        ticker.hidden = false;
        return;
      }

      ticker.classList.remove("has-items");
      if (newsResult.status === "rejected" || breakingResult.status === "rejected") {
        const message = createEntry("News is temporarily unavailable. View all news.", "news.html", false);
        message.classList.add("ticker-feed-error");
        tickerTrack.append(message);
        ticker.hidden = false;
      } else {
        ticker.hidden = true;
      }
    });
  }

  if (!carousel || carousel.dataset.initialized === "true") return;

  async function initializeHomepageCarousel() {
    const slidesHost = carousel.querySelector(".home-hero-slides");
    const dotsHost = carousel.querySelector(".home-hero-dots");
    const controls = carousel.querySelector(".home-hero-controls");
    const fallbackImage = carousel.querySelector("#home-hero-slide-default .home-hero-image");
    const hideFallbackImage = () => {
      if (!fallbackImage) return;
      fallbackImage.classList.add("is-unavailable");
      fallbackImage.alt = "";
      fallbackImage.setAttribute("aria-hidden", "true");
    };
    fallbackImage?.addEventListener("error", hideFallbackImage, { once: true });
    if (fallbackImage?.complete && fallbackImage.naturalWidth === 0) hideFallbackImage();
    try {
      const banners = await fetchHomepageBanners(window.fetch.bind(window), apiBase, window.location.origin);
      if (banners.length) {
        slidesHost.replaceChildren(...banners.map((banner, index) => createHomepageBannerSlide(banner, index, banners.length)));
        dotsHost.replaceChildren(...banners.map((banner, index) => createHomepageBannerIndicator(banner, index)));
        dotsHost.hidden = banners.length < 2;
        controls.hidden = banners.length < 2;
        carousel.dataset.bannerSource = "published";
      } else {
        carousel.dataset.bannerSource = "fallback";
      }
    } catch {
      carousel.dataset.bannerSource = "fallback";
    }

    const slides = [...carousel.querySelectorAll(".home-hero-slide")];
    const dots = [...carousel.querySelectorAll(".home-hero-dots button")];
    const previousButton = carousel.querySelector('[data-hero-action="previous"]');
    const nextButton = carousel.querySelector('[data-hero-action="next"]');
    const pauseButton = carousel.querySelector('[data-hero-action="pause"]');
    if (!slides.length || carousel.dataset.initialized === "true") return;

    let active = Math.max(0, slides.findIndex(slide => slide.classList.contains("is-active")));
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let userPaused = false;
    let hovered = false;
    let focused = false;
    let interacting = false;
    let timer;
    const listeners = new AbortController();
    const listenerOptions = { signal: listeners.signal };
    carousel.dataset.initialized = "true";

    const isPaused = () => userPaused || hovered || focused || interacting || reducedMotion.matches || document.hidden;

    function show(index) {
      active = nextHomepageSlideIndex(index, 0, slides.length);
      slides.forEach((slide, i) => {
        const current = i === active;
        slide.hidden = !current;
        slide.classList.toggle("is-active", current);
        slide.setAttribute("aria-hidden", String(!current));
      });
      dots.forEach((dot, i) => {
        const current = i === active;
        dot.classList.toggle("is-active", current);
        dot.setAttribute("aria-pressed", String(current));
      });
      slides[active].setAttribute("aria-label", `${active + 1} of ${slides.length}`);
    }

    function move(direction, manual = true) {
      if (manual) userPaused = true;
      show(nextHomepageSlideIndex(active, direction, slides.length));
      schedule();
    }

    function schedule() {
      window.clearInterval(timer);
      if (slides.length > 1 && !isPaused()) timer = window.setInterval(() => move(1, false), 6500);
      if (pauseButton) {
        pauseButton.disabled = reducedMotion.matches;
        pauseButton.setAttribute("aria-label", reducedMotion.matches ? "Automatic rotation disabled by reduced motion" : userPaused ? "Play slideshow" : "Pause slideshow");
        pauseButton.setAttribute("aria-pressed", String(userPaused));
        const icon = document.createElement("i");
        icon.className = `bx ${userPaused || reducedMotion.matches ? "bx-play" : "bx-pause"}`;
        icon.setAttribute("aria-hidden", "true");
        pauseButton.replaceChildren(icon);
      }
    }

    dots.forEach((dot, index) => dot.addEventListener("click", () => { userPaused = true; show(index); schedule(); }, listenerOptions));
    previousButton?.addEventListener("click", () => move(-1), listenerOptions);
    nextButton?.addEventListener("click", () => move(1), listenerOptions);
    pauseButton?.addEventListener("click", () => { userPaused = !userPaused; schedule(); }, listenerOptions);
    carousel.addEventListener("mouseenter", () => { hovered = true; schedule(); }, listenerOptions);
    carousel.addEventListener("mouseleave", () => { hovered = false; schedule(); }, listenerOptions);
    carousel.addEventListener("focusin", () => { focused = true; schedule(); }, listenerOptions);
    carousel.addEventListener("focusout", event => { if (!carousel.contains(event.relatedTarget)) { focused = false; schedule(); } }, listenerOptions);
    document.addEventListener("visibilitychange", schedule, listenerOptions);
    if (reducedMotion.addEventListener) reducedMotion.addEventListener("change", schedule, listenerOptions);
    else reducedMotion.addListener?.(schedule);
    carousel.addEventListener("keydown", event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
      if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
    }, listenerOptions);

    let gesture = null;
    let suppressClick = false;
    carousel.addEventListener("pointerdown", event => {
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || event.target.closest("a, button, .home-hero-toolbar")) return;
      gesture = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, dx: 0, dy: 0, horizontal: false };
      interacting = true;
      schedule();
      try { carousel.setPointerCapture(event.pointerId); } catch { /* Pointer capture is optional. */ }
    }, listenerOptions);
    carousel.addEventListener("pointermove", event => {
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      gesture.dx = event.clientX - gesture.x;
      gesture.dy = event.clientY - gesture.y;
      if (Math.abs(gesture.dx) > 12 && Math.abs(gesture.dx) > Math.abs(gesture.dy)) {
        gesture.horizontal = true;
        carousel.classList.add("is-dragging");
        event.preventDefault();
      }
    }, { ...listenerOptions, passive: false });
    const finishGesture = event => {
      if (!gesture || (event && gesture.pointerId !== event.pointerId)) return;
      const completed = gesture;
      gesture = null;
      interacting = false;
      carousel.classList.remove("is-dragging");
      if (completed.horizontal && Math.abs(completed.dx) >= 48) {
        if (event?.cancelable) event.preventDefault();
        userPaused = true;
        show(nextHomepageSlideIndex(active, completed.dx < 0 ? 1 : -1, slides.length));
        suppressClick = true;
        window.setTimeout(() => { suppressClick = false; }, 350);
      }
      schedule();
    };
    carousel.addEventListener("pointerup", finishGesture, listenerOptions);
    carousel.addEventListener("pointercancel", finishGesture, listenerOptions);
    carousel.addEventListener("click", event => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClick = false;
    }, { ...listenerOptions, capture: true });

    const cleanup = () => {
      window.clearInterval(timer);
      listeners.abort();
      if (!reducedMotion.addEventListener) reducedMotion.removeListener?.(schedule);
    };
    window.addEventListener("pagehide", cleanup, { once: true });
    show(active);
    schedule();
  }

  initializeHomepageCarousel();
})();
