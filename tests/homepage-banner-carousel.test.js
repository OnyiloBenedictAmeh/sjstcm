import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  createHomepageBannerIndicator,
  createHomepageBannerSlide,
  fetchHomepageBanners,
  nextHomepageSlideIndex,
  normalizeHomepageBanners
} from "../public/js/homepage-banner-carousel.js";

class TestElement {
  constructor(tagName) {
    this.tagName = tagName;
    this.attributes = {};
    this.children = [];
    this.classes = new Set();
    this.classList = {
      add: value => this.classes.add(value),
      toggle: (value, enabled) => enabled ? this.classes.add(value) : this.classes.delete(value)
    };
    this.listeners = {};
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  append(...children) { this.children.push(...children); }
  addEventListener(name, callback) { this.listeners[name] = callback; }
}
const testDocument = { createElement: tagName => new TestElement(tagName) };
const good = overrides => ({
  id: "banner-1",
  imageUrl: "/uploads/content/banner.jpg",
  imageAlt: "Students in a workshop",
  heading: "Welcome",
  description: "Learn with purpose.",
  buttonText: "Admissions",
  buttonUrl: "/admissions.html",
  ...overrides
});

test("banner normalization keeps valid published content and handles optional fields", () => {
  const rows = normalizeHomepageBanners([
    good({ description: null, buttonText: "", buttonUrl: "/admissions.html" }),
    good({ heading: "  ", id: "invalid" }),
    good({ imageUrl: "javascript:alert(1)", id: "unsafe-image" }),
    null
  ], "https://school.example/");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].description, "");
  assert.equal(rows[0].buttonText, "");
  assert.equal(rows[0].buttonUrl, "");
});

test("banner action requires both a label and a safe HTTP(S) or root-relative URL", () => {
  const rows = normalizeHomepageBanners([
    good({ buttonText: "Read", buttonUrl: "javascript:alert(1)" }),
    good({ buttonText: "", buttonUrl: "https://school.example/admissions" }),
    good({ buttonText: "Read", buttonUrl: "//evil.example/path" }),
    good({ buttonText: "Read", buttonUrl: "https://school.example/admissions" })
  ], "https://school.example/");
  assert.deepEqual(rows.map(row => [row.buttonText, row.buttonUrl]), [
    ["", ""], ["", ""], ["", ""], ["Read", "https://school.example/admissions"]
  ]);
});

test("slide and indicator rendering uses text nodes and accessible labels", () => {
  const banner = normalizeHomepageBanners([good({
    heading: '<img src=x onerror="alert(1)">',
    description: "<script>not markup</script>"
  })])[0];
  const slide = createHomepageBannerSlide(banner, 0, 1, testDocument);
  const image = slide.children[0];
  const copy = slide.children[1];
  assert.equal(image.alt, "Students in a workshop");
  assert.equal(copy.children[0].textContent, '<img src=x onerror="alert(1)">');
  assert.equal(copy.children[1].textContent, "<script>not markup</script>");
  assert.equal(copy.children[2].children[0].textContent, "Admissions");
  assert.equal(copy.children[2].children[0].href, "/admissions.html");
  assert.equal(slide.innerHTML, undefined);
  const dot = createHomepageBannerIndicator(banner, 0, testDocument);
  assert.equal(dot.attributes["aria-pressed"], "true");
  assert.equal(dot.attributes["aria-label"], 'Show banner 1: <img src=x onerror="alert(1)">');

  image.listeners.error();
  assert.equal(image.classes.has("is-unavailable"), true);
  assert.equal(image.alt, "");
});

test("banner fetch uses the public endpoint, normalizes empty data, and surfaces API failures", async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url: String(url), options };
    return { ok: true, json: async () => [good()] };
  };
  const rows = await fetchHomepageBanners(fetchImpl, "https://school.example", "https://school.example");
  assert.equal(request.url, "https://school.example/api/homepage-banners");
  assert.equal(request.options.credentials, "include");
  assert.equal(request.options.cache, "no-store");
  assert.equal(rows[0].heading, "Welcome");
  assert.equal(rows[0].imageUrl, "https://school.example/uploads/content/banner.jpg");
  await fetchHomepageBanners(fetchImpl, "https://school.example", "https://school-pages.example");
  assert.equal(request.options.credentials, "omit");

  assert.deepEqual(await fetchHomepageBanners(async () => ({ ok: true, json: async () => [] }), "https://school.example", "https://school.example"), []);
  await assert.rejects(fetchHomepageBanners(async () => ({ ok: false, status: 503 }), "https://school.example", "https://school.example"), /returned 503/);
  await assert.rejects(fetchHomepageBanners(async () => ({ ok: true, json: async () => ({}) }), "https://school.example", "https://school.example"), /invalid data/);
});

test("previous and next navigation wraps safely across the slide list", () => {
  assert.equal(nextHomepageSlideIndex(0, -1, 3), 2);
  assert.equal(nextHomepageSlideIndex(2, 1, 3), 0);
  assert.equal(nextHomepageSlideIndex(0, 1, 0), 0);
});

test("homepage carousel retains the default hero, wires controls, and permits its public cross-origin API read", async () => {
  const [html, script, server] = await Promise.all([
    readFile(new URL("../public/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/js/home-hero.js", import.meta.url), "utf8"),
    readFile(new URL("../server/index.js", import.meta.url), "utf8")
  ]);
  assert.match(html, /id="home-hero-slide-default"/);
  assert.match(html, /hero-technical-workshop\.jpg/);
  assert.match(html, /data-hero-action="previous"/);
  assert.match(html, /data-hero-action="next"/);
  assert.match(html, /type="module" src="js\/home-hero\.js"/);
  assert.match(script, /fetchHomepageBanners\(window\.fetch\.bind\(window\), apiBase/);
  assert.match(script, /data-hero-action="pause"/);
  assert.match(script, /prefers-reduced-motion: reduce/);
  assert.match(script, /pointerdown/);
  assert.match(script, /listeners\.abort\(\)/);
  assert.match(script, /window\.setInterval\(\(\) => move\(1, false\), 6500\)/);
  assert.match(script, /if \(manual\) userPaused = true/);
  assert.match(script, /carousel\.dataset\.bannerSource = "fallback"/);
  assert.match(server, /\["\/api\/homepage-banners", "GET"\]/);
  assert.match(server, /https:\/\/onyilobenedictameh\.github\.io/);
});
