const DEFAULT_BASE_URL = "https://sjstcm.invalid/";

function safeWebUrl(value, baseUrl = DEFAULT_BASE_URL) {
  if (typeof value !== "string" || !value.trim() || value.length > 2048) return false;
  const candidate = value.trim();
  if (candidate.startsWith("/")) {
    if (candidate.startsWith("//") || candidate.includes("\\")) return false;
  } else if (!/^[a-z][a-z\d+.-]*:/i.test(candidate)) {
    return false;
  }
  try {
    return ["http:", "https:"].includes(new URL(candidate, baseUrl).protocol) &&
      (!candidate.startsWith("/") || new URL(candidate, baseUrl).origin === new URL(baseUrl).origin);
  } catch {
    return false;
  }
}

export function normalizeHomepageBanners(data, baseUrl = DEFAULT_BASE_URL) {
  if (!Array.isArray(data)) return [];
  return data.flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const heading = typeof item.heading === "string" ? item.heading.trim() : "";
    const imageAlt = typeof item.imageAlt === "string" ? item.imageAlt.trim() : "";
    const imageUrl = typeof item.imageUrl === "string" ? item.imageUrl.trim() : "";
    if (!heading || !imageAlt || !safeWebUrl(imageUrl, baseUrl)) return [];

    const buttonText = typeof item.buttonText === "string" ? item.buttonText.trim() : "";
    const buttonUrl = typeof item.buttonUrl === "string" ? item.buttonUrl.trim() : "";
    const hasButton = Boolean(buttonText && buttonUrl && safeWebUrl(buttonUrl, baseUrl));
    const absoluteImageUrl = new URL(imageUrl, baseUrl).href;
    return [{
      id: typeof item.id === "string" ? item.id : "",
      imageUrl: absoluteImageUrl,
      imageAlt,
      heading,
      description: typeof item.description === "string" ? item.description.trim() : "",
      buttonText: hasButton ? buttonText : "",
      buttonUrl: hasButton ? buttonUrl : ""
    }];
  });
}

export async function fetchHomepageBanners(fetchImpl, apiBase, pageOrigin) {
  const base = new URL(apiBase);
  const response = await fetchImpl(new URL("/api/homepage-banners", base), {
    credentials: base.origin === pageOrigin ? "include" : "omit",
    cache: "no-store"
  });
  if (!response.ok) throw new Error(`Homepage banners returned ${response.status}`);
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Homepage banners returned invalid data");
  return normalizeHomepageBanners(data, base.href);
}

export function nextHomepageSlideIndex(current, direction, count) {
  if (!Number.isInteger(count) || count < 1) return 0;
  return (current + direction + count) % count;
}

export function createHomepageBannerSlide(banner, index, count, doc = document) {
  const slide = doc.createElement("article");
  slide.className = `home-hero-slide${index === 0 ? " is-active" : ""}`;
  slide.id = `home-hero-slide-${index + 1}`;
  slide.setAttribute("role", "group");
  slide.setAttribute("aria-roledescription", "slide");
  slide.setAttribute("aria-label", `${index + 1} of ${count}`);
  slide.hidden = index !== 0;

  const image = doc.createElement("img");
  image.className = "home-hero-image";
  image.src = banner.imageUrl;
  image.alt = banner.imageAlt;
  image.width = 1600;
  image.height = 900;
  image.decoding = "async";
  image.loading = index === 0 ? "eager" : "lazy";
  image.addEventListener("error", () => {
    image.classList.add("is-unavailable");
    image.alt = "";
    image.setAttribute("aria-hidden", "true");
  }, { once: true });
  slide.append(image);

  const copy = doc.createElement("div");
  copy.className = "home-hero-copy";
  const heading = doc.createElement("h1");
  heading.textContent = banner.heading;
  copy.append(heading);

  if (banner.description) {
    const description = doc.createElement("p");
    description.textContent = banner.description;
    copy.append(description);
  }
  if (banner.buttonText && banner.buttonUrl) {
    const actions = doc.createElement("div");
    actions.className = "actions";
    const link = doc.createElement("a");
    link.className = "button";
    link.href = banner.buttonUrl;
    link.textContent = banner.buttonText;
    actions.append(link);
    copy.append(actions);
  }
  slide.append(copy);
  return slide;
}

export function createHomepageBannerIndicator(banner, index, doc = document) {
  const button = doc.createElement("button");
  button.type = "button";
  button.setAttribute("aria-controls", `home-hero-slide-${index + 1}`);
  button.setAttribute("aria-label", `Show banner ${index + 1}: ${banner.heading}`);
  button.setAttribute("aria-pressed", String(index === 0));
  if (index === 0) button.classList.add("is-active");
  return button;
}
