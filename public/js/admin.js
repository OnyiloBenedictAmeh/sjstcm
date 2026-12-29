// ============================================================
// SCHOOL DIGITAL PLATFORM
// ADMIN DASHBOARD
// ============================================================

"use strict";

import { sessionCountdown, sameDraft, shouldWarnBeforeNavigation, shouldPreserveScoreEntryOn401, createSingleFlight } from "./session-safety.js";
import { requestFailure } from "./request-failure.js";


// ============================================================
// HELPERS
// ============================================================

const $ = selector => document.querySelector(selector);

const $$ = selector => [
  ...document.querySelectorAll(selector)
];

function disableUnavailableImageUploads(root = document) {
  const inputs = [];
  if (root.matches?.('input[type="file"][accept*="image"]')) inputs.push(root);
  inputs.push(...(root.querySelectorAll?.('input[type="file"][accept*="image"]') || []));
  for (const input of inputs) {
    if (input.dataset.imageUploadUnavailable === "true") continue;
    input.dataset.imageUploadUnavailable = "true";
    input.disabled = true;
    input.title = "Image uploads are temporarily unavailable.";
    const note = document.createElement("small");
    note.className = "help-text image-upload-unavailable";
    note.setAttribute("role", "status");
    note.textContent = "Image uploads are temporarily unavailable. Existing images and image URLs are unchanged.";
    input.insertAdjacentElement("afterend", note);
  }
}

disableUnavailableImageUploads();
if (typeof MutationObserver === "function") {
  const imageUploadObserver = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE) disableUnavailableImageUploads(node);
    }
  });
  imageUploadObserver.observe(document.documentElement, { childList: true, subtree: true });
}


function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


function formatDate(value) {

  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return escapeHTML(value);
  }

  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}


function formatDateTime(value) {

  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return escapeHTML(value);
  }

  return date.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}


function studentFullName(student) {

  return [
    student?.firstName,
    student?.middleName,
    student?.lastName
  ]
    .filter(Boolean)
    .join(" ")
    .trim();
}


function showToast(message, type = "success") {

  const toast =
    $("#toast") ||
    $("#admin-toast");

  if (!toast) return;

  toast.textContent = message;

  toast.className =
    `toast show ${type}`;

  clearTimeout(showToast.timer);

  showToast.timer =
    setTimeout(() => {
      toast.className = "toast";
    }, 3500);
}


function setMessage(
  selector,
  message,
  type = ""
) {

  const element = $(selector);

  if (!element) return;

  element.textContent = message;

  element.className =
    `form-status ${type}`;
}


function setElementText(selector, value, type = "") {

  const element = $(selector);

  if (!element) return;

  element.textContent = value;
  if (element.classList.contains("form-status")) element.className = `form-status ${type}`;
}


function setHTML(selector, html) {

  const element = $(selector);

  if (!element) return;

  element.innerHTML = html;
}


// ============================================================
// API
// ============================================================

async function api(url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const config = {
    credentials: "include",
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {})
    }
  };

  let response;
  try {
    response = await fetch(url, config);
  } catch (cause) {
    throw requestFailure({ method, cause });
  }

  let data = {};
  let parseError = null;
  try {
    const text = await response.text();
    if (text) data = JSON.parse(text);
  } catch (error) { parseError = error; }

  if (response.status === 401) {
    if (url === "/api/auth/renew" || shouldPreserveScoreEntryOn401(hasOpenScoreRoster())) {
      const error = new Error(url === "/api/auth/renew" ? "Your session has expired or was revoked. Sign in again to continue." : "Your session expired. Scores remain on this page; sign in again, then retry saving the draft.");
      error.code = "AUTH_EXPIRED";
      setExpiredSessionWarning(error.message);
      throw error;
    }
    const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    window.location.href = `/admin/login.html?returnTo=${encodeURIComponent(returnTo)}&notice=session-expired`;
    throw new Error("Authentication required");
  }
  if (response.status === 403) {
    if (data.code === "PASSWORD_CHANGE_REQUIRED") {
      window.location.replace("/account/change-password.html");
      throw new Error("Change your temporary password to continue.");
    }
    showLockedDoor();
    throw new Error("You do not have permission to perform this action.");
  }
  if (!response.ok) {
    throw requestFailure({ method, status: response.status, data });
  }
  if (parseError) {
    throw requestFailure({ method, status: response.status, unreadableSuccess: true });
  }
  return data;
}

let studentCreateAttempt = null;
function getStudentCreateAttempt() {
  if (!studentCreateAttempt) {
    let storage = null;
    try { storage = localStorage; } catch {}
    studentCreateAttempt = window.StudentCreateAttempt.create({ storage, actorId: currentUser?.id, createKey: () => crypto.randomUUID() });
  }
  return studentCreateAttempt;
}

const permittedAreaDefinitions = [
  { keys: ["STUDENTS_VIEW", "STUDENTS_MANAGE"], title: "Students", icon: "👨‍🎓", section: "students" },
  { keys: ["STAFF_VIEW", "STAFF_MANAGE"], title: "Staff", icon: "🪪", section: "staff" },
  { keys: ["ACADEMICS_VIEW", "ACADEMICS_MANAGE", "RESULTS_REVIEW"], title: "Academic Records", icon: "📚", section: "academics" },
  { keys: ["ALUMNI_VIEW", "ALUMNI_VERIFY", "ALUMNI_MANAGE"], title: "Alumni", icon: "📖", section: "alumni" },
  { keys: ["CONTENT_VIEW", "CONTENT_MANAGE"], title: "News and Content", icon: "📰", section: "news" },
  { keys: ["CONTENT_MANAGE"], title: "Homepage Banners", icon: "\u{1F5BC}\uFE0F", section: "homepage-banners" },
  { keys: ["EVENTS_MANAGE"], title: "Events", icon: "📅", section: "events" },
  { keys: ["GALLERY_MANAGE"], title: "Gallery", icon: "📸", section: "gallery" },
  { keys: ["SYSTEM_MANAGE"], title: "System Access", icon: "⚙️", section: null }
];

function renderPermittedAreas() {
  const container = $("#permitted-areas-list");
  if (!container || !currentUser) return;

  const permissions = new Set(currentUser.permissions || []);
  const areas = permittedAreaDefinitions.filter(area =>
    area.keys.some(key => permissions.has(key))
  );

  if (!areas.length) {
    container.innerHTML = '<p class="permitted-areas-empty">No additional areas are assigned to your account.</p>';
    return;
  }

  container.innerHTML = areas.map(area => `
    <button class="permitted-area-card" type="button" ${area.section ? `data-permitted-section="${area.section}"` : "disabled"}>
      <span aria-hidden="true">${area.icon}</span>
      <strong>${escapeHTML(area.title)}</strong>
      <span class="permitted-area-open">${area.section ? "Open area →" : "Available"}</span>
    </button>
  `).join("");

  container.querySelectorAll("[data-permitted-section]").forEach(button => {
    button.addEventListener("click", () => openSection(button.dataset.permittedSection));
  });
}

function showLockedDoor() {
  if (document.querySelector("#locked-door")) return;

  const door = document.createElement("div");
  door.id = "locked-door";
  door.className = "locked-door-backdrop";
  door.innerHTML = `
    <section class="locked-door-card" role="dialog" aria-modal="true" aria-labelledby="locked-door-title">
      <div class="locked-door-icon" aria-hidden="true">🚪 🔒</div>
      <h2 id="locked-door-title">This door is locked</h2>
      <p>You don’t currently have access to this area of the portal.</p>
      <div class="locked-door-actions">
        <button class="button" type="button" data-door-areas>Take Me to My Permitted Areas</button>
        <button class="button secondary" type="button" data-door-dashboard>Return to Dashboard</button>
      </div>
    </section>`;
  document.body.append(door);

  door.querySelector("[data-door-areas]").addEventListener("click", () => {
    door.remove();
    openSection("overview");
    $("#permitted-areas")?.scrollIntoView({ behavior: "smooth", block: "start" });
    $("#permitted-areas-list")?.querySelector("button")?.focus({ preventScroll: true });
  });
  door.querySelector("[data-door-dashboard]").addEventListener("click", () => {
    door.remove();
    openSection("overview");
  });
  door.addEventListener("click", event => {
    if (event.target === door) door.remove();
  });
}


// ============================================================
// CURRENT USER
// ============================================================

let currentUser = null;
let sessionExpiresAt = null;
let sessionExpiryTimer = null;

function hasOpenScoreRoster() { return Boolean(document.querySelector("#teacher-roster tr[data-enrollment]")); }
function teacherDraftIsDirty() {
  const host = document.querySelector("#teacher-roster tr[data-enrollment]");
  return Boolean(host && resultState.draftSavedSignature != null && shouldWarnBeforeNavigation(JSON.parse(resultState.draftSavedSignature), teacherEntries()));
}

function setExpiredSessionWarning(message) {
  const banner = $("#session-expiry-warning");
  if (!banner) return;
  banner.hidden = false;
  $("#session-expiry-title").textContent = "Your session has expired";
  $("#session-expiry-message").textContent = message || "Sign in again to continue. Unsaved score changes are still on this page.";
  $("#session-continue").hidden = true;
  $("#session-reauth").hidden = false;
  const returnTo = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  $("#session-reauth").href = `/admin/login.html?returnTo=${encodeURIComponent(returnTo)}&notice=session-expired`;
}

function updateSessionWarning() {
  const banner = $("#session-expiry-warning");
  if (!banner || !sessionExpiresAt) return;
  const countdown = sessionCountdown(sessionExpiresAt);
  if (countdown.expired) return setExpiredSessionWarning("Your session has expired. Sign in again to continue; score changes on this page are retained and can be saved after sign-in.");
  if (!countdown.warning) { banner.hidden = true; return; }
  banner.hidden = false;
  $("#session-expiry-title").textContent = "Your session is nearing expiry";
  $("#session-expiry-message").textContent = `Automatic sign-out in ${countdown.label}.`;
  $("#session-continue").hidden = false;
  $("#session-reauth").hidden = true;
}

function startSessionWarning(expiresAt) {
  sessionExpiresAt = Number(expiresAt) || null;
  clearInterval(sessionExpiryTimer);
  updateSessionWarning();
  sessionExpiryTimer = setInterval(updateSessionWarning, 1000);
}

$("#session-continue")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const renewed = await api("/api/auth/renew", { method: "POST", body: "{}" });
    startSessionWarning(renewed.sessionExpiresAt);
  } catch (error) {
    setExpiredSessionWarning(error.message);
  } finally { button.disabled = false; }
});

window.addEventListener("beforeunload", event => {
  if (!teacherDraftIsDirty()) return;
  event.preventDefault();
  event.returnValue = "";
});


async function loadCurrentUser() {

  currentUser =
    await api("/api/auth/me");
  startSessionWarning(currentUser.sessionExpiresAt);

  if (currentUser.mustChangePassword) {
    window.location.replace("/account/change-password.html");
    return;
  }

  if ($("#create-alumni")) $("#create-alumni").hidden = !alumniCan("ALUMNI_MANAGE");
  if ($("#create-class-set")) $("#create-class-set").hidden = !alumniCan("ALUMNI_MANAGE");
  const requestNav = document.querySelector('[data-section="requests"]');
  if (requestNav) requestNav.hidden = !alumniCan("ALUMNI_VERIFY");
  if ($("#section-requests")) $("#section-requests").hidden = !alumniCan("ALUMNI_VERIFY");
  if ($("#section-alumni")) $("#section-alumni").hidden = !alumniCan("ALUMNI_VIEW");

  const canStudentsView = alumniCan("STUDENTS_VIEW") || alumniCan("STUDENTS_MANAGE");
  const canStudentsManage = alumniCan("STUDENTS_MANAGE");
  const canStaffView = alumniCan("STAFF_VIEW") || alumniCan("STAFF_MANAGE");
  const canStaffManage = alumniCan("STAFF_MANAGE");
  const canAcademicsView = alumniCan("ACADEMICS_VIEW") || alumniCan("ACADEMICS_MANAGE");
  const canAcademicsManage = alumniCan("ACADEMICS_MANAGE");
  const canResultsManage = alumniCan("ACADEMICS_MANAGE");
  const canResultsReview = alumniCan("RESULTS_REVIEW");
  const canResultsEntry = currentUser.role === "ADMIN" || (currentUser.role === "STAFF" && alumniCan("RESULTS_ENTRY"));
  const canResultPayments = currentUser.role === "ADMIN" || (currentUser.role === "STAFF" && alumniCan("BURSARY_PAYMENTS_MANAGE"));
  const canResultSettings = currentUser.role === "ADMIN" || (currentUser.role === "STAFF" && alumniCan("RESULT_CARD_SETTINGS_MANAGE"));
  const canPromotions = currentUser.role === "ADMIN";
  const canFormMaster = currentUser.role === "STAFF" && alumniCan("FORM_CLASS_MANAGE");
  if ($("#form-master-nav-item")) $("#form-master-nav-item").hidden = !canFormMaster;
  if ($("#section-form-master")) $("#section-form-master").hidden = !canFormMaster;
  if ($("#school-settings-nav-item")) $("#school-settings-nav-item").hidden = currentUser.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE");
  if ($("#section-settings")) $("#section-settings").hidden = currentUser.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE");
  if ($("#report-sheet-nav-item")) $("#report-sheet-nav-item").hidden = currentUser.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE");
  if ($("#section-report-sheet")) $("#section-report-sheet").hidden = currentUser.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE");
  if ($("#form-master-assignment-admin")) $("#form-master-assignment-admin").hidden = !canStudentsManage;
  if ($("#pending-student-registrations-admin")) $("#pending-student-registrations-admin").hidden = !canStudentsManage;
  const resultNav = $("#results-nav-item");
  if (resultNav) resultNav.hidden = !(canResultsManage || canResultsReview || canResultsEntry || canResultPayments || canResultSettings);
  if ($("#section-results")) $("#section-results").hidden = !(canResultsManage || canResultsReview || canResultsEntry || canResultPayments || canResultSettings || canPromotions);
  document.querySelectorAll('[data-result-tab="dashboard"],[data-result-tab="assignments"]').forEach(node => { node.hidden = !canResultsManage; });
  document.querySelectorAll('[data-result-tab="review"],[data-result-tab="broadsheet"]').forEach(node => { node.hidden = !canResultsReview; });
  document.querySelectorAll('[data-result-tab="workspace"]').forEach(node => { node.hidden = !canResultsEntry; });
  document.querySelectorAll('[data-result-tab="payments"]').forEach(node => { node.hidden = !(canResultPayments || canResultSettings); });
  document.querySelectorAll('[data-result-tab="promotions"]').forEach(node => { node.hidden = !canPromotions; });
  for (const [section, allowed] of [["students", canStudentsView], ["staff", canStaffView], ["academics", canAcademicsView]]) {
    const nav = document.querySelector('[data-section="' + section + '"]');
    const panel = document.getElementById("section-" + section);
    if (nav) nav.hidden = !allowed;
    if (panel) panel.hidden = !allowed;
    const quick = document.querySelector('[data-section-target="' + section + '"]');
    if (quick) quick.hidden = !allowed;
  }
  if ($("#add-student-button")) $("#add-student-button").hidden = !canStudentsManage;
  if ($("#student-bulk-account-panel")) $("#student-bulk-account-panel").hidden = !canStudentsManage;
  if ($("#add-staff-button")) $("#add-staff-button").hidden = !canStaffManage;
  if ($("#add-class-btn")) $("#add-class-btn").hidden = !canAcademicsManage;
  if ($("#edit-class-btn")) $("#edit-class-btn").hidden = !canAcademicsManage;
  if ($("#add-class-student-btn")) $("#add-class-student-btn").hidden = !canStudentsManage;
  if ($("#new-session-button")) $("#new-session-button").hidden = !canAcademicsManage;

  renderPermittedAreas();


  if (
    !["ADMIN", "STAFF"]
      .includes(currentUser.role)
  ) {

    window.location.href =
      "student/index.html";

    return;
  }


  const name =
    currentUser.student
      ? studentFullName(currentUser.student)

      : currentUser.alumni?.fullName || currentUser.staffProfile?.fullName

        || (currentUser.role === "ADMIN" ? "Administrator" : "School staff");


  const displayName =
    name || "Administrator";


  // ----------------------------------------------------------
  // SIDEBAR
  // ----------------------------------------------------------

  setElementText(
    "#sidebar-user-name",
    displayName
  );


  setElementText(
    "#sidebar-user-role",
    currentUser.role || "ADMIN"
  );


  // ----------------------------------------------------------
  // TOPBAR
  // ----------------------------------------------------------

  setElementText(
    "#topbar-user-name",
    displayName
  );


  setElementText(
    "#topbar-user-email",
    currentUser.email || "—"
  );


  // ----------------------------------------------------------
  // AVATARS
  // ----------------------------------------------------------

  const avatar =
    displayName
      .trim()
      .charAt(0)
      .toUpperCase() || "A";


  setElementText(
    "#sidebar-avatar",
    avatar
  );


  setElementText(
    "#topbar-avatar",
    avatar
  );


  // ----------------------------------------------------------
  // OVERVIEW ACCOUNT
  // ----------------------------------------------------------

  setElementText(
    "#account-name",
    displayName
  );


  setElementText(
    "#account-email",
    currentUser.email || "—"
  );


  setElementText(
    "#account-role",
    currentUser.role || "—"
  );
}


// ============================================================
// NAVIGATION
// ============================================================

const sectionInfo = {

  overview: {
    title: "Overview"
  },

  students: {
    title: "Students"
  },

  "form-master": {
    title: "Class Roster"
  },

  staff: {
    title: "Staff"
  },

  academics: {
    title: "Academics"
  },

  results: {
    title: "Results"
  },

  alumni: {
    title: "Alumni"
  },

  requests: {
    title: "Update Requests"
  },

  news: {
    title: "News"
  },

  "homepage-banners": {
    title: "Homepage Banners"
  },

  events: {
    title: "Events"
  },

  gallery: {
    title: "Gallery"
  },

  departments: {
    title: "Departments"
  },

  messages: {
    title: "Messages"
  },

  settings: {
    title: "School Settings"
  },

  "report-sheet": {
    title: "Report-Sheet Designer"
  }

};


function openSection(section) {

  if (!sectionInfo[section]) return;
  if (!closeStudentForm()) return;
  if (section === "settings" && (currentUser?.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE"))) { showLockedDoor(); return; }
  if (section === "report-sheet" && (currentUser?.role !== "ADMIN" || !alumniCan("SYSTEM_MANAGE"))) { showLockedDoor(); return; }

  if (section === "students" && !alumniCan("STUDENTS_VIEW") && !alumniCan("STUDENTS_MANAGE")) {
    showLockedDoor();
    return;
  }
  if (section === "form-master" && (currentUser?.role !== "STAFF" || !alumniCan("FORM_CLASS_MANAGE"))) { showLockedDoor(); return; }
  if (section === "staff" && !alumniCan("STAFF_VIEW") && !alumniCan("STAFF_MANAGE")) {
    showLockedDoor();
    return;
  }
  if (section === "academics" && !alumniCan("ACADEMICS_VIEW") && !alumniCan("ACADEMICS_MANAGE")) {
    showLockedDoor();
    return;
  }
  if (section === "results" && !alumniCan("ACADEMICS_MANAGE") && !alumniCan("RESULTS_REVIEW") && !(currentUser?.role === "STAFF" && (alumniCan("RESULTS_ENTRY") || alumniCan("BURSARY_PAYMENTS_MANAGE") || alumniCan("RESULT_CARD_SETTINGS_MANAGE")))) { showLockedDoor(); return; }
  if (section === "homepage-banners" && !canManageHomepageBanners()) { showLockedDoor(); return; }
  if (["news", "departments"].includes(section) && currentUser?.role !== "ADMIN" && !alumniCan("CONTENT_VIEW") && !alumniCan("CONTENT_MANAGE")) { showLockedDoor(); return; }
  if (section === "events" && currentUser?.role !== "ADMIN" && !alumniCan("EVENTS_MANAGE")) { showLockedDoor(); return; }
  if (section === "gallery" && currentUser?.role !== "ADMIN" && !alumniCan("GALLERY_MANAGE")) { showLockedDoor(); return; }


  $$(".admin-section")
    .forEach(item => {

      item.classList.toggle(
        "active",
        item.id ===
          `section-${section}`
      );

    });


  $$(".admin-nav-item")
    .forEach(item => {

      item.classList.toggle(
        "active",
        item.dataset.section === section
      );

    });


  setElementText(
    "#page-title",
    sectionInfo[section].title
  );


  $("#admin-sidebar")
    ?.classList.remove("open");


  $("#sidebar-overlay")
    ?.classList.remove("show");


  window.scrollTo({
    top: 0,
    behavior: "smooth"
  });
  if (!window.__adminRoutingFromHistory) {
    const url = new URL(window.location.href);
    url.hash = section;
    window.history.pushState({ adminSection: section }, "", url);
  }
}

window.addEventListener("popstate", () => {
  window.__adminRoutingFromHistory = true;
  openSection(location.hash.slice(1) || "overview");
  window.__adminRoutingFromHistory = false;
});


// ------------------------------------------------------------
// SIDEBAR NAVIGATION
// ------------------------------------------------------------

$$(".admin-nav-item")
  .forEach(button => {

    button.addEventListener(
      "click",
      () => {

        openSection(
          button.dataset.section
        );

      }
    );

  });


// ------------------------------------------------------------
// QUICK ACTIONS
// ------------------------------------------------------------

$$("[data-section-target]")
  .forEach(button => {

    button.addEventListener(
      "click",
      () => {

        openSection(
          button.dataset.sectionTarget
        );

      }
    );

  });


// ------------------------------------------------------------
// MOBILE MENU
// ------------------------------------------------------------

$("#mobile-menu-button")
  ?.addEventListener(
    "click",
    () => {

      $("#admin-sidebar")
        ?.classList.toggle("open");

      $("#sidebar-overlay")
        ?.classList.toggle("show");

    }
  );


$("#sidebar-overlay")
  ?.addEventListener(
    "click",
    () => {

      $("#admin-sidebar")
        ?.classList.remove("open");

      $("#sidebar-overlay")
        ?.classList.remove("show");

    }
  );


// ============================================================
// OVERVIEW
// ============================================================

function showRetryState(selector, message, loader) {
  setHTML(selector, '<div class="load-error"><p>' + escapeHTML(message) + '</p><button class="button secondary" type="button" data-retry-loader="' + escapeHTML(loader) + '">Retry</button></div>');
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-retry-loader]");
  if (!button) return;
  const loaders = { overview: loadOverview, students: () => loadStudents($("#student-search")?.value.trim() || "", studentPage), overviewStudents: loadOverviewStudents, academics: loadAcademics, classes: loadClasses };
  loaders[button.dataset.retryLoader]?.();
});

async function loadOverview() {

  try {

    const overview =
      await api("/api/admin/overview");


    const stats = [
      { label: "Total students", value: overview.students, icon: "bx bx-group" },
      { label: "Active students", value: overview.activeStudents, icon: "bx bx-user-check" },
      { label: "Currently enrolled", value: overview.currentlyEnrolled, icon: "bx bx-id-card" },
      { label: "Classes", value: overview.classes, icon: "bx bx-building" },
      { label: "Alumni", value: overview.alumni, icon: "bx bx-user-voice" },
      { label: "News articles (including drafts)", value: overview.news, icon: "bx bx-news" },
      { label: "Events (all dates)", value: overview.events, icon: "bx bx-calendar-event" },
      { label: "Unread messages", value: overview.unreadMessages, icon: "bx bx-envelope" },
      { label: "Pending requests", value: overview.pendingUpdateRequests, icon: "bx bx-time-five" }
    ].filter(item => item.value !== null && item.value !== undefined);


    setHTML(
      "#stats",
      stats.map(item => `

        <article class="stat-card">

          <div class="stat-icon">
            <i class="${item.icon}" aria-hidden="true"></i>
          </div>

          <div>

            <span>
              ${escapeHTML(item.label)}
            </span>

            <strong>
              ${Number(item.value || 0)}
            </strong>

          </div>

        </article>

      `).join("")
    );


    const sessions = overview.sessions || [];
    setHTML("#overview-sessions", sessions.length
      ? sessions.slice(0, 5).map(item => '<div class="compact-row"><span><strong>' + escapeHTML(item.name) + '</strong><small>' + (item.startDate ? formatDate(item.startDate) : "Dates not set") + (item.endDate ? " – " + formatDate(item.endDate) : "") + '</small></span><span class="status-badge ' + (item.isCurrent ? "active" : "") + '">' + (item.isCurrent ? "Current" : "Inactive") + '</span></div>').join("")
      : '<div class="empty-state">No academic sessions found.</div>');
    setHTML("#overview-classes", overview.classSummary?.length
      ? overview.classSummary.map(item => '<div class="compact-row"><span>' + escapeHTML(item.name) + (item.level ? '<small>' + escapeHTML(item.level) + '</small>' : "") + '</span><strong>' + Number(item._count?.enrollments || 0) + ' enrolled</strong></div>').join("")
      : overview.classes === null ? '<div class="empty-state">Academic summary is not available to this account.</div>' : '<div class="empty-state">No classes found.</div>');

    setElementText(
      "#request-count",
      Number(
        overview.pendingUpdateRequests || 0
      )
    );


    setElementText(
      "#message-count",
      Number(
        overview.unreadMessages || 0
      )
    );


  } catch (error) {

    console.error(
      "LOAD OVERVIEW ERROR:",
      error
    );

    showRetryState("#stats", error.message || "Dashboard statistics could not be loaded.", "overview");
    showRetryState("#overview-sessions", "Session summary could not be loaded.", "overview");
    showRetryState("#overview-classes", "Class summary could not be loaded.", "overview");
    throw error;

  }
}


// ============================================================
// STUDENTS
// ============================================================

let studentSearchTimer = null;
let studentPage = 1;

function showAccountCredentials(title, rows) {
  const modal = $("#account-credentials-modal"), host = $("#account-credentials-content");
  if (!modal || !host || !rows?.length) return;
  $("#account-credentials-title").textContent = title;
  host.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student / staff</th><th>Username</th><th>Temporary password</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHTML(row.name || row.studentId || title)}</td><td>${escapeHTML(row.username)}</td><td><code>${escapeHTML(row.password)}</code></td></tr>`).join("")}</tbody></table></div><p class="muted">Last login: not recorded by this system.</p>`;
  modal.classList.remove("hidden");
}

$("#account-credentials-modal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget || event.target.closest("[data-close-account-credentials]")) event.currentTarget.classList.add("hidden");
});
$("#print-account-credentials")?.addEventListener("click", () => {
  const popup = window.open("", "_blank");
  if (!popup) return showToast("Allow pop-ups to print the one-time credentials.", "error");
  const title = escapeHTML($("#account-credentials-title")?.textContent || "Portal credentials");
  const table = $("#account-credentials-content")?.querySelector("table")?.outerHTML || "";
  popup.document.write(`<!doctype html><html><head><title>${title}</title><style>body{font:14px Arial,sans-serif;padding:24px;color:#172c45}table{width:100%;border-collapse:collapse}th,td{border:1px solid #8795a6;padding:8px;text-align:left}h1{font-size:20px}code{font-size:16px}</style></head><body><h1>${title}</h1><p>Temporary credentials · require password change at first login</p>${table}</body></html>`);
  popup.document.close(); popup.focus(); popup.print();
});

async function changePortalAccount(profileType, profileId, action) {
  const base = profileType === "staff" ? `/api/admin/staff/${encodeURIComponent(profileId)}/account` : `/api/admin/students/${encodeURIComponent(profileId)}/account`;
  const result = await api(`${base}${action ? `/${action}` : ""}`, { method: "POST", body: "{}" });
  if (result.initialCredentials) showAccountCredentials("Temporary portal credentials", [{ name: result.name || result.studentId || profileType, ...result.initialCredentials }]);
  return result;
}


async function loadStudents(query = "", page = studentPage) {

  const table =
    $("#students-table-body");

  if (!table) return;


  table.innerHTML = `

    <tr>

      <td
        colspan="6"
        class="table-empty"
      >
        Loading students...
      </td>

    </tr>

  `;


  try {

    studentPage = Math.max(1, Number(page) || 1);
    const params = new URLSearchParams({ q: query, page: String(studentPage), pageSize: "50", sort: $("#student-sort-filter")?.value || "name" });
    const filters = { status: $("#student-status-filter")?.value, classId: $("#student-class-filter")?.value, sessionId: $("#student-session-filter")?.value, departmentId: $("#student-department-filter")?.value, arm: $("#student-arm-filter")?.value, enrollmentStatus: $("#student-enrollment-filter")?.value };
    Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
    const result = await api(`/api/admin/students?${params}`);
    const students = Array.isArray(result) ? result : (result.items || []);


    setElementText(
      "#student-count",
      `${Number(result.total ?? students.length)} student${
        Number(result.total ?? students.length) === 1
          ? ""
          : "s"
      }`
    );


    if (!students.length) {

      table.innerHTML = `

        <tr>

          <td
            colspan="9"
            class="table-empty"
          >
            No students found.
          </td>

        </tr>

      `;

      return;
    }


    let lastDepartmentGroup = "";
    table.innerHTML =
      students.map(student => {

        const enrollment = student.enrollments?.find(item => item.session?.isCurrent && item.status === "ENROLLED") || student.enrollments?.[0];


        const fullName =
          studentFullName(student);
        const technicalClass = /^TC[123]$/i.test(enrollment?.class?.name?.replace(/\s+/g, "") || "");
        const departmentName = enrollment?.departmentAssignments?.[0]?.department?.name || (technicalClass ? "Department Pending" : "—");
        const groupName = `${departmentName} · ${enrollment?.class?.name || "No class"}${enrollment?.arm ? ` · Arm ${enrollment.arm}` : ""}`;
        const groupHeader = $("#student-sort-filter")?.value === "department" && groupName !== lastDepartmentGroup ? `<tr class="student-department-group"><th colspan="9" scope="rowgroup">${escapeHTML(groupName)}</th></tr>` : "";
        if ($("#student-sort-filter")?.value === "department") lastDepartmentGroup = groupName;
        const portalAccount = student.user;
        const canManageStudents = currentUser?.role === "ADMIN" || alumniCan("STUDENTS_MANAGE");
        const canManageAccounts = currentUser?.role === "ADMIN" || alumniCan("STUDENTS_MANAGE");
        const accountActions = !canManageAccounts ? "" : !portalAccount
          ? `<button type="button" class="table-action" data-student-account-action="create" data-student-id="${escapeHTML(student.id)}">Create account</button>`
          : `<button type="button" class="table-action" data-student-account-action="reset-password" data-student-id="${escapeHTML(student.id)}">Reset password</button><button type="button" class="table-action" data-student-account-action="${portalAccount.isActive ? "deactivate" : "activate"}" data-student-id="${escapeHTML(student.id)}">${portalAccount.isActive ? "Deactivate" : "Activate"}</button>`;
        const accountStatus = portalAccount
          ? `<span class="status-badge ${portalAccount.isActive ? "active" : "inactive"}">${portalAccount.isActive ? "Active" : "Inactive"}</span><small>${escapeHTML(portalAccount.username || "Account created")}${portalAccount.mustChangePassword ? " · Password change required" : ""}</small>${accountActions}`
          : `<span class="muted">Not created</span>${accountActions}`;


        return groupHeader + `

          <tr>

            <td>

              <strong class="student-id">

                ${escapeHTML(
                  student.studentId
                )}

              </strong>

            </td>

            <td>

              <strong>

                ${escapeHTML(
                  fullName
                )}

              </strong>

            </td>

            <td>

              <span
                class="status-badge ${String(
                  student.status || ""
                ).toLowerCase()}"
              >

                ${escapeHTML(
                  student.status || "—"
                )}

              </span>

            </td>


            <td>

              ${escapeHTML(
                enrollment?.class?.name ||
                "—"
              )}

            </td>

            <td>${escapeHTML(enrollment?.arm ? `Arm ${enrollment.arm}` : "—")}</td>

            <td>${escapeHTML(departmentName)}</td>


            <td>

              ${escapeHTML(
                enrollment?.session?.name ||
                "—"
              )}

            </td>

            <td>${accountStatus}</td>

            <td>

              <button
                type="button"
                class="table-action"
                data-student-id="${escapeHTML(student.id)}"
                data-action="view-edit-student"
                aria-label="${canManageStudents ? "View or edit" : "View"} ${escapeHTML(fullName)} profile"
              >
                ${canManageStudents ? "View/Edit Student" : "View Student"}
              </button>

            </td>

          </tr>

        `;

      }).join("");


    table.querySelectorAll("[data-action='view-edit-student']").forEach(button => button.addEventListener("click", () => openAdminStudentProfile(button.dataset.studentId)));
    table.querySelectorAll("[data-student-account-action]").forEach(button => button.addEventListener("click", async () => {
      button.disabled = true;
      try { await changePortalAccount("student", button.dataset.studentId, button.dataset.studentAccountAction); showToast("Student portal account updated."); await loadStudents(query, studentPage); }
      catch (error) { button.disabled = false; showToast(error.message, "error"); }
    }));
    const pagination = $("#student-pagination");
    if (pagination) pagination.innerHTML = Number(result.pages || 1) > 1 ? `<button class="button secondary" type="button" data-page="${studentPage - 1}" ${studentPage <= 1 ? "disabled" : ""}>Previous</button><span>Page ${studentPage} of ${result.pages}</span><button class="button secondary" type="button" data-page="${studentPage + 1}" ${studentPage >= result.pages ? "disabled" : ""}>Next</button>` : "";
    pagination?.querySelectorAll("[data-page]").forEach(button => button.addEventListener("click", () => loadStudents(query, Number(button.dataset.page))));


  } catch (error) {

    table.innerHTML = `

      <tr>

        <td
          colspan="6"
          class="table-empty error-text"
        >

          ${escapeHTML(error.message)} <button type="button" class="button secondary" data-retry="students">Retry</button>

        </td>

      </tr>

    `;

  }
}


// ============================================================
// STUDENT FORM OPTIONS
// ============================================================

async function loadStudentFormOptions() {

  try {

    const { classes = [], sessions = [], departments = [] } = await api("/api/admin/students/enrollment-options");
    window.adminDepartments = departments;


    const classSelect =
      $("#new-student-class");


    const sessionSelect =
      $("#new-student-session");
    const departmentSelect = $("#new-student-department");


    if (classSelect) {

      classSelect.innerHTML = `

        <option value="">
          No class
        </option>

        ${classes.map(item => `

          <option
            value="${escapeHTML(item.id)}"
          >

            ${escapeHTML(item.name)}

          </option>

        `).join("")}

      `;

    }


    if (sessionSelect) {

      sessionSelect.innerHTML = `

        <option value="">
          No session
        </option>

        ${sessions.map(item => `

          <option
            value="${escapeHTML(item.id)}"
          >

            ${escapeHTML(item.name)}

          </option>

        `).join("")}

      `;

    }

    if (departmentSelect) departmentSelect.innerHTML = '<option value="">Choose a department</option>' + departments.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join("");
    const updateNewStudentDepartment = () => {
      const className = classSelect?.selectedOptions?.[0]?.textContent?.replace(/\s+/g, "") || "";
      const term = $("#new-student-department-term")?.value || "FIRST";
      const technical = /^TC[123]$/i.test(className);
      const pendingAllowed = /^TC1$/i.test(className) && term === "FIRST";
      const field = $("#new-student-department-field");
      if (field) field.hidden = !technical;
      const termField = $("#new-student-department-term-field");
      if (termField) termField.hidden = !technical;
      const armField = $("#new-student-arm-field");
      const armSelect = $("#new-student-arm");
      const armSupported = /^TC[12]$/i.test(className);
      if (armField) armField.hidden = !armSupported;
      if (armSelect) { armSelect.required = armSupported && !pendingAllowed; if (!armSupported) armSelect.value = ""; }
      if (departmentSelect) {
        departmentSelect.required = technical && !pendingAllowed;
        if (!technical) departmentSelect.value = "";
        departmentSelect.setCustomValidity("");
      }
    };
    classSelect?.addEventListener("change", updateNewStudentDepartment);
    $("#new-student-department-term")?.addEventListener("change", updateNewStudentDepartment);
    updateNewStudentDepartment();


    window.adminClasses =
      classes;

    window.adminSessions =
      sessions;

    const fill = (selector, rows, label) => { const select = $(selector); if (select) select.innerHTML = `<option value="">${label}</option>` + rows.map(row => `<option value="${escapeHTML(row.id)}">${escapeHTML(row.name)}</option>`).join(""); };
    fill("#student-class-filter", classes, "All classes");
    fill("#student-session-filter", sessions, "All sessions");
    fill("#student-department-filter", departments, "All departments");
    $("#student-department-filter")?.insertAdjacentHTML("beforeend", '<option value="pending">Department Pending (TC1 First Term)</option>');
    fill("#promotion-target-department", departments, "Carry existing assignment / choose when required");
    fill("#class-session-filter", sessions, "Current session");
    fill("#bulk-account-class", classes, "Choose a class");
    fill("#bulk-account-session", sessions, "Choose a session");
    if (currentUser?.role === "ADMIN") {
      $("#student-continuation-panel").hidden = false;
      await loadStudentContinuationOptions();
    }


  } catch (error) {

    console.error(
      "LOAD STUDENT OPTIONS ERROR:",
      error
    );

  }
}

async function loadStudentContinuationOptions() {
  const form = $("#student-continuation-form");
  if (!form) return;
  setMessage("#student-continuation-status", "Loading eligible JSS3 students and destination options…", "loading");
  try {
    const data = await api("/api/admin/student-continuations/options");
    const studentSelect = form.elements.studentId, sessionSelect = form.elements.sessionId, departmentSelect = form.elements.departmentId;
    studentSelect.innerHTML = '<option value="">Choose a JSS3 student</option>' + data.students.map(row => {
      const student = row.student, name = [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ");
      return `<option value="${escapeHTML(student.id)}">${escapeHTML(name)} · ${escapeHTML(student.studentId)} · ${escapeHTML(row.sourceSession.name)}</option>`;
    }).join("");
    sessionSelect.innerHTML = '<option value="">Choose a destination session</option>' + data.sessions.map(row => `<option value="${escapeHTML(row.id)}">${escapeHTML(row.name)}</option>`).join("");
    departmentSelect.innerHTML = '<option value="">Choose a department</option>' + data.departments.map(row => `<option value="${escapeHTML(row.id)}">${escapeHTML(row.name)}</option>`).join("");
    if (!data.students.length) setMessage("#student-continuation-status", "No eligible JSS3 students are available for continuation.", "info");
    else setMessage("#student-continuation-status", `${data.students.length} eligible JSS3 enrollment(s) loaded.`, "success");
  } catch (error) { setMessage("#student-continuation-status", error.message || "Unable to load continuation options.", "error"); }
}

$("#student-continuation-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  await window.AdminAction.run({
    lockElement: form,
    statusElement: $("#student-continuation-status"),
    actionName: "JSS3 to TC1 student continuation",
    operation: () => api("/api/admin/student-continuations", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }),
    successMessage: "Student continued into TC1; prior profile, account, enrollments and academic history were preserved.",
    onSuccess: result => setMessage("#student-continuation-status", `Continuation ${result.replay ? "already recorded" : "recorded"} for ${result.studentId}. TC1 First Term remains eligible for Department Pending registration.`, "success"),
    refresh: loadStudentContinuationOptions
  });
});

$("#bulk-provision-student-accounts")?.addEventListener("click", async event => {
  const button = event.currentTarget, classId = $("#bulk-account-class")?.value, sessionId = $("#bulk-account-session")?.value;
  if (!classId || !sessionId) return setMessage("#bulk-account-status", "Choose a class and session.", "error");
  button.disabled = true;
  try {
    const result = await api("/api/admin/students/accounts/provision-class", { method: "POST", body: JSON.stringify({ classId, sessionId }) });
    if (result.credentials?.length) showAccountCredentials(`Class portal credentials · ${result.credentials.length} account(s)`, result.credentials);
    setMessage("#bulk-account-status", `${result.credentials?.length || 0} account(s) created; ${result.alreadyHadAccount?.length || 0} student(s) already had accounts.`, "success");
    await loadStudents($("#student-search")?.value.trim() || "", studentPage);
  } catch (error) { setMessage("#bulk-account-status", error.message, "error"); }
  finally { button.disabled = false; }
});


// ============================================================
// ADD STUDENT MODAL
// ============================================================

function openStudentForm() {

  const modal =
    $("#add-student-modal");


  const form =
    $("#add-student-form");


  if (!modal || !form) return;


  form.reset();
  studentFormState?.markClean();


  setMessage(
    "#add-student-status",
    ""
  );


  const preview =
    $("#student-photo-preview");


  if (preview) {

    preview.innerHTML = `

      <span>📷</span>

      <small>
        No photograph selected
      </small>

    `;

  }


  modal.classList.remove("hidden");

  modal.hidden = false;
  modal.setAttribute("aria-hidden", "false");
  document.body.classList.add("admin-modal-open");
  form.querySelector("input:not([type=checkbox]), select, textarea")?.focus({ preventScroll: true });
}


function closeStudentForm() {

  const modal =
    $("#add-student-modal");


  if (!modal) return true;
  const form = $("#add-student-form");
  if (form?.dataset.submitting === "true") return false;
  if (studentFormState && !studentFormState.canClose(message => window.confirm(message))) return false;


  modal.classList.add("hidden");

  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("admin-modal-open");
  $("#add-student-button")?.focus({ preventScroll: true });
  return true;
}

const studentFormState = window.AdminUIWorkflows?.createStudentFormState($("#add-student-form"));


$("#add-student-button")
  ?.addEventListener(
    "click",
    openStudentForm
  );


$("#close-add-student")
  ?.addEventListener(
    "click",
    closeStudentForm
  );


$("#cancel-add-student")
  ?.addEventListener(
    "click",
    closeStudentForm
  );

$("#add-student-modal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget) closeStudentForm();
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !$("#add-student-modal")?.classList.contains("hidden")) closeStudentForm();
});


// ============================================================
// ADD STUDENT
// ============================================================

$("#add-student-form")
  ?.addEventListener(
    "submit",
    async event => {

      event.preventDefault();


      const form =
        event.currentTarget;
      if (form.dataset.submitting === "true") return;
      const addAnother = event.submitter?.value === "addAnother";
      const retainedClassId = form.elements.classId?.value || "";
      const retainedSessionId = form.elements.sessionId?.value || "";


      const formData =
        new FormData(form);


      if (!formData.get("classId")) {
        formData.delete("classId");
      }


      if (!formData.get("sessionId")) {
        formData.delete("sessionId");
      }


      let operationSucceeded = false;

      try {

        form.dataset.submitting = "true";
        form.querySelectorAll('[type="submit"]').forEach(button => { button.disabled = true; });

        setMessage(
          "#add-student-status",
          "Creating student..."
        );


        const requestKey = getStudentCreateAttempt().begin();
        const query = new URLSearchParams({ firstName: String(formData.get("firstName") || ""), middleName: String(formData.get("middleName") || ""), lastName: String(formData.get("lastName") || "") });
        const duplicateCheck = await api(`/api/admin/students/possible-duplicates?${query}`);
        if (duplicateCheck.matches?.length) {
          const detail = duplicateCheck.matches.map(match => {
            const admissions = match.admissions?.length ? match.admissions.map(row => `${row.className} · ${row.sessionName} (${row.status})`).join("; ") : "No enrollment recorded";
            const dob = match.dateOfBirth ? ` · Date of birth: ${formatDate(match.dateOfBirth)}` : "";
            return `${match.studentId} · ${match.fullName}${dob} · ${admissions}`;
          }).join("\n");
          const approved = window.confirm(`POSSIBLE DUPLICATE STUDENT\n\nAn existing profile has the same first, middle and last name (case and spacing ignored), across all classes and sessions:\n\n${detail}\n\nOnly proceed if this is a genuinely separate student. Continue to provide the required Admin reason?`);
          if (!approved) throw new Error("Student creation cancelled after possible-duplicate review.");
          const reason = window.prompt("Record why this is a separate student despite the exact name match (4–1000 characters):", "");
          if (!reason || reason.trim().length < 4 || reason.trim().length > 1000) throw new Error("A separate-student reason of 4–1000 characters is required.");
          formData.set("duplicateOverrideReason", reason.trim());
          formData.set("duplicateOverrideConfirmed", "true");
        }
        const result = await api("/api/admin/students", { method: "POST", headers: { "Idempotency-Key": requestKey }, body: formData });
        operationSucceeded = true;
        getStudentCreateAttempt().complete();
        if (result.initialCredentials) showAccountCredentials("New student portal credentials", [{ name: `${result.firstName || ""} ${result.lastName || ""}`.trim() || "Student", ...result.initialCredentials }]);


        setMessage("#add-student-status", `Student created successfully. Permanent Student ID: ${result.studentId}.`, "success");


        showToast(
          "Student created successfully."
        );


        form.reset();
        if (addAnother) {
          if (form.elements.classId) form.elements.classId.value = retainedClassId;
          if (form.elements.sessionId) form.elements.sessionId.value = retainedSessionId;
          form.elements.provisionPortalAccount.checked = true;
        }
        studentFormState?.markClean();


        const preview =
          $("#student-photo-preview");


        if (preview) {

          preview.innerHTML = `

            <span>📷</span>

            <small>
              No photograph selected
            </small>

          `;

        }


        if (!addAnother) closeStudentForm();


        await Promise.all([

          loadStudents(
            $("#student-search")
              ?.value
              ?.trim() || ""
          ),

          loadOverview(),

          loadClasses()

        ]);


      } catch (error) {
        if (operationSucceeded) {
          setMessage("#add-student-status", "Student was created successfully, but the dashboard refresh failed. Do not submit again; refresh the student list.", "success");
          showToast("Student was created. The dashboard needs refreshing.", "success");
          return;
        }
        setMessage(
          "#add-student-status",
          error.message,
          "error"
        );

      } finally {
        delete form.dataset.submitting;
        form.querySelectorAll('[type="submit"]').forEach(button => { button.disabled = false; });

      }

    }
  );


// ============================================================
// STUDENT PHOTO PREVIEW
// ============================================================

$("#student-photo")
  ?.addEventListener(
    "change",
    event => {

      const file =
        event.target.files?.[0];


      const preview =
        $("#student-photo-preview");


      if (!preview) return;


      if (!file) {

        preview.innerHTML = `

          <span>📷</span>

          <small>
            No photograph selected
          </small>

        `;

        return;
      }


      if (file.size > 4 * 1024 * 1024) {

        preview.innerHTML = `

          <span>⚠️</span>

          <small>
            Image is larger than 4 MiB
          </small>

        `;


        event.target.value = "";

        return;
      }


      if (
        ![
          "image/jpeg",
          "image/png",
          "image/webp"
        ].includes(file.type)
      ) {

        preview.innerHTML = `

          <span>⚠️</span>

          <small>
            Please select JPG, PNG or WebP
          </small>

        `;


        event.target.value = "";

        return;
      }


      const url =
        URL.createObjectURL(file);


      preview.innerHTML = `

        <img
          src="${url}"
          alt="Student photograph preview"
        >

        <small>
          ${escapeHTML(file.name)}
        </small>

      `;

    }
  );


// ============================================================
// STUDENT EDITOR
// ============================================================

function openStudentEditor(student) {

  const modal =
    $("#student-modal");


  if (!modal) {

    showToast(
      "Student editor is unavailable.",
      "error"
    );

    return;
  }


  // ----------------------------------------------------------
  // Populate edit modal
  // ----------------------------------------------------------

  setElementText(
    "#student-modal-title",
    "Edit student"
  );


  const fields = {

    "#student-id":
      student.id,

    "#student-student-id":
      student.studentId,

    "#student-first-name":
      student.firstName || "",

    "#student-middle-name":
      student.middleName || "",

    "#student-last-name":
      student.lastName || "",

    "#student-date-of-birth":
      student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().slice(0, 10) : "",

    "#student-email":
      student.email || "",

    "#student-phone":
      student.phone || "",

    "#student-gender":
      student.gender || "",

    "#student-address":
      student.address || "",

    "#student-guardian-name":
      student.guardianName || "",

    "#student-guardian-relationship":
      student.guardianRelationship || "",

    "#student-guardian-phone":
      student.guardianPhone || "",

    "#student-guardian-email":
      student.guardianEmail || "",

    "#student-guardian-address":
      student.guardianAddress || "",

    "#student-status":
      student.status || "ACTIVE",

  };

  const dateField = $("#student-date-of-birth");
  if (dateField) {
    const today = new Date();
    dateField.max = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  }


  Object.entries(fields)
    .forEach(([selector, value]) => {

      const element =
        $(selector);

      if (!element) return;

      element.value =
        value ?? "";

    });

  modal.dataset.originalPhotoUrl = student.photoUrl || "";
  const photoInput = $("#student-edit-photo");
  if (photoInput) photoInput.value = "";
  const photoPreview = $("#student-edit-photo-preview");
  if (photoPreview) photoPreview.innerHTML = student.photoUrl
    ? `<img src="${escapeHTML(student.photoUrl)}" alt="Current student photograph"><small>Current photograph</small>`
    : "<small>No photograph uploaded</small>";


  modal.classList.remove("hidden");

  modal.hidden = false;

  modal.dataset.studentId =
    student.id;
}

function validateStudentEditor(form) {
  const firstName = $("#student-first-name");
  const lastName = $("#student-last-name");
  const dateOfBirth = $("#student-date-of-birth");
  for (const field of [firstName, lastName, dateOfBirth]) field?.setCustomValidity("");

  if (!firstName?.value.trim()) firstName?.setCustomValidity("Enter the student's first name.");
  if (!lastName?.value.trim()) lastName?.setCustomValidity("Enter the student's last name.");
  if (dateOfBirth?.value && dateOfBirth.value > dateOfBirth.max) {
    dateOfBirth.setCustomValidity("Date of birth cannot be in the future.");
  }

  return form.reportValidity();
}

$("#student-first-name")?.addEventListener("input", event => event.currentTarget.setCustomValidity(""));
$("#student-last-name")?.addEventListener("input", event => event.currentTarget.setCustomValidity(""));
$("#student-date-of-birth")?.addEventListener("input", event => event.currentTarget.setCustomValidity(""));


function closeStudentEditor() {

  const modal =
    $("#student-modal");

  if (!modal) return;

  if (modal.dataset.photoPreviewUrl) URL.revokeObjectURL(modal.dataset.photoPreviewUrl);
  delete modal.dataset.photoPreviewUrl;
  const photoInput = $("#student-edit-photo");
  if (photoInput) photoInput.value = "";

  modal.classList.add("hidden");

  modal.hidden = true;
}

$("#student-edit-photo")?.addEventListener("change", event => {
  const modal = $("#student-modal");
  const preview = $("#student-edit-photo-preview");
  const file = event.currentTarget.files?.[0];
  if (!modal || !preview) return;
  if (modal.dataset.photoPreviewUrl) URL.revokeObjectURL(modal.dataset.photoPreviewUrl);
  delete modal.dataset.photoPreviewUrl;
  if (file) {
    const previewUrl = URL.createObjectURL(file);
    modal.dataset.photoPreviewUrl = previewUrl;
    preview.innerHTML = `<img src="${escapeHTML(previewUrl)}" alt="Selected student photograph"><small>${escapeHTML(file.name)}</small>`;
  } else {
    const original = modal.dataset.originalPhotoUrl;
    preview.innerHTML = original
      ? `<img src="${escapeHTML(original)}" alt="Current student photograph"><small>Current photograph</small>`
      : "<small>No photograph uploaded</small>";
  }
});


$("#close-student-modal")
  ?.addEventListener(
    "click",
    closeStudentEditor
  );


$("#cancel-student")
  ?.addEventListener(
    "click",
    closeStudentEditor
  );


// ============================================================
// UPDATE STUDENT
// ============================================================

$("#student-form")
  ?.addEventListener(
    "submit",
    async event => {

      event.preventDefault();


      const form =
        event.currentTarget;

      if (form.dataset.submitting === "true") return;


      const id =
        $("#student-id")?.value ||
        form.dataset.studentId;


      if (!id) {

        showToast(
          "Student ID is missing.",
          "error"
        );

        return;
      }

      if (!validateStudentEditor(form)) return;


      const data = {

        firstName:
          $("#student-first-name")
            ?.value
            ?.trim(),

        middleName:
          $("#student-middle-name")
            ?.value
            ?.trim() || null,

        lastName:
          $("#student-last-name")
            ?.value
            ?.trim(),

        dateOfBirth:
          $("#student-date-of-birth")
            ?.value || null,

        email:
          $("#student-email")
            ?.value
            ?.trim() || null,

        phone:
          $("#student-phone")
            ?.value
            ?.trim() || null,

        gender:
          $("#student-gender")
            ?.value
            ?.trim() || null,

        address:
          $("#student-address")
            ?.value
            ?.trim() || null,

        guardianName:
          $("#student-guardian-name")
            ?.value
            ?.trim() || null,

        guardianRelationship:
          $("#student-guardian-relationship")
            ?.value
            ?.trim() || null,

        guardianPhone:
          $("#student-guardian-phone")
            ?.value
            ?.trim() || null,

        guardianEmail:
          $("#student-guardian-email")
            ?.value
            ?.trim() || null,

        guardianAddress:
          $("#student-guardian-address")
            ?.value
            ?.trim() || null,

        status:
          $("#student-status")
            ?.value
            ?.trim()
            .toUpperCase(),

      };
      const photoFile = $("#student-edit-photo")?.files?.[0] || null;


      let studentSaved = false;

      try {

        form.dataset.submitting = "true";
        const submitButton = form.querySelector('[type="submit"]');
        if (submitButton) submitButton.disabled = true;

        setMessage(
          "#student-form-status",
          "Saving changes..."
        );


        await api(
          `/api/admin/students/${encodeURIComponent(id)}`,
          {
            method: "PUT",
            body:
              JSON.stringify(data)
          }
        );

        studentSaved = true;

        if (photoFile) {
          const photoData = new FormData();
          photoData.set("photo", photoFile);
          try {
            await api(`/api/admin/students/${encodeURIComponent(id)}/photo`, { method: "POST", body: photoData });
          } catch (error) {
            setMessage("#student-form-status", `Student details were saved, but the photograph was not updated: ${error.message}`, "error");
            return;
          }
        }


        setMessage(
          "#student-form-status",
          "Student updated successfully.",
          "success"
        );


        showToast(
          "Student updated successfully."
        );


        closeStudentEditor();


        await Promise.all([

          loadStudents(
            $("#student-search")
              ?.value
              ?.trim() || ""
          ),

          loadOverview(),

          refreshSelectedClass()

        ]);


      } catch (error) {
        if (studentSaved) {
          setMessage("#student-form-status", "Student details were saved, but the dashboard refresh failed. Do not submit the details again; refresh the student list.", "success");
          showToast("Student details were saved. The dashboard needs refreshing.", "success");
          return;
        }
        setMessage(
          "#student-form-status",
          error.message,
          "error"
        );

      } finally {
        delete form.dataset.submitting;
        const submitButton = form.querySelector('[type="submit"]');
        if (submitButton) submitButton.disabled = false;

      }

    }
  );


// ============================================================
// STUDENT SEARCH
// ============================================================

$("#student-search")
  ?.addEventListener(
    "input",
    event => {

      clearTimeout(
        studentSearchTimer
      );


      studentSearchTimer =
        setTimeout(
          () => {

            studentPage = 1;
            loadStudents(event.target.value.trim(), studentPage);

          },
          300
        );

    }
  );

["#student-status-filter", "#student-class-filter", "#student-session-filter", "#student-arm-filter", "#student-department-filter", "#student-sort-filter", "#student-enrollment-filter"].forEach(selector => $(selector)?.addEventListener("change", () => { studentPage = 1; loadStudents($("#student-search")?.value.trim() || "", studentPage); }));
$("#class-session-filter")?.addEventListener("change", () => loadClasses());
$("#refresh-classes")?.addEventListener("click", () => loadClasses().then(() => showToast("Classes refreshed.")).catch(error => showToast(error.message, "error")));
$("#students-table-body")?.addEventListener("click", event => { if (event.target.closest("[data-retry='students']")) loadStudents($("#student-search")?.value || "", studentPage); });
$("#classes-grid")?.addEventListener("click", event => { if (event.target.closest("[data-retry='classes']")) loadClasses(); });


// ============================================================
// ACADEMICS
// ============================================================

function sessionFormClose() { $("#session-form-panel")?.classList.add("hidden"); $("#session-form")?.reset(); $("#session-form")?.elements.namedItem("id") && ($("#session-form").elements.namedItem("id").value = ""); setMessage("#session-form-status", ""); }
function sessionFormOpen(item = null) {
  const form = $("#session-form"); if (!form) return;
  form.reset(); form.elements.namedItem("id").value = item?.id || ""; form.elements.namedItem("name").value = item?.name || "";
  form.elements.namedItem("startDate").value = item?.startDate ? new Date(item.startDate).toISOString().slice(0, 10) : "";
  form.elements.namedItem("endDate").value = item?.endDate ? new Date(item.endDate).toISOString().slice(0, 10) : "";
  form.elements.namedItem("isCurrent").checked = Boolean(item?.isCurrent); setElementText("#session-form-title", item ? "Edit academic session" : "Create academic session");
  $("#session-form-panel")?.classList.remove("hidden");
}
async function editSession(id) { try { sessionFormOpen(await api(`/api/admin/sessions/${encodeURIComponent(id)}`)); } catch (error) { showToast(error.message, "error"); } }
async function setCurrentSession(id) { try { await api(`/api/admin/sessions/${encodeURIComponent(id)}/current`, { method: "PATCH", body: "{}" }); showToast("Current session updated."); await Promise.all([loadAcademics(), loadClasses(), loadOverview()]); } catch (error) { showToast(error.message, "error"); } }
async function deleteSession(id) { if (!window.confirm("Delete this academic session? Sessions with history cannot be deleted.")) return; try { await api(`/api/admin/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }); showToast("Session deleted."); await Promise.all([loadAcademics(), loadClasses(), loadOverview()]); } catch (error) { showToast(error.message, "error"); } }

$("#new-session-button")?.addEventListener("click", () => sessionFormOpen());
$("#refresh-sessions")?.addEventListener("click", () => loadAcademics().then(() => showToast("Sessions refreshed.")).catch(error => showToast(error.message, "error")));
$("#close-session-form")?.addEventListener("click", sessionFormClose);
$("#cancel-session")?.addEventListener("click", sessionFormClose);
$("#session-form")?.addEventListener("submit", async event => {
  event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form)); data.isCurrent = form.elements.namedItem("isCurrent").checked;
  try { setMessage("#session-form-status", "Saving session…"); const id = data.id; delete data.id; await api(id ? `/api/admin/sessions/${encodeURIComponent(id)}` : "/api/admin/sessions", { method: id ? "PUT" : "POST", body: JSON.stringify(data) }); sessionFormClose(); showToast("Session saved."); await Promise.all([loadAcademics(), loadClasses(), loadOverview()]); }
  catch (error) { setMessage("#session-form-status", error.message, "error"); }
});

$("#student-profile-admin-modal")?.addEventListener("click", event => { if (event.target.id === "student-profile-admin-modal" || event.target.id === "close-student-profile-admin") $("#student-profile-admin-modal").classList.add("hidden"); });
$("#edit-student-from-profile")?.addEventListener("click", async event => {
  const button = event.currentTarget;
  const id = button.dataset.studentId;
  if (!id || button.disabled) return;
  button.disabled = true;
  try {
    const student = await api(`/api/admin/students/${encodeURIComponent(id)}`);
    $("#student-profile-admin-modal")?.classList.add("hidden");
    openStudentEditor(student);
  } catch (error) {
    showToast(error.message, "error");
  } finally {
    button.disabled = false;
  }
});
async function openAdminStudentProfile(id) {
  const modal = $("#student-profile-admin-modal"), content = $("#student-profile-admin-content"); if (!modal || !content) return;
  const editButton = $("#edit-student-from-profile");
  if (editButton) {
    editButton.hidden = !alumniCan("STUDENTS_MANAGE");
    editButton.dataset.studentId = id;
  }
  modal.classList.remove("hidden"); content.innerHTML = '<p class="loading-state">Loading student record…</p>';
  try {
    const student = await api(`/api/admin/students/${encodeURIComponent(id)}`); setElementText("#student-profile-admin-title", `${studentFullName(student)} · ${student.studentId}`);
    const opts = window.adminClasses || []; const sessions = window.adminSessions || []; const departments = window.adminDepartments || [];
    const enrollment = student.currentEnrollment;
    content.innerHTML = `<div class="student-profile-summary">${student.photoUrl ? `<img src="${escapeHTML(student.photoUrl)}" alt="Student photograph">` : ""}<div><p><strong>Status:</strong> ${escapeHTML(student.status)}</p><p><strong>Email:</strong> ${escapeHTML(student.email || "—")}</p><p><strong>Phone:</strong> ${escapeHTML(student.phone || "—")}</p><p><strong>Portal account:</strong> ${student.hasPortalAccount ? "Linked" : "Not linked"}</p><p><strong>Current enrollment:</strong> ${enrollment ? `${escapeHTML(enrollment.class.name)} · ${escapeHTML(enrollment.session.name)}${enrollment.arm ? ` · Arm ${escapeHTML(enrollment.arm)}` : ""}` : "None"}</p></div></div><h3>Enrollment history</h3>${student.enrollments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Session</th><th>Class</th><th>Arm</th><th>Department</th><th>Status</th><th></th></tr></thead><tbody>${student.enrollments.map(e => `<tr><td>${escapeHTML(e.session.name)}</td><td>${escapeHTML(e.class.name)}</td><td>${/^TC[12]$/i.test(e.class.name.replace(/\\s+/g, "")) ? `${alumniCan("STUDENTS_MANAGE") ? `<select data-enrollment-arm="${escapeHTML(e.id)}"><option value="">No arm</option><option value="A" ${e.arm === "A" ? "selected" : ""}>Arm A</option><option value="B" ${e.arm === "B" ? "selected" : ""}>Arm B</option></select><button class="button secondary" data-save-enrollment-arm="${escapeHTML(e.id)}" type="button">Save arm</button>` : escapeHTML(e.arm ? `Arm ${e.arm}` : "—")}` : "Merged / —"}</td><td>${escapeHTML(e.departmentAssignments?.[0]?.department?.name || "Department Pending")}</td><td>${escapeHTML(e.status)}${e.session.isCurrent && e.status === "ENROLLED" ? " · Current" : ""}</td><td>${alumniCan("STUDENTS_MANAGE") ? `<select data-enrollment-status="${escapeHTML(e.id)}">${["ENROLLED","PROMOTED","COMPLETED","WITHDRAWN"].map(s => `<option ${s === e.status ? "selected" : ""}>${s}</option>`).join("")}</select><button class="button secondary" data-save-enrollment="${escapeHTML(e.id)}">Save</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No enrollment history.</p>'}${alumniCan("STUDENTS_MANAGE") ? `<h3>Add enrollment</h3><form id="admin-enrollment-form" class="form-grid"><label>Class<select name="classId" required><option value="">Select class</option>${opts.map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("")}</select></label><label>Department<select name="departmentId"><option value="">Department Pending (TC1 First Term)</option>${departments.map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("")}</select></label><label>Session<select name="sessionId" required><option value="">Select session</option>${sessions.map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("")}</select></label><label>Status<select name="status">${["ENROLLED","PROMOTED","COMPLETED","WITHDRAWN"].map(x => `<option>${x}</option>`).join("")}</select></label><button class="button" type="submit">Add enrollment</button></form>${enrollment ? `<h3>Record transfer</h3><form id="admin-transfer-form" class="form-grid"><input type="hidden" name="enrollmentId" value="${escapeHTML(enrollment.id)}"><label>New class<select name="classId" required><option value="">Select class</option>${opts.map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("")}</select></label><label>New session<select name="sessionId" required><option value="">Select session</option>${sessions.filter(x => x.id !== enrollment.sessionId).map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("")}</select></label><button class="button secondary" type="submit">Record transfer</button></form>` : ""}` : ""}${student.academicRecords ? `<h3>Academic records</h3>${student.academicRecords.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Session</th><th>Subject</th><th>CA</th><th>Exam</th><th>Total</th><th>Grade</th></tr></thead><tbody>${student.academicRecords.map(r => `<tr><td>${escapeHTML(r.session.name)}</td><td>${escapeHTML(r.subject)}</td><td>${escapeHTML(r.caScore ?? "—")}</td><td>${escapeHTML(r.examScore ?? "—")}</td><td>${escapeHTML(r.totalScore ?? "—")}</td><td>${escapeHTML(r.grade ?? "—")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No academic records.</p>'} ` : ""}<p id="profile-operation-status" class="form-status" role="status"></p>`;
    const configureEnrollmentDepartment = form => {
      if (!form) return;
      const classSelect = form.elements.classId;
      const departmentSelect = form.elements.departmentId;
      if (!classSelect || !departmentSelect) return;
      let termSelect = form.elements.term;
      if (!termSelect && form.id === "admin-enrollment-form") {
        const label = document.createElement("label"); label.innerHTML = '<span>Department term</span><select name="term"><option value="FIRST">First term</option><option value="SECOND">Second term</option><option value="THIRD">Third term</option></select>';
        departmentSelect.closest("label")?.before(label); termSelect = form.elements.term;
      }
      const update = () => {
        const className = classSelect.selectedOptions?.[0]?.textContent?.replace(/\s+/g, "") || "";
        const technical = /^TC[123]$/i.test(className), term = termSelect?.value || "FIRST";
        const pendingAllowed = /^TC1$/i.test(className) && term === "FIRST" && form.id === "admin-enrollment-form";
        departmentSelect.closest("label").hidden = !technical;
        if (armSelect) { const supportsArm = /^TC[12]$/i.test(className); armSelect.closest("label").hidden = !supportsArm; armSelect.required = supportsArm; if (!supportsArm) armSelect.value = ""; }
        if (termSelect) termSelect.closest("label").hidden = !technical;
        departmentSelect.required = technical && !pendingAllowed;
        if (!technical) departmentSelect.value = "";
      };
      classSelect.addEventListener("change", update); termSelect?.addEventListener("change", update); update();
    };
    const fillDepartmentSelect = select => {
      if (!select) return;
      const selected = select.value;
      select.innerHTML = '<option value="">Choose a department</option>' + departments.map(row => `<option value="${escapeHTML(row.id)}">${escapeHTML(row.name)}</option>`).join("");
      select.value = selected;
    };
    fillDepartmentSelect(content.querySelector("#admin-enrollment-form [name=departmentId]"));
    configureEnrollmentDepartment(content.querySelector("#admin-enrollment-form"));
    const transferForm = content.querySelector("#admin-transfer-form");
    if (transferForm) {
      const departmentLabel = document.createElement("label"); departmentLabel.innerHTML = '<span>Technical College department</span><select name="departmentId"><option value="">Carry forward existing department</option></select>';
      transferForm.querySelector("[name=sessionId]")?.closest("label")?.before(departmentLabel);
      fillDepartmentSelect(departmentLabel.querySelector("select"));
      configureEnrollmentDepartment(transferForm);
    }
    student.enrollments.forEach((row, index) => {
      const tableRow = content.querySelectorAll(".data-table tbody tr")[index];
      const armCell = tableRow?.children[2];
      const cell = tableRow?.children[3];
      if (!cell || !armCell) return;
      const isTechnical = /^TC[123]$/i.test(row.class?.name?.replace(/\s+/g, "") || "");
      const supportsArm = /^TC[12]$/i.test(row.class?.name?.replace(/\s+/g, "") || "");
      if (supportsArm) {
        armCell.innerHTML = `<strong>${row.arm ? `Arm ${escapeHTML(row.arm)}` : "No arm assigned"}</strong>${(row.armAuditHistory || []).map(item => `<small>${escapeHTML(item.previousArm || "None")} → ${escapeHTML(item.newArm || "None")} · ${escapeHTML(item.reason)} · ${escapeHTML(formatDate(item.createdAt))}</small>`).join("")}`;
        if (alumniCan("STUDENTS_MANAGE")) {
          const editor = document.createElement("div"); editor.className = "enrollment-arm-editor";
          editor.innerHTML = `<select aria-label="Arm assignment"><option value="" ${row.arm == null ? "selected" : ""}>No arm</option><option value="A" ${row.arm === "A" ? "selected" : ""}>Arm A</option><option value="B" ${row.arm === "B" ? "selected" : ""}>Arm B</option></select><button class="button secondary" type="button">Change arm</button>`;
          armCell.append(editor);
          editor.querySelector("button").addEventListener("click", async event => {
            const reason = window.prompt("Reason for this arm assignment or change (required):");
            if (!reason || reason.trim().length < 4 || reason.trim().length > 1000) return;
            await window.AdminAction.run({ lockElement: event.currentTarget, statusElement: $("#profile-operation-status"), actionName: "enrollment arm assignment", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/enrollments/${encodeURIComponent(row.id)}/arm`, { method: "PATCH", body: JSON.stringify({ arm: editor.querySelector("select").value || null, reason: reason.trim() }) }), successMessage: "Enrollment arm saved and audited.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
          });
        }
      } else armCell.textContent = "Merged / —";
      const assignmentName = term => row.departmentAssignments?.find(item => item.term === term)?.department?.name || (isTechnical ? "Department Pending" : "—");
      cell.innerHTML = `<small>First: ${escapeHTML(assignmentName("FIRST"))}</small><small>Second: ${escapeHTML(assignmentName("SECOND"))}</small><small>Third: ${escapeHTML(assignmentName("THIRD"))}</small>`;
      if (!isTechnical || !alumniCan("STUDENTS_MANAGE")) return;
      const editor = document.createElement("div"); editor.className = "enrollment-department-editor";
      editor.innerHTML = '<select data-department-term aria-label="Department assignment term"><option value="FIRST">First term</option><option value="SECOND">Second term</option><option value="THIRD">Third term</option></select><select data-department-choice aria-label="Department"><option value="">Department Pending</option>' + departments.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join("") + '</select><button class="button secondary" type="button" data-save-department>Save department</button>';
      cell.append(editor);
      const termSelect = editor.querySelector("[data-department-term]"), departmentSelect = editor.querySelector("[data-department-choice]");
      const sync = () => { departmentSelect.value = row.departmentAssignments?.find(item => item.term === termSelect.value)?.departmentId || ""; };
      termSelect.addEventListener("change", sync); sync();
      editor.querySelector("[data-save-department]").addEventListener("click", async event => {
        const term = termSelect.value, departmentId = departmentSelect.value;
        const reason = window.prompt("Reason for this department assignment or change:", "Department assignment reviewed by Admin.");
        if (!reason || reason.trim().length < 4 || reason.trim().length > 1000) return;
        await window.AdminAction.run({ lockElement: event.currentTarget, statusElement: $("#profile-operation-status"), actionName: "enrollment department assignment", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/enrollments/${encodeURIComponent(row.id)}/department`, { method: "PATCH", body: JSON.stringify({ term, departmentId, reason: reason.trim() }) }), successMessage: "Department assignment saved.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
      });
    });
    if (student.status === "INACTIVE") content.querySelectorAll("#admin-enrollment-form,#admin-transfer-form,[data-save-enrollment],[data-save-department]").forEach(node => node.remove());
    if (student.archiveWorkflowReady && currentUser?.role === "ADMIN" && alumniCan("STUDENTS_MANAGE")) {
      const archiveBox = document.createElement("section"); archiveBox.className = "panel"; archiveBox.setAttribute("aria-label", "Duplicate profile archive");
      archiveBox.innerHTML = student.archive && !student.archive.restoredAt ? `<p><strong>Archived duplicate profile.</strong> Existing academic, enrollment, payment and account history remains linked.</p><button class="button secondary" type="button" data-restore-student-archive>Restore profile</button>` : `<p>Archive this profile only after confirming that it is a duplicate of the canonical profile. All existing linked records will remain attached.</p><button class="button secondary" type="button" data-archive-student-profile>Archive duplicate profile</button>`;
      const archiveAudit = document.createElement("div"); archiveAudit.className = "student-archive-audit"; archiveAudit.setAttribute("aria-label", "Duplicate archive audit history"); archiveBox.append(archiveAudit);
      try { const entries = await api(`/api/admin/students/${encodeURIComponent(id)}/archive/audit`); archiveAudit.innerHTML = entries.length ? `<h4>Archive audit history</h4>${entries.map(entry => `<p><strong>${escapeHTML(entry.action)}</strong> · ${escapeHTML(formatDate(entry.createdAt))} · Admin ${escapeHTML(entry.actorUserId)} · ${escapeHTML(entry.reason)}<br>Before: ${escapeHTML(JSON.stringify(entry.before))}<br>After: ${escapeHTML(JSON.stringify(entry.after))}</p>`).join("")}` : ""; } catch (error) { archiveAudit.textContent = error.message; }
      content.prepend(archiveBox);
      archiveBox.querySelector("[data-archive-student-profile]")?.addEventListener("click", async buttonEvent => {
        const canonicalPermanentId = window.prompt("Enter the canonical student's permanent ID:", "SJSTCM/0071"); if (!canonicalPermanentId) return;
        const reason = window.prompt("Reason for archiving this duplicate profile:", "School confirmed this profile is a duplicate of the canonical student record."); if (!reason || reason.trim().length < 4) return;
        if (!window.confirm(`Archive ${student.studentId} as a duplicate of ${canonicalPermanentId}? Existing records will stay linked and no scores will be moved.`)) return;
        await window.AdminAction.run({ lockElement: buttonEvent.currentTarget, statusElement: $("#profile-operation-status"), actionName: "duplicate student archival", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/archive`, { method: "POST", body: JSON.stringify({ canonicalPermanentId: canonicalPermanentId.trim(), reason: reason.trim(), confirm: true }) }), successMessage: "Duplicate profile archived; history preserved.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
      });
      archiveBox.querySelector("[data-restore-student-archive]")?.addEventListener("click", async buttonEvent => {
        const reason = window.prompt("Reason for reversing the archive:", "Archive reversal reviewed by Admin."); if (!reason || reason.trim().length < 4 || !window.confirm(`Restore ${student.studentId} and reactivate its profile state?`)) return;
        await window.AdminAction.run({ lockElement: buttonEvent.currentTarget, statusElement: $("#profile-operation-status"), actionName: "duplicate student archive reversal", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/archive/restore`, { method: "POST", body: JSON.stringify({ reason: reason.trim(), confirm: true }) }), successMessage: "Student profile restored.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
      });
    }
    $("#admin-enrollment-form")?.addEventListener("submit", async ev => {
      ev.preventDefault(); const form = ev.currentTarget;
      await window.AdminAction.run({ lockElement: form, statusElement: $("#profile-operation-status"), actionName: "student enrollment", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/enrollments`, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Enrollment added.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
    });
    $("#admin-transfer-form")?.addEventListener("submit", async ev => {
      ev.preventDefault(); const form = ev.currentTarget;
      await window.AdminAction.run({ lockElement: form, statusElement: $("#profile-operation-status"), actionName: "student class transfer", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/enrollments/transfer`, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Transfer recorded.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
    });
    content.querySelectorAll("[data-save-enrollment]").forEach(button => button.addEventListener("click", async () => {
      const enrollmentId = button.dataset.saveEnrollment;
      const status = content.querySelector(`[data-enrollment-status="${CSS.escape(enrollmentId)}"]`).value;
      await window.AdminAction.run({ lockElement: button, actionName: "enrollment status update", operation: () => api(`/api/admin/students/${encodeURIComponent(id)}/enrollments/${encodeURIComponent(enrollmentId)}/status`, { method: "PATCH", body: JSON.stringify({ status }) }), successMessage: "Enrollment status updated.", refresh: async () => { await openAdminStudentProfile(id); await loadStudents($("#student-search")?.value || "", studentPage); } });
    }));
  } catch (error) { content.innerHTML = `<div class="error-state">${escapeHTML(error.message)} <button class="button secondary" data-profile-retry="${escapeHTML(id)}">Retry</button></div>`; content.querySelector("[data-profile-retry]")?.addEventListener("click", () => openAdminStudentProfile(id)); }
}

async function loadAcademics() {

  try {

    const sessions =
      await api(
        "/api/admin/sessions"
      );


    const sessionsList =
      $("#sessions-list");


    if (sessionsList) {

      sessionsList.innerHTML =
        sessions.length

          ? sessions.map(item => `

              <div class="data-row">

                <div>

                  <strong>
                    ${escapeHTML(
                      item.name
                    )}
                  </strong>

                  <small>

                    ${
                      item.startDate
                        ? formatDate(
                            item.startDate
                          )
                        : "Start date not set"
                    }

                    —

                    ${
                      item.endDate
                        ? formatDate(
                            item.endDate
                          )
                        : "End date not set"
                    }

                  </small>

                </div>


                <span
                  class="status-badge ${
                    item.isCurrent
                      ? "active"
                      : ""
                  }"
                >

                  ${
                    item.isCurrent
                      ? "Current"
                      : "Past"
                  }

                </span>
                ${alumniCan("ACADEMICS_MANAGE") ? `<div class="session-row-actions"><button type="button" class="table-action" data-session-edit="${escapeHTML(item.id)}">Edit</button><button type="button" class="table-action" data-session-current="${escapeHTML(item.id)}" ${item.isCurrent ? "disabled" : ""}>Set current</button><button type="button" class="table-action danger" data-session-delete="${escapeHTML(item.id)}">Delete</button></div>` : ""}

              </div>

            `).join("")

          : `

              <div class="empty-state">
                No sessions found.
              </div>

            `;

    }


    setHTML(
      "#overview-sessions",
      sessions.length

        ? sessions
            .slice(0, 5)
            .map(item => `

              <div class="compact-row">

                <span>
                  ${escapeHTML(
                    item.name
                  )}
                </span>

                <strong>
                  ${
                    item.isCurrent
                      ? "Current"
                      : ""
                  }
                </strong>

              </div>

            `)
            .join("")

        : `

            <div class="empty-state">
              No sessions found.
            </div>

          `
    );


    window.adminSessions =
      sessions;
    $$(`[data-session-edit]`).forEach(button => button.addEventListener("click", () => editSession(button.dataset.sessionEdit)));
    $$(`[data-session-current]`).forEach(button => button.addEventListener("click", () => setCurrentSession(button.dataset.sessionCurrent)));
    $$(`[data-session-delete]`).forEach(button => button.addEventListener("click", () => deleteSession(button.dataset.sessionDelete)));


  } catch (error) {

    console.error(
      "LOAD ACADEMICS ERROR:",
      error
    );
    showRetryState("#sessions-list", error.message || "Unable to load sessions.", "academics");
    throw error;

  }

}


// ============================================================
// CLASSES
// ============================================================

async function loadClasses() {

  const container =
    $("#classes-grid");


  if (!container) return;


  try {

    const classes =
      await api(`/api/admin/classes${$("#class-session-filter")?.value ? `?sessionId=${encodeURIComponent($("#class-session-filter").value)}` : ""}`);


    window.adminClasses =
      classes;


    renderClasses(classes);


  } catch (error) {

    container.innerHTML = `

      <div class="empty">

        ${escapeHTML(error.message || "Unable to load classes.")} <button type="button" class="button secondary" data-retry="classes">Retry</button>

      </div>

    `;


    console.error(
      "LOAD CLASSES ERROR:",
      error
    );
    throw error;

  }
}


function renderClasses(classes) {

  const container =
    $("#classes-grid");


  if (!container) return;


  if (!classes.length) {

    container.innerHTML = `

      <div class="empty">

        No classes have been created yet.

      </div>

    `;

    return;
  }


  container.innerHTML =
    classes.map(cls => `

      <article class="class-card">


        <div class="class-card-photo">

          ${
            cls.classPhotoUrl

              ? `

                <img
                  src="${escapeHTML(
                    cls.classPhotoUrl
                  )}"
                  alt="${escapeHTML(
                    cls.name
                  )} class photo"
                  loading="lazy"
                >

              `

              : `

                <div
                  class="class-photo-placeholder"
                >

                  <span>📷</span>

                  <small>
                    No class photo
                  </small>

                </div>

              `
          }

        </div>


        <div class="class-card-body">


          <span class="eyebrow">

            ${escapeHTML(
              cls.level ||
              "CLASS"
            )}

          </span>


          <h3>

            ${escapeHTML(
              cls.name
            )}

          </h3>


          <p>

            ${
              cls.classTeacher

                ? `

                  Class Teacher:
                  ${escapeHTML(
                    cls.classTeacher
                  )}

                `

                : "Class teacher not assigned"
            }

          </p>


          ${
            cls.description

              ? `

                <p class="class-card-description">

                  ${escapeHTML(
                    cls.description
                  )}

                </p>

              `

              : ""
          }


          <div
            class="class-card-footer"
          >


            <strong>

              ${
                cls._count?.enrollments ||
                0
              }

              ${
                cls._count?.enrollments === 1
                  ? "Student"
                  : "Students"
              }

            </strong>


            <button
              type="button"
              class="button secondary"
              data-view-class="${escapeHTML(
                cls.id
              )}"
            >

              View Class →

            </button>


          </div>


        </div>


      </article>

    `).join("");


  $$("[data-view-class]")
    .forEach(button => {

      button.addEventListener(
        "click",
        () => {

          openClassDetail(
            button.dataset.viewClass
          );

        }
      );

    });

}


// ============================================================
// CLASS SEARCH
// ============================================================

$("#class-search")
  ?.addEventListener(
    "input",
    event => {

      const query =
        event.target.value
          .trim()
          .toLowerCase();


      const classes =
        window.adminClasses || [];


      const filtered =
        classes.filter(cls => {

          return [

            cls.name,

            cls.level,

            cls.classTeacher,

            cls.description

          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query);

        });


      renderClasses(filtered);

    }
  );


// ============================================================
// OPEN CLASS DETAIL
// ============================================================

async function openClassDetail(classId) {

  const panel =
    $("#class-detail-panel");


  const content =
    $("#class-detail-content");


  if (!panel || !content) return;


  panel.hidden = false;


  content.innerHTML = `

    <div class="empty">

      Loading class...

    </div>

  `;


  try {

    const cls =
      await api(
        `/api/admin/classes/${encodeURIComponent(
          classId
        )}`
      );


    window.selectedAdminClass =
      cls;


    renderClassDetail(cls);


    panel.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });


  } catch (error) {

    content.innerHTML = `

      <div class="empty">

        ${escapeHTML(
          error.message ||
          "Unable to load this class."
        )}

      </div>

    `;


    console.error(
      "CLASS DETAIL ERROR:",
      error
    );

  }

}


window.openClassDetail =
  openClassDetail;


// ============================================================
// CLOSE CLASS DETAIL
// ============================================================

$("#close-class-detail")
  ?.addEventListener(
    "click",
    () => {

      const panel =
        $("#class-detail-panel");


      if (!panel) return;


      panel.hidden = true;


      window.selectedAdminClass =
        null;


      $("#section-academics")
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start"
        });

    }
  );


// ============================================================
// RENDER CLASS DETAIL
// ============================================================

function renderClassDetail(cls) {

  const content =
    $("#class-detail-content");


  if (!content) return;


  const students =
    (cls.enrollments || [])
      .map(
        enrollment =>
          enrollment.student
      )
      .filter(Boolean);


  content.innerHTML = `

    <div class="class-almanac">


      <!-- ================================================
           CLASS COVER
      ================================================= -->

      <header class="class-cover">


        <div class="class-cover-image">

          ${
            cls.classPhotoUrl

              ? `

                <img
                  src="${escapeHTML(
                    cls.classPhotoUrl
                  )}"
                  alt="${escapeHTML(
                    cls.name
                  )} class photograph"
                >

              `

              : `

                <div
                  class="class-cover-placeholder"
                >

                  <span>📷</span>

                  <h3>
                    No Class Photograph
                  </h3>

                  <p>
                    Add the class group photograph
                    to create the class almanac cover.
                  </p>

                </div>

              `
          }

        </div>


        <div class="class-cover-info">


          <span class="eyebrow">

            ${escapeHTML(
              cls.level ||
              "ACADEMIC CLASS"
            )}

          </span>


          <h1>

            ${escapeHTML(
              cls.name
            )}

          </h1>


          ${
            cls.classTeacher

              ? `

                <p class="class-teacher">

                  Class Teacher:

                  <strong>

                    ${escapeHTML(
                      cls.classTeacher
                    )}

                  </strong>

                </p>

              `

              : ""
          }


          ${
            cls.description

              ? `

                <p class="class-description">

                  ${escapeHTML(
                    cls.description
                  )}

                </p>

              `

              : ""
          }


          <div class="class-stat">

            <strong>
              ${students.length}
            </strong>

            <span>
              Students
            </span>

          </div>


          <div class="class-photo-actions">


            <label class="button">

              📷

              ${
                cls.classPhotoUrl
                  ? " Change Class Photo"
                  : " Add Class Photo"
              }


              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                hidden
                data-class-photo-input
              >

            </label>


          </div>


          <p
            id="class-photo-status"
            class="form-status"
          ></p>


        </div>

      </header>



      <!-- ================================================
           STUDENTS
      ================================================= -->

      <section class="class-students">


        <div class="section-heading">


          <div>

            <span class="eyebrow">
              THE CLASS
            </span>

            <h2>
              Our Students
            </h2>

          </div>


          <span class="student-count">

            ${students.length}

            ${
              students.length === 1
                ? "student"
                : "students"
            }

          </span>


        </div>


        ${
          students.length

            ? `

              <div
                class="student-almanac-grid"
              >

                ${students
                  .map(
                    renderClassStudentCard
                  )
                  .join("")}

              </div>

            `

            : `

              <div class="empty">

                No students are enrolled
                in this class yet.

              </div>

            `
        }


      </section>


    </div>

  `;


  const photoInput =
    content.querySelector(
      "[data-class-photo-input]"
    );


  photoInput?.addEventListener(
    "change",
    event => {

      uploadClassPhoto(
        cls.id,
        event.target.files?.[0]
      );

    }
  );


  $$("[data-view-student]")
    .forEach(button => {

      button.addEventListener(
        "click",
        () => {

          viewStudentFromClass(
            button.dataset.viewStudent
          );

        }
      );

    });

}


// ============================================================
// CLASS STUDENT CARD
// ============================================================

function renderClassStudentCard(student) {

  const fullName =
    studentFullName(student);


  return `

    <article
      class="student-almanac-card"
    >


      <div class="student-photo">


        ${
          student.photoUrl

            ? `

              <img
                src="${escapeHTML(
                  student.photoUrl
                )}"
                alt="${escapeHTML(
                  fullName
                )}"
                loading="lazy"
              >

            `

            : `

              <div
                class="student-photo-placeholder"
              >

                <span>
                  👤
                </span>

              </div>

            `
        }


      </div>


      <div class="student-card-body">


        <span class="student-id">

          ${escapeHTML(
            student.studentId
          )}

        </span>


        <h3>

          ${escapeHTML(
            fullName
          )}

        </h3>


        <button
          type="button"
          class="button secondary"
          data-view-student="${escapeHTML(
            student.id
          )}"
        >

          View Profile →

        </button>


      </div>


    </article>

  `;
}


// ============================================================
// STUDENT PROFILE
// ============================================================

function viewStudentFromClass(
  studentId
) {

  const cls =
    window.selectedAdminClass;


  if (!cls?.enrollments) {

    showToast(
      "Student information is unavailable.",
      "error"
    );

    return;
  }


  const enrollment =
    cls.enrollments.find(
      item =>
        item.student?.id ===
        studentId
    );


  const student =
    enrollment?.student;


  if (!student) {

    showToast(
      "Student could not be found.",
      "error"
    );

    return;
  }


  const modal =
    $("#student-profile-modal");


  const content =
    $("#student-profile-content");


  if (!modal || !content) {

    showToast(
      "Student profile window is unavailable.",
      "error"
    );

    return;
  }


  const fullName =
    studentFullName(student);


  content.innerHTML = `

    <div
      class="student-profile-card"
    >


      <div
        class="student-profile-photo"
      >

        ${
          student.photoUrl

            ? `

              <img
                src="${escapeHTML(
                  student.photoUrl
                )}"
                alt="${escapeHTML(
                  fullName
                )}"
              >

            `

            : `

              <div
                class="student-profile-placeholder"
              >
                👤
              </div>

            `
        }

      </div>


      <div
        class="student-profile-info"
      >


        <span class="eyebrow">
          STUDENT PROFILE
        </span>


        <h2>
          ${escapeHTML(fullName)}
        </h2>


        <div
          class="student-profile-grid"
        >


          <div>

            <span>
              Student ID
            </span>

            <strong>
              ${escapeHTML(
                student.studentId
              )}
            </strong>

          </div>


          <div>

            <span>
              Class
            </span>

            <strong>
              ${escapeHTML(
                cls.name
              )}
            </strong>

          </div>


          <div>

            <span>
              Status
            </span>

            <strong>
              ${escapeHTML(
                student.status ||
                "—"
              )}
            </strong>

          </div>


          <div>

            <span>
              Gender
            </span>

            <strong>
              ${escapeHTML(
                student.gender ||
                "—"
              )}
            </strong>

          </div>


          <div>

            <span>
              Date of Birth
            </span>

            <strong>
              ${formatDate(
                student.dateOfBirth
              )}
            </strong>

          </div>


          <div>

            <span>
              Phone
            </span>

            <strong>
              ${escapeHTML(
                student.phone ||
                "—"
              )}
            </strong>

          </div>


          <div>

            <span>
              Email
            </span>

            <strong>
              ${escapeHTML(
                student.email ||
                "—"
              )}
            </strong>

          </div>


          <div>

            <span>
              Session
            </span>

            <strong>
              ${escapeHTML(
                enrollment.session?.name ||
                "—"
              )}
            </strong>

          </div>


          <div>

            <span>
              Address
            </span>

            <strong>
              ${escapeHTML(
                student.address ||
                "—"
              )}
            </strong>

          </div>


        </div>


      </div>


    </div>

  `;


  modal.hidden = false;

}


window.viewStudentFromClass =
  viewStudentFromClass;


// ============================================================
// CLOSE STUDENT PROFILE
// ============================================================

function closeStudentProfile() {

  const modal =
    $("#student-profile-modal");


  if (!modal) return;


  modal.hidden = true;

}


$("#student-profile-close")
  ?.addEventListener(
    "click",
    closeStudentProfile
  );


$("#student-profile-modal")
  ?.querySelector(
    ".student-profile-modal-backdrop"
  )
  ?.addEventListener(
    "click",
    closeStudentProfile
  );


document.addEventListener(
  "keydown",
  event => {

    if (
      event.key === "Escape"
    ) {

      closeStudentProfile();

      closeStudentEditor();

    }

  }
);


// ============================================================
// UPLOAD CLASS PHOTO
// ============================================================

async function uploadClassPhoto(
  classId,
  file
) {

  if (!file) return;


  const status =
    $("#class-photo-status");


  try {

    if (
      file.size >
      4 * 1024 * 1024
    ) {

      throw new Error(
        "Image must be 4 MiB or smaller."
      );

    }


    if (
      ![
        "image/jpeg",
        "image/png",
        "image/webp"
      ].includes(file.type)
    ) {

      throw new Error(
        "Please select a JPG, PNG or WebP image."
      );

    }


    if (status) {

      status.textContent =
        "Uploading class photograph…";

    }


    const formData =
      new FormData();


    formData.append(
      "photo",
      file
    );


    const response =
      await fetch(
        `/api/admin/classes/${encodeURIComponent(
          classId
        )}/photo`,
        {
          method: "POST",
          credentials: "include",
          body: formData
        }
      );


    let result = {};


    try {

      result =
        await response.json();

    } catch {

      result = {};

    }


    if (
      response.status === 401
    ) {

      window.location.href =
        "admin/login.html";

      return;
    }

    if (response.status === 403) {
      showLockedDoor();
      throw new Error("You do not have access to this area.");
    }


    if (!response.ok) {

      throw new Error(
        result.error ||
        "Upload failed"
      );

    }


    if (status) {

      status.textContent =
        "✓ Class photograph saved.";

    }


    window.selectedAdminClass =
      result;


    renderClassDetail(result);


    await loadClasses();


    showToast(
      "Class photograph saved."
    );


  } catch (error) {

    if (status) {

      status.textContent =
        error.message;

    }


    showToast(
      error.message,
      "error"
    );


    console.error(
      "UPLOAD CLASS PHOTO ERROR:",
      error
    );

  }

}


window.uploadClassPhoto =
  uploadClassPhoto;


// ============================================================
// REFRESH SELECTED CLASS
// ============================================================

async function refreshSelectedClass() {

  const cls =
    window.selectedAdminClass;


  if (!cls?.id) return;


  try {

    const updated =
      await api(
        `/api/admin/classes/${encodeURIComponent(
          cls.id
        )}`
      );


    window.selectedAdminClass =
      updated;


    renderClassDetail(
      updated
    );

  } catch (error) {

    console.error(
      "REFRESH SELECTED CLASS ERROR:",
      error
    );

  }

}


// ============================================================
// ADD STUDENT FROM CLASS
// ============================================================

$("#add-class-student-btn")
  ?.addEventListener(
    "click",
    () => {

      openStudentForm();


      const cls =
        window.selectedAdminClass;


      if (!cls) return;


      const classSelect =
        $("#new-student-class");


      if (classSelect) {

        classSelect.value =
          cls.id;

      }


      const currentSession =
        cls.enrollments
          ?.find(
            item =>
              item.session?.isCurrent
          )
          ?.session;


      if (currentSession) {

        const sessionSelect =
          $("#new-student-session");


        if (sessionSelect) {

          sessionSelect.value =
            currentSession.id;

        }

      }

    }
  );


// ============================================================
// ALUMNI
// ============================================================

function alumniCan(permission) {
  return currentUser?.role === "ADMIN" || currentUser?.permissions?.includes(permission);
}

let adminAlumni = [];
let adminClassSets = [];
let adminAlumniYears = [];
const alumniModal = $("#alumni-modal");

function renderAlumni() {
  const list = $("#alumni-list");
  if (!list) return;
  if (!adminAlumni.length) { list.innerHTML = '<p class="empty-state">No alumni records match these filters.</p>'; return; }
  list.innerHTML = `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Name</th><th>Alumni ID</th><th>School years</th><th>Class sets</th><th>Status</th><th>Visibility</th><th></th></tr></thead><tbody>${adminAlumni.map(a => `<tr><td><strong>${escapeHTML(a.fullName)}</strong><small>${escapeHTML(a.user?.email || "No portal account")}</small></td><td>${escapeHTML(a.alumniId)}</td><td>${escapeHTML(a.entryYear || "?")} – ${escapeHTML(a.exitYear || a.graduationYear || "?")}</td><td>${(a.classMemberships || []).map(m => escapeHTML(m.classSet.displayName)).join(", ") || "—"}</td><td><span class="status-badge ${escapeHTML(String(a.verificationStatus).toLowerCase())}">${escapeHTML(a.verificationStatus.replaceAll("_", " "))}</span></td><td>${a.isPublic ? "Public" : "Private"}</td><td><button class="button secondary alumni-open" data-id="${escapeHTML(a.id)}" type="button">Details</button></td></tr>`).join("")}</tbody></table></div>`;
}

async function loadAlumni() {
  const list = $("#alumni-list");
  if (list) list.innerHTML = '<div class="list-loading">Loading alumni records...</div>';
  const params = new URLSearchParams();
  const q = $("#alumni-search")?.value.trim();
  const status = $("#alumni-status-filter")?.value;
  const year = $("#alumni-year-filter")?.value;
  const classSetId = $("#alumni-class-filter")?.value;
  if (q) params.set("q", q);
  if (status) params.set("status", status);
  if (year) params.set("year", year);
  if (classSetId) params.set("classSetId", classSetId);
  try { adminAlumni = await api(`/api/admin/alumni?${params}`); renderAlumni(); }
  catch (e) { if (list) list.innerHTML = `<p class="empty-state error">${escapeHTML(e.message || "Unable to load alumni records.")}</p>`; }
}

function fillAlumniFilters() {
  const yearFilter = $("#alumni-year-filter"), classFilter = $("#alumni-class-filter");
  if (yearFilter) {
    const selected = yearFilter.value;
    const years = adminAlumniYears;
    yearFilter.innerHTML = '<option value="">All years</option>' + years.map(y => '<option value="' + y + '">' + y + '</option>').join("");
    yearFilter.value = years.includes(Number(selected)) ? selected : "";
  }
  if (classFilter) {
    const selected = classFilter.value;
    classFilter.innerHTML = '<option value="">All class sets</option>' + adminClassSets.map(s => `<option value="${escapeHTML(s.id)}">${escapeHTML(s.displayName)}</option>`).join("");
    classFilter.value = adminClassSets.some(s => s.id === selected) ? selected : "";
  }
}

async function loadAlumniYears() {
  try {
    const [sets, all] = await Promise.all([api("/api/admin/alumni/class-sets"), api("/api/admin/alumni")]);
    adminClassSets = sets;
    adminAlumniYears = [...new Set(all.map(a => a.exitYear || a.graduationYear).filter(Boolean))].sort((a,b) => b-a);
    fillAlumniFilters(); renderClassSets();
  }
  catch (e) { const box = $("#alumni-class-sets"); if (box) box.innerHTML = `<p class="empty-state error">${escapeHTML(e.message)}</p>`; }
}

function renderClassSets() {
  const box = $("#alumni-class-sets"); if (!box) return;
  if (!adminClassSets.length) { box.innerHTML = '<p class="empty-state">No class sets created yet.</p>'; return; }
  const canManage = alumniCan("ALUMNI_MANAGE");
  box.innerHTML = `<div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Class set</th><th>Years</th><th>Members</th><th>Public</th><th></th></tr></thead><tbody>${adminClassSets.map(s => `<tr><td>${escapeHTML(s.displayName)}</td><td>${escapeHTML(s.entryYear || "?")} – ${escapeHTML(s.exitYear || "?")}</td><td>${s._count?.members || 0}</td><td>${s.isPublic ? "Yes" : "No"}</td><td>${canManage ? `<button class="button secondary edit-class-set" data-id="${escapeHTML(s.id)}" type="button">Edit</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
}

function alumniDetailMarkup(a, creating = false) {
  const manage = alumniCan("ALUMNI_MANAGE"), verify = alumniCan("ALUMNI_VERIFY");
  return `<form class="admin-form alumni-edit-form" data-id="${escapeHTML(a?.id || "")}">
    <div class="form-grid"><label><span>Full name</span><input name="fullName" required maxlength="160" value="${escapeHTML(a?.fullName || "")}" ${manage ? "" : "disabled"}></label><label><span>Name while attending</span><input name="nameWhileAttending" value="${escapeHTML(a?.nameWhileAttending || "")}" ${manage ? "" : "disabled"}></label><label><span>Former name</span><input name="formerName" value="${escapeHTML(a?.formerName || "")}" ${manage ? "" : "disabled"}></label><label><span>Contact phone (private)</span><input name="phone" value="${escapeHTML(a?.phone || "")}" ${manage ? "" : "disabled"}></label><label><span>WhatsApp (private)</span><input name="whatsapp" value="${escapeHTML(a?.whatsapp || "")}" ${manage ? "" : "disabled"}></label><label><span>Entry year</span><input name="entryYear" type="number" min="1900" max="${new Date().getFullYear() + 1}" value="${escapeHTML(a?.entryYear || "")}" ${manage ? "" : "disabled"}></label><label><span>Exit year</span><input name="exitYear" type="number" min="1900" max="${new Date().getFullYear() + 1}" value="${escapeHTML(a?.exitYear || "")}" ${manage ? "" : "disabled"}></label><label><span>Class / set label</span><input name="graduationClass" value="${escapeHTML(a?.graduationClass || "")}" ${manage ? "" : "disabled"}></label><label><span>Occupation</span><input name="occupation" value="${escapeHTML(a?.occupation || "")}" ${manage ? "" : "disabled"}></label><label><span>Company</span><input name="company" value="${escapeHTML(a?.company || "")}" ${manage ? "" : "disabled"}></label><label><span>Location</span><input name="location" value="${escapeHTML(a?.location || "")}" ${manage ? "" : "disabled"}></label></div>
    <label><span>Biography</span><textarea name="bio" rows="3" ${manage ? "" : "disabled"}>${escapeHTML(a?.bio || "")}</textarea></label>
    <fieldset class="admin-form-grid"><legend>Public profile controls</legend>${[["isPublic","Publicly listed (turn off to archive from directory)"],["publicName","Show name"],["publicFormerName","Show former name"],["publicSchoolHistory","Show school history"],["publicOccupation","Show occupation"],["publicLocation","Show location"],["publicBiography","Show biography"],["publicMemories","Show memories"]].map(([k,label])=>`<label class="check-row"><input type="checkbox" name="${k}" ${a?.[k] ? "checked" : ""} ${manage ? "" : "disabled"}><span>${label}</span></label>`).join("")}</fieldset>
    ${manage ? `<button class="button" type="submit">${creating ? "Create record" : "Save changes"}</button>` : ""}
  </form>
  ${!creating ? `<section class="alumni-detail-section"><h3>Verification</h3><p>Status: <strong>${escapeHTML(a.verificationStatus)}</strong> · Registered ${formatDateTime(a.createdAt)}</p><div class="alumni-actions">${verify ? `<button type="button" class="button verify-alumni" data-status="VERIFIED" data-id="${escapeHTML(a.id)}">Verify</button><button type="button" class="button secondary verify-alumni" data-status="NEEDS_INFORMATION" data-id="${escapeHTML(a.id)}">Request information</button><button type="button" class="button danger verify-alumni" data-status="REJECTED" data-id="${escapeHTML(a.id)}">Reject</button>` : ""}</div><div class="review-history">${(a.reviews || []).map(r=>`<p><span class="status-badge">${escapeHTML(r.newStatus)}</span> · ${formatDateTime(r.createdAt)} · ${escapeHTML(r.reviewer?.email || "Reviewer")}${r.notes ? `<br>${escapeHTML(r.notes)}` : ""}</p>`).join("") || "No decisions recorded."}</div></section>
  <section class="alumni-detail-section"><h3>Student record link</h3><p>${a.student ? `${escapeHTML(studentFullName(a.student))} · ${escapeHTML(a.student.studentId)} · ${escapeHTML(a.student.status)}` : "No student record linked. Alumni records do not require a student link."}</p>${verify && !a.student ? `<form class="student-link-form" data-id="${escapeHTML(a.id)}"><label><span>Find student by name, email or ID</span><input name="q" minlength="2" required><button class="button secondary" type="submit">Search</button></label><div class="student-search-results"></div></form>` : ""}</section>
  <section class="alumni-detail-section"><h3>Class-set memberships</h3><ul>${(a.classMemberships || []).map(m=>`<li>${escapeHTML(m.classSet.displayName)} <span class="status-badge">${escapeHTML(m.status)}</span> ${verify && m.status !== "VERIFIED" && a.verificationStatus === "VERIFIED" ? `<button type="button" class="text-button verify-membership" data-id="${escapeHTML(a.id)}" data-set="${escapeHTML(m.classSetId)}">Verify membership</button>` : ""} ${manage ? `<button type="button" class="text-button remove-membership" data-id="${escapeHTML(a.id)}" data-set="${escapeHTML(m.classSetId)}">Remove</button>` : ""}</li>`).join("") || "<li>No class sets assigned.</li>"}</ul>${manage ? `<form class="membership-form" data-id="${escapeHTML(a.id)}"><label><span>Assign another set</span><select name="classSetId" required><option value="">Choose class set</option>${adminClassSets.map(s=>`<option value="${escapeHTML(s.id)}">${escapeHTML(s.displayName)}</option>`).join("")}</select></label><button class="button secondary" type="submit">Assign set</button></form>` : ""}</section>` : ""}`;
}

async function openAlumni(id = "") {
  const creating = !id;
  try {
    const a = creating ? null : await api(`/api/admin/alumni/${encodeURIComponent(id)}`);
    $("#alumni-modal-title").textContent = creating ? "Create alumni record" : a.fullName;
    $("#alumni-detail-content").innerHTML = alumniDetailMarkup(a, creating);
    alumniModal.classList.remove("hidden");
  } catch (e) { showToast(e.message || "Unable to open alumni record.", "error"); }
}

async function loadUpdateRequests() {
  const list = $("#requests-list"); if (!list) return;
  list.innerHTML = '<div class="list-loading">Loading update requests...</div>';
  try {
    const requests = await api("/api/admin/update-requests");
    setElementText("#request-count", requests.filter(r => r.status === "PENDING").length);
    if (!requests.length) { list.innerHTML = '<p class="empty-state">No profile update requests.</p>'; return; }
    list.innerHTML = requests.map(r => { const review = r.payload?._review; const payload = r.payload?.requestedChanges || (r.payload && typeof r.payload === "object" ? Object.fromEntries(Object.entries(r.payload).filter(([key]) => key !== "_review")) : r.payload); return `<article class="request-item"><div class="request-main"><div class="request-avatar">${escapeHTML((r.alumni?.fullName || "A").charAt(0))}</div><div><strong>${escapeHTML(r.alumni?.fullName || "Alumni")}</strong><small>${escapeHTML(r.alumni?.user?.email || "Account email unavailable")}</small><small>Submitted ${formatDateTime(r.createdAt)}</small></div></div><span class="status-badge ${String(r.status).toLowerCase()}">${escapeHTML(review?.decision || r.status)}</span><div class="request-payload"><strong>Requested changes</strong><pre>${escapeHTML(JSON.stringify(payload, null, 2))}</pre>${review?.notes ? `<p>Staff note: ${escapeHTML(review.notes)}</p>` : ""}</div>${r.status === "PENDING" && alumniCan("ALUMNI_VERIFY") ? `<div class="alumni-actions"><button class="button review-request" data-id="${escapeHTML(r.id)}" data-decision="APPROVED">Approve</button><button class="button secondary review-request" data-id="${escapeHTML(r.id)}" data-decision="NEEDS_INFORMATION">Request information</button><button class="button danger review-request" data-id="${escapeHTML(r.id)}" data-decision="REJECTED">Reject</button></div>` : ""}</article>`; }).join("");
  } catch (e) { list.innerHTML = `<p class="empty-state error">${escapeHTML(e.message || "Unable to load requests.")}</p>`; }
}


let alumniSearchTimer;
$("#alumni-search")?.addEventListener("input", () => { clearTimeout(alumniSearchTimer); alumniSearchTimer = setTimeout(loadAlumni, 250); });
$("#alumni-status-filter")?.addEventListener("change", loadAlumni);
$("#alumni-year-filter")?.addEventListener("change", loadAlumni);
$("#alumni-class-filter")?.addEventListener("change", loadAlumni);
$("#create-alumni")?.addEventListener("click", () => alumniCan("ALUMNI_MANAGE") && openAlumni());
$("#alumni-list")?.addEventListener("click", event => {
  const button = event.target.closest(".alumni-open"); if (button) openAlumni(button.dataset.id);
});
$("[data-close-alumni]")?.addEventListener("click", () => alumniModal.classList.add("hidden"));
alumniModal?.addEventListener("click", event => { if (event.target === alumniModal) alumniModal.classList.add("hidden"); });
$("#alumni-detail-content")?.addEventListener("submit", async event => {
  event.preventDefault(); const form = event.target;
  if (form.matches(".alumni-edit-form")) {
    const fd = new FormData(form), body = Object.fromEntries(fd.entries());
    for (const key of ["entryYear", "exitYear"]) body[key] = body[key] ? Number(body[key]) : null;
    for (const key of ["isPublic", "publicName", "publicFormerName", "publicSchoolHistory", "publicPhoto", "publicOccupation", "publicLocation", "publicBiography", "publicMemories"]) body[key] = fd.has(key);
    try { const id = form.dataset.id; const existing = adminAlumni.find(a => a.id === id); if (id && existing && existing.isPublic !== body.isPublic && !confirm(body.isPublic ? "Publish this profile? Only verified profiles with opted-in fields are shown." : "Remove this profile from the public alumni directory?")) return; const saved = await api(id ? `/api/admin/alumni/${encodeURIComponent(id)}` : "/api/admin/alumni", { method: id ? "PUT" : "POST", body: JSON.stringify(body) }); showToast(id ? "Alumni record updated." : "Alumni record created."); alumniModal.classList.add("hidden"); await loadAlumni(); if (saved.id) openAlumni(saved.id); }
    catch (e) { showToast(e.message || "Unable to save alumni record.", "error"); }
  } else if (form.matches(".student-link-form")) {
    const q = new FormData(form).get("q"); const box = form.querySelector(".student-search-results"); box.innerHTML = '<p>Searching student records…</p>';
    try { const rows = await api(`/api/admin/students/search?q=${encodeURIComponent(q)}`); box.innerHTML = rows.length ? rows.map(s => `<div class="student-match"><span><strong>${escapeHTML(studentFullName(s))}</strong><small>${escapeHTML(s.studentId)} · ${escapeHTML(s.email || "No email")} · ${escapeHTML(s.status)}</small></span><button type="button" class="button secondary choose-student" data-student="${escapeHTML(s.id)}" data-label="${escapeHTML(`${studentFullName(s)} (${s.studentId})`)}">Link</button></div>`).join("") : '<p class="empty-state">No matching student records.</p>'; }
    catch (e) { box.innerHTML = `<p class="empty-state error">${escapeHTML(e.message)}</p>`; }
  } else if (form.matches(".membership-form")) {
    const classSetId = new FormData(form).get("classSetId");
    try { await api(`/api/admin/alumni/${encodeURIComponent(form.dataset.id)}/class-sets`, { method: "POST", body: JSON.stringify({ classSetId }) }); showToast("Class set assigned."); await openAlumni(form.dataset.id); await loadAlumniYears(); await loadAlumni(); }
    catch (e) { showToast(e.message || "Unable to assign class set.", "error"); }
  }
});
$("#alumni-detail-content")?.addEventListener("click", async event => {
  const verify = event.target.closest(".verify-alumni");
  if (verify) {
    const status = verify.dataset.status;
    if (!confirm(`${status === "VERIFIED" ? "Verify" : status === "REJECTED" ? "Reject" : "Request more information for"} this alumni profile?`)) return;
    const notes = status === "NEEDS_INFORMATION" || status === "REJECTED" ? prompt("Add a note for the review history:") : prompt("Optional verification note:") || "";
    if (status === "NEEDS_INFORMATION" && !notes?.trim()) return;
    try { await api(`/api/admin/alumni/${encodeURIComponent(verify.dataset.id)}/verification`, { method: "POST", body: JSON.stringify({ status, notes }) }); showToast(`Alumni status set to ${status.replaceAll("_", " ")}.`); await loadAlumni(); await openAlumni(verify.dataset.id); }
    catch (e) { showToast(e.message || "Verification failed.", "error"); }
    return;
  }
  const choose = event.target.closest(".choose-student");
  if (choose) {
    if (!confirm(`Confirm that ${choose.dataset.label} is the correct match?`)) return;
    const form = choose.closest(".student-link-form");
    try { await api(`/api/admin/alumni/${encodeURIComponent(form.dataset.id)}/student-link`, { method: "PUT", body: JSON.stringify({ studentId: choose.dataset.student }) }); showToast("Student record linked. Student ID was not changed."); await loadAlumni(); await openAlumni(form.dataset.id); }
    catch (e) { showToast(e.message || "Unable to link student.", "error"); }
    return;
  }
  const remove = event.target.closest(".remove-membership");
  if (remove && confirm("Remove this class-set membership?")) {
    try { await api(`/api/admin/alumni/${encodeURIComponent(remove.dataset.id)}/class-sets/${encodeURIComponent(remove.dataset.set)}`, { method: "DELETE" }); showToast("Membership removed."); await loadAlumniYears(); await loadAlumni(); await openAlumni(remove.dataset.id); }
    catch (e) { showToast(e.message || "Unable to remove membership.", "error"); }
  }
  const membership = event.target.closest(".verify-membership");
  if (membership && confirm("Verify this class-set membership?")) {
    try { await api(`/api/admin/alumni/${encodeURIComponent(membership.dataset.id)}/class-sets/${encodeURIComponent(membership.dataset.set)}`, { method: "PATCH", body: JSON.stringify({ status: "VERIFIED" }) }); showToast("Class-set membership verified."); await loadAlumni(); await openAlumni(membership.dataset.id); }
    catch (e) { showToast(e.message || "Unable to verify membership.", "error"); }
  }
});

function openClassSet(id = "") {
  const set = adminClassSets.find(s => s.id === id);
  const form = $("#class-set-form"); form.reset(); form.elements.id.value = set?.id || "";
  for (const key of ["displayName", "entryYear", "exitYear", "approximatePeriod", "notes"]) form.elements[key].value = set?.[key] ?? "";
  form.elements.isPublic.checked = Boolean(set?.isPublic);
  for (const key of ["entryYear", "exitYear"]) form.elements[key].max = String(new Date().getFullYear() + 1);
  $("#class-set-modal-title").textContent = set ? "Edit class set" : "Add class set";
  $("#class-set-modal").classList.remove("hidden");
}
$("#create-class-set")?.addEventListener("click", () => alumniCan("ALUMNI_MANAGE") && openClassSet());
$("#alumni-class-sets")?.addEventListener("click", event => { const b=event.target.closest(".edit-class-set"); if (b) openClassSet(b.dataset.id); });
$$("[data-close-class-set]").forEach(b => b.addEventListener("click", () => $("#class-set-modal").classList.add("hidden")));
$("#class-set-form")?.addEventListener("submit", async event => {
  event.preventDefault(); const f=event.currentTarget, fd=new FormData(f), id=fd.get("id");
  const body={ displayName:fd.get("displayName"), entryYear:fd.get("entryYear")||null, exitYear:fd.get("exitYear")||null, approximatePeriod:fd.get("approximatePeriod"), notes:fd.get("notes"), isPublic:fd.has("isPublic") };
  const existing = adminClassSets.find(item => item.id === id);
  if (existing && existing.isPublic !== body.isPublic && !confirm(body.isPublic ? "Publish this class set and its verified member list?" : "Hide this class set from the public site?")) return;
  try { await api(id ? `/api/admin/alumni/class-sets/${encodeURIComponent(id)}` : "/api/admin/alumni/class-sets", { method:id?"PUT":"POST", body:JSON.stringify(body) }); $("#class-set-modal").classList.add("hidden"); showToast(id?"Class set updated.":"Class set created."); await loadAlumniYears(); await loadAlumni(); }
  catch(e) { setMessage("#class-set-form-status", e.message || "Unable to save class set.", "error"); }
});
$("#requests-list")?.addEventListener("click", async event => {
  const button=event.target.closest(".review-request"); if (!button) return;
  const decision=button.dataset.decision;
  if (!confirm(`Confirm ${decision.replaceAll("_", " ").toLowerCase()} for this request?`)) return;
  const notes = decision === "NEEDS_INFORMATION" || decision === "REJECTED" ? prompt("Add a note:") : prompt("Optional review note:") || "";
  if (decision === "NEEDS_INFORMATION" && !notes?.trim()) return;
  try { await api(`/api/admin/update-requests/${encodeURIComponent(button.dataset.id)}/review`, { method:"POST", body:JSON.stringify({ decision, notes }) }); showToast("Update request reviewed."); await loadUpdateRequests(); }
  catch(e) { showToast(e.message || "Unable to review request.", "error"); }
});


// ============================================================
// MESSAGES
// ============================================================

async function loadMessages() {

  try {

    const messages =
      await api(
        "/api/admin/messages"
      );


    const list =
      $("#messages-list");


    if (!list) return;


    if (!messages.length) {

      list.innerHTML = `

        <div class="empty-state">

          No messages have been received.

        </div>

      `;

    } else {

      list.innerHTML =
        messages.map(message => `

          <article
            class="message-item"
          >


            <div
              class="message-top"
            >

              <div>

                <strong>

                  ${escapeHTML(
                    message.name
                  )}

                </strong>

                <span>

                  ${escapeHTML(
                    message.email
                  )}

                </span>

              </div>


              <time>

                ${formatDateTime(
                  message.createdAt
                )}

              </time>

            </div>


            ${
              message.subject

                ? `

                  <h4>

                    ${escapeHTML(
                      message.subject
                    )}

                  </h4>

                `

                : ""
            }


            <p>

              ${escapeHTML(
                message.message
              )}

            </p>


            ${
              message.phone

                ? `

                  <small>

                    Phone:
                    ${escapeHTML(
                      message.phone
                    )}

                  </small>

                `

                : ""
            }


            <div
              class="message-state"
            >

              <span
                class="status-badge ${
                  message.isRead
                    ? "read"
                    : "unread"
                }"
              >

                ${
                  message.isRead
                    ? "Read"
                    : "Unread"
                }

              </span>

            </div>


          </article>

        `).join("");

    }


    setElementText(
      "#message-count",
      messages.filter(
        message =>
          !message.isRead
      ).length
    );


  } catch (error) {

    console.error(
      "LOAD MESSAGES ERROR:",
      error
    );

  }
}


// ============================================================
// DEPARTMENTS
// ============================================================

async function loadDepartments() {

  try {

    const departments =
      await api(
        "/api/departments"
      );


    setHTML(
      "#departments-list",

      departments.length

        ? departments.map(
            department => `

              <div class="data-row">

                <div>

                  <strong>

                    ${escapeHTML(
                      department.name
                    )}

                  </strong>

                  <small>

                    ${escapeHTML(
                      department.description ||
                      "No description provided."
                    )}

                  </small>

                </div>


                <span>

                  ${escapeHTML(
                    department.head ||
                    "No head assigned"
                  )}

                </span>

              </div>

            `
          ).join("")

        : `

            <div class="empty-state">

              No departments found.

            </div>

          `
    );


  } catch (error) {

    console.error(
      "LOAD DEPARTMENTS ERROR:",
      error
    );

    setHTML(
      "#departments-list",
      `<div class="empty-state">${escapeHTML(
        error.message || "Unable to load departments."
      )}</div>`
    );

  }
}

// ============================================================
// DATABASE-BACKED CONTENT MANAGEMENT
// ============================================================

const contentPermissions = { news: "CONTENT_VIEW", departments: "CONTENT_VIEW", events: "EVENTS_MANAGE", gallery: "GALLERY_MANAGE" };
const contentManagePermissions = { news: "CONTENT_MANAGE", departments: "CONTENT_MANAGE", events: "EVENTS_MANAGE", gallery: "GALLERY_MANAGE" };
const contentState = { news: [], events: [], departments: [], gallery: [] };
const contentListIds = { news: "news-list", events: "events-list", departments: "departments-list", gallery: "gallery-list" };
const contentForms = { news: "news-form", events: "event-form", departments: "department-form", gallery: "gallery-form" };
const contentEndpoints = { news: "/api/admin/news", events: "/api/admin/events", departments: "/api/admin/departments", gallery: "/api/admin/gallery" };
const contentLabels = { news: "News article", events: "Event", departments: "Department", gallery: "Gallery photo" };
const contentPanelIds = { news: "news-form-panel", events: "event-form-panel", departments: "department-form-panel", gallery: "gallery-form-panel" };
const contentCan = (type, manage = false) => currentUser?.role === "ADMIN" || currentUser?.permissions?.includes((manage ? contentManagePermissions : contentPermissions)[type]) || (!manage && currentUser?.permissions?.includes(contentManagePermissions[type]));

const homepageBannersEndpoint = "/api/admin/homepage-banners";
let homepageBannerRows = [];
let homepageBannerPreviewObjectUrl = null;
let homepageBannerPreviewFile = null;
let homepageBannerCreateAttempt = null;
const canManageHomepageBanners = () => currentUser?.role === "ADMIN" || currentUser?.permissions?.includes("CONTENT_MANAGE");

function getHomepageBannerCreateAttempt() {
  if (!homepageBannerCreateAttempt) {
    let storage = null;
    try { storage = sessionStorage; } catch {}
    homepageBannerCreateAttempt = window.HomepageBannerCreateAttempt.create({ storage, actorId: currentUser?.id, createKey: () => crypto.randomUUID() });
  }
  return homepageBannerCreateAttempt;
}

function homepageBannerPublishedCount() {
  return homepageBannerRows.filter(banner => banner.isPublished).length;
}

function updateHomepageBannerPublishHelp() {
  const form = document.getElementById("homepage-banner-form");
  const field = form?.elements.isPublished;
  const help = document.getElementById("homepage-banner-publish-help");
  if (!field || !help) return;
  const item = homepageBannerRows.find(row => row.id === form.elements.id.value);
  const atLimit = homepageBannerPublishedCount() >= 5;
  field.disabled = atLimit && !item?.isPublished;
  help.textContent = field.disabled
    ? "Five banners are already published. Unpublish one before publishing another."
    : atLimit && item?.isPublished
      ? "Five banners are published. You can unpublish this banner, but another cannot be published until a slot is available."
      : "A maximum of five banners can be published at once.";
}

function renderHomepageBanners() {
  const list = document.getElementById("homepage-banner-list");
  const count = homepageBannerPublishedCount();
  const limit = document.getElementById("homepage-banner-limit");
  if (limit) limit.textContent = `${count} of 5 banners published.`;
  updateHomepageBannerPublishHelp();
  if (!list) return;
  if (!homepageBannerRows.length) {
    list.innerHTML = '<p class="empty-state">No homepage banners yet. Add a banner to get started.</p>';
    return;
  }
  list.innerHTML = homepageBannerRows.map(banner => {
    const atLimit = count >= 5 && !banner.isPublished;
    const publishHelp = atLimit ? ' title="Five banners are already published. Unpublish one before publishing another."' : "";
    return `<article class="homepage-banner-card">
      <img src="${escapeHTML(banner.imageUrl)}" alt="${escapeHTML(banner.imageAlt)}" loading="lazy">
      <div class="homepage-banner-card-copy">
        <h4>${escapeHTML(banner.heading)}</h4>
        <p>${escapeHTML(banner.description || "No description")}</p>
        <small><span class="homepage-banner-status ${banner.isPublished ? "published" : "unpublished"}">${banner.isPublished ? "Published" : "Unpublished"}</span><span>Display order: ${Number(banner.displayOrder) || 0}</span></small>
        <div class="content-row-actions">
          <button class="button secondary" type="button" data-homepage-banner-edit="${escapeHTML(banner.id)}">Edit</button>
          <button class="button secondary" type="button" data-homepage-banner-publish="${escapeHTML(banner.id)}" aria-label="${banner.isPublished ? "Unpublish" : "Publish"} ${escapeHTML(banner.heading)}"${atLimit ? " disabled" : ""}${publishHelp}>${banner.isPublished ? "Unpublish" : "Publish"}</button>
          <button class="button danger" type="button" data-homepage-banner-delete="${escapeHTML(banner.id)}">Delete</button>
        </div>
      </div>
    </article>`;
  }).join("");
}

async function loadHomepageBanners() {
  const list = document.getElementById("homepage-banner-list");
  if (!canManageHomepageBanners()) {
    const section = document.getElementById("section-homepage-banners");
    const nav = document.getElementById("homepage-banners-nav-item");
    if (section) section.hidden = true;
    if (nav) nav.hidden = true;
    return;
  }
  if (list) list.innerHTML = '<div class="list-loading">Loading homepage banners...</div>';
  try {
    homepageBannerRows = await api(homepageBannersEndpoint);
    const attempt = getHomepageBannerCreateAttempt();
    const pendingKey = attempt.pendingKey();
    if (pendingKey && homepageBannerRows.some(row => row.id === `banner-${pendingKey}`)) {
      attempt.complete(pendingKey);
      setMessage("#homepage-banner-form-status", "Banner creation was confirmed in the saved banner list.", "success");
    }
    renderHomepageBanners();
  } catch (error) {
    if (list) list.innerHTML = `<p class="empty-state error">${escapeHTML(error.message || "Unable to load homepage banners. Try refreshing.")}</p>`;
  }
}

function updateHomepageBannerPreview() {
  const form = document.getElementById("homepage-banner-form");
  if (!form) return;
  const file = form.elements.image.files?.[0];
  const preview = document.getElementById("homepage-banner-image-preview");
  const empty = document.getElementById("homepage-banner-image-empty");
  let imageUrl = form.elements.imageUrl.value.trim();
  if (file) {
    if (file !== homepageBannerPreviewFile) {
      if (homepageBannerPreviewObjectUrl) URL.revokeObjectURL(homepageBannerPreviewObjectUrl);
      homepageBannerPreviewObjectUrl = URL.createObjectURL(file);
      homepageBannerPreviewFile = file;
    }
    imageUrl = homepageBannerPreviewObjectUrl;
  } else if (homepageBannerPreviewObjectUrl) {
    URL.revokeObjectURL(homepageBannerPreviewObjectUrl);
    homepageBannerPreviewObjectUrl = null;
    homepageBannerPreviewFile = null;
  }
  if (preview) {
    preview.hidden = !imageUrl;
    if (imageUrl) preview.src = imageUrl;
    else preview.removeAttribute("src");
    preview.alt = form.elements.imageAlt.value.trim() || "Banner image preview";
    preview.onerror = () => {
      preview.hidden = true;
      if (empty) { empty.hidden = false; empty.textContent = "The image preview could not be loaded."; }
    };
  }
  if (empty) { empty.hidden = Boolean(imageUrl); empty.textContent = "Select an image or enter an image URL to preview it."; }
  setElementText("#homepage-banner-preview-heading", form.elements.heading.value.trim() || "Your banner heading");
  setElementText("#homepage-banner-preview-description", form.elements.description.value.trim() || "Your banner description will appear here.");
  const button = document.getElementById("homepage-banner-preview-button");
  if (button) {
    button.textContent = form.elements.buttonText.value.trim();
    button.hidden = !button.textContent;
  }
}

function showHomepageBannerForm(banner = null) {
  const form = document.getElementById("homepage-banner-form");
  const panel = document.getElementById("homepage-banner-form-panel");
  if (!form || !panel) return;
  form.reset();
  form.elements.id.value = banner?.id || "";
  for (const field of ["heading", "description", "imageUrl", "imageAlt", "buttonText", "buttonUrl"]) form.elements[field].value = banner?.[field] || "";
  form.elements.displayOrder.value = banner?.displayOrder ?? 0;
  form.elements.isPublished.checked = banner?.isPublished === true;
  setElementText("#homepage-banner-form-title", banner ? "Edit homepage banner" : "Add homepage banner");
  setMessage("#homepage-banner-form-status", "");
  updateHomepageBannerPublishHelp();
  updateHomepageBannerPreview();
  panel.classList.remove("hidden");
  form.elements.heading.focus();
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

function validHomepageBannerUrl(value, allowOwnedUpload = false) {
  if (allowOwnedUpload && value.startsWith("/uploads/content/") && !value.includes("..")) return true;
  if (value.startsWith("/") && !value.startsWith("//")) return !value.includes("\\");
  try { return ["http:", "https:"].includes(new URL(value).protocol); }
  catch { return false; }
}

async function saveHomepageBanner(event) {
  event.preventDefault();
  if (!canManageHomepageBanners()) return showToast("You do not have permission to manage homepage banners.", "error");
  const form = event.currentTarget;
  const id = form.elements.id.value;
  const file = form.elements.image.files?.[0];
  const imageUrl = form.elements.imageUrl.value.trim();
  const heading = form.elements.heading.value.trim();
  const imageAlt = form.elements.imageAlt.value.trim();
  const displayOrder = Number(form.elements.displayOrder.value);
  const isPublished = form.elements.isPublished.checked;
  if (!heading || (!file && !imageUrl)) return setMessage("#homepage-banner-form-status", "A heading and an image or image URL are required.", "error");
  if (imageUrl && !validHomepageBannerUrl(imageUrl, true)) return setMessage("#homepage-banner-form-status", "Enter an HTTP(S) image URL or upload an image.", "error");
  if (!Number.isInteger(displayOrder) || displayOrder < 0 || displayOrder > 1000000) return setMessage("#homepage-banner-form-status", "Display order must be a whole number from 0 to 1000000.", "error");
  const existing = homepageBannerRows.find(row => row.id === id);
  if (isPublished && !existing?.isPublished && homepageBannerPublishedCount() >= 5) {
    return setMessage("#homepage-banner-form-status", "Five banners are already published. Unpublish one before publishing another.", "error");
  }

  const payload = {
    heading,
    imageAlt,
    description: form.elements.description.value.trim(),
    buttonText: form.elements.buttonText.value.trim(),
    buttonUrl: form.elements.buttonUrl.value.trim(),
    displayOrder,
    isPublished
  };
  let body = JSON.stringify({ ...payload, ...(!file ? { imageUrl } : {}) });
  if (file) {
    const formData = new FormData();
    for (const [key, value] of Object.entries(payload)) formData.set(key, String(value));
    formData.set("image", file);
    body = formData;
  }
  const button = document.getElementById("save-homepage-banner");
  const requestKey = id ? null : getHomepageBannerCreateAttempt().begin(JSON.stringify({ ...payload, imageUrl: file ? null : imageUrl, file: file ? { name: file.name, type: file.type, size: file.size, lastModified: file.lastModified } : null }));
  if (button) { button.disabled = true; button.textContent = "Saving..."; }
  setMessage("#homepage-banner-form-status", "Saving banner...");
  try {
    await api(id ? `${homepageBannersEndpoint}/${encodeURIComponent(id)}` : homepageBannersEndpoint, { method: id ? "PUT" : "POST", body, ...(requestKey ? { headers: { "Idempotency-Key": requestKey } } : {}) });
    if (requestKey) getHomepageBannerCreateAttempt().complete(requestKey);
    setMessage("#homepage-banner-form-status", "Banner saved successfully.", "success");
    document.getElementById("homepage-banner-form-panel")?.classList.add("hidden");
    form.reset();
    if (homepageBannerPreviewObjectUrl) { URL.revokeObjectURL(homepageBannerPreviewObjectUrl); homepageBannerPreviewObjectUrl = null; homepageBannerPreviewFile = null; }
    showToast(`Homepage banner ${id ? "updated" : "created"}.`);
    await loadHomepageBanners();
  } catch (error) {
    const actionName = id ? "Saving banner" : "Creating banner";
    const message = `${actionName}: ${error.message || "request failed."}`;
    setMessage("#homepage-banner-form-status", message, "error");
    showToast(message, "error");
  } finally {
    if (button) { button.disabled = false; button.textContent = "Save banner"; }
  }
}

function initializeHomepageBannerManagement() {
  const section = document.getElementById("section-homepage-banners");
  const nav = document.getElementById("homepage-banners-nav-item");
  const form = document.getElementById("homepage-banner-form");
  const list = document.getElementById("homepage-banner-list");
  if (!section || !nav || !form || !list || section.dataset.initialized === "true") return;
  section.dataset.initialized = "true";
  const permitted = canManageHomepageBanners();
  section.hidden = !permitted;
  nav.hidden = !permitted;
  if (!permitted) return;
  document.getElementById("new-homepage-banner")?.addEventListener("click", () => showHomepageBannerForm());
  document.getElementById("refresh-homepage-banners")?.addEventListener("click", loadHomepageBanners);
  document.getElementById("cancel-homepage-banner")?.addEventListener("click", () => {
    document.getElementById("homepage-banner-form-panel")?.classList.add("hidden");
    form.reset();
    setMessage("#homepage-banner-form-status", "");
    updateHomepageBannerPreview();
  });
  document.getElementById("close-homepage-banner-form")?.addEventListener("click", () => document.getElementById("cancel-homepage-banner")?.click());
  form.addEventListener("submit", saveHomepageBanner);
  form.elements.isPublished.addEventListener("change", updateHomepageBannerPublishHelp);
  for (const field of [form.elements.heading, form.elements.description, form.elements.imageAlt, form.elements.buttonText]) field.addEventListener("input", updateHomepageBannerPreview);
  form.elements.imageUrl.addEventListener("input", updateHomepageBannerPreview);
  form.elements.image.addEventListener("change", () => {
    const file = form.elements.image.files?.[0];
    if (file && (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 4 * 1024 * 1024)) {
      form.elements.image.value = "";
      setMessage("#homepage-banner-form-status", "Choose a JPG, PNG or WebP image smaller than 4 MB.", "error");
    }
    updateHomepageBannerPreview();
  });
  list.addEventListener("click", async event => {
    const edit = event.target.closest("[data-homepage-banner-edit]");
    const publish = event.target.closest("[data-homepage-banner-publish]");
    const remove = event.target.closest("[data-homepage-banner-delete]");
    const id = edit?.dataset.homepageBannerEdit || publish?.dataset.homepageBannerPublish || remove?.dataset.homepageBannerDelete;
    const banner = homepageBannerRows.find(row => row.id === id);
    if (!banner) return;
    if (edit) return showHomepageBannerForm(banner);
    if (remove && !confirm(`Delete “${banner.heading}”? This cannot be undone. The uploaded image will be kept.`)) return;
    const actionButton = publish || remove;
    if (actionButton) {
      actionButton.disabled = true;
      actionButton.textContent = publish ? (banner.isPublished ? "Unpublishing..." : "Publishing...") : "Deleting...";
    }
    try {
      let updatedBanner;
      if (publish) {
        updatedBanner = await api(`${homepageBannersEndpoint}/${encodeURIComponent(id)}/publication`, { method: "PATCH", body: JSON.stringify({ isPublished: !banner.isPublished }) });
        if (typeof updatedBanner?.isPublished !== "boolean") throw new Error("The server did not confirm the banner publication status.");
      } else if (remove) await api(`${homepageBannersEndpoint}/${encodeURIComponent(id)}`, { method: "DELETE" });
      else return;
      await loadHomepageBanners();
      showToast(publish ? `Banner ${updatedBanner.isPublished ? "published" : "unpublished"}.` : "Homepage banner deleted.");
    } catch (error) {
      if (actionButton?.isConnected) {
        actionButton.disabled = false;
        actionButton.textContent = publish ? (banner.isPublished ? "Unpublish" : "Publish") : "Delete";
      }
      const actionName = publish ? (banner.isPublished ? "Unpublishing banner" : "Publishing banner") : "Deleting banner";
      showToast(`${actionName}: ${error.message || "request failed."}`, "error");
    }
  });
  loadHomepageBanners();
}

const tickerEndpoint = "/api/admin/breaking-news";
let tickerItems = [];

function localDateTimeValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function renderTickerAdmin() {
  const list = document.getElementById("ticker-admin-list");
  if (!list) return;
  if (!tickerItems.length) { list.innerHTML = '<div class="empty-state">No ticker headlines yet.</div>'; return; }
  list.innerHTML = tickerItems.map(item => `<article class="content-row"><div><strong>${escapeHTML(item.headline)}</strong><small>${item.isActive ? "Active" : "Inactive"} · Priority ${Number(item.priority) || 0}${item.startsAt ? ` · Starts ${formatDateTime(item.startsAt)}` : ""}${item.expiresAt ? ` · Expires ${formatDateTime(item.expiresAt)}` : ""}</small><small>${escapeHTML(item.destinationUrl || "No destination link")}</small></div><div class="content-row-actions"><button class="button secondary" type="button" data-ticker-edit="${escapeHTML(item.id)}">Edit</button><button class="button secondary" type="button" data-ticker-toggle="${escapeHTML(item.id)}">${item.isActive ? "Deactivate" : "Activate"}</button><button class="button danger" type="button" data-ticker-delete="${escapeHTML(item.id)}">Delete</button></div></article>`).join("");
}

async function loadTickerAdmin() {
  const list = document.getElementById("ticker-admin-list");
  if (!contentCan("news", true)) { if (list) list.hidden = true; return; }
  if (list) { list.hidden = false; list.innerHTML = '<div class="list-loading">Loading ticker headlines...</div>'; }
  try { tickerItems = await api(tickerEndpoint); renderTickerAdmin(); }
  catch (error) { if (list) list.innerHTML = `<p class="empty-state error">${escapeHTML(error.message || "Unable to load ticker headlines.")}</p>`; }
}

function showTickerForm(item = null) {
  const form = document.getElementById("ticker-form");
  if (!form) return;
  form.reset();
  form.elements.id.value = item?.id || "";
  form.elements.headline.value = item?.headline || "";
  form.elements.destinationUrl.value = item?.destinationUrl || "";
  form.elements.priority.value = item?.priority ?? 0;
  form.elements.startsAt.value = localDateTimeValue(item?.startsAt);
  form.elements.expiresAt.value = localDateTimeValue(item?.expiresAt);
  form.elements.isActive.checked = item ? item.isActive === true : true;
  form.classList.remove("hidden");
  form.elements.headline.focus();
}

function initializeTickerManagement() {
  const panel = document.getElementById("ticker-admin-panel");
  const form = document.getElementById("ticker-form");
  if (!panel || !form || panel.dataset.initialized === "true") return;
  panel.dataset.initialized = "true";
  const canManage = contentCan("news", true);
  panel.hidden = !canManage;
  if (!canManage) return;
  document.getElementById("new-ticker-item")?.addEventListener("click", () => showTickerForm());
  document.getElementById("cancel-ticker-item")?.addEventListener("click", () => form.classList.add("hidden"));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    let id = form.elements.id.value;
    const payload = { headline: form.elements.headline.value.trim(), destinationUrl: form.elements.destinationUrl.value.trim(), priority: Number(form.elements.priority.value), isActive: form.elements.isActive.checked, startsAt: form.elements.startsAt.value ? new Date(form.elements.startsAt.value).toISOString() : null, expiresAt: form.elements.expiresAt.value ? new Date(form.elements.expiresAt.value).toISOString() : null };
    try { await api(id ? `${tickerEndpoint}/${encodeURIComponent(id)}` : tickerEndpoint, { method: id ? "PUT" : "POST", body: JSON.stringify(payload) }); form.classList.add("hidden"); await loadTickerAdmin(); showToast(`Ticker headline ${id ? "updated" : "created"}.`); }
    catch (error) { setMessage("#ticker-form-status", error.message || "Unable to save ticker headline.", "error"); }
  });
  document.getElementById("ticker-admin-list")?.addEventListener("click", async event => {
    const edit = event.target.closest("[data-ticker-edit]");
    const toggle = event.target.closest("[data-ticker-toggle]");
    const remove = event.target.closest("[data-ticker-delete]");
    const item = tickerItems.find(row => row.id === (edit?.dataset.tickerEdit || toggle?.dataset.tickerToggle || remove?.dataset.tickerDelete));
    if (!item) return;
    if (edit) return showTickerForm(item);
    if (remove && !confirm("Delete this ticker headline?")) return;
    try {
      if (remove) await api(`${tickerEndpoint}/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      else await api(`${tickerEndpoint}/${encodeURIComponent(item.id)}`, { method: "PUT", body: JSON.stringify({ ...item, isActive: !item.isActive }) });
      await loadTickerAdmin();
    } catch (error) { showToast(error.message || "Unable to update ticker headline.", "error"); }
  });
  loadTickerAdmin();
}

function contentQuery(type) {
  const params = new URLSearchParams();
  const q = $(`#${type}-search`)?.value.trim();
  if (q) params.set("q", q);
  if (type === "news" && $("#news-status-filter")?.value) params.set("status", $("#news-status-filter").value);
  if (type === "events" && $("#events-period-filter")?.value) params.set("period", $("#events-period-filter").value);
  return params.toString();
}

function contentActions(type, row) {
  if (!contentCan(type, true)) return "";
  const publish = type === "news" ? `<button class="button secondary" data-content-publish="${row.isPublished ? "false" : "true"}" data-content-id="${escapeHTML(row.id)}">${row.isPublished ? "Unpublish" : "Publish"}</button>` : "";
  return `<div class="content-row-actions"><button class="button secondary" data-content-edit="${escapeHTML(row.id)}" data-content-type="${type}" type="button">Edit</button>${publish}<button class="button danger" data-content-delete="${escapeHTML(row.id)}" data-content-type="${type}" type="button">Delete</button></div>`;
}

function renderContent(type) {
  const host = document.getElementById(contentListIds[type]);
  if (!host) return;
  const rows = contentState[type];
  if (!rows.length) { host.innerHTML = `<div class="empty-state">No ${type} found.</div>`; return; }
  if (type === "gallery") {
    host.innerHTML = rows.map(row => `<article class="content-gallery-card"><img src="${escapeHTML(row.imageUrl)}" alt="${escapeHTML(row.title || row.caption || "Gallery photo")}" loading="lazy"><div class="content-gallery-copy"><strong>${escapeHTML(row.title || "Untitled photo")}</strong><p>${escapeHTML(row.caption || "No caption")}</p>${contentActions(type, row)}</div></article>`).join("");
    return;
  }
  host.innerHTML = rows.map(row => {
    if (type === "news") return `<article class="content-row"><div><strong>${escapeHTML(row.title)}</strong><small>${row.isPublished ? "Published" : "Draft"} · ${formatDate(row.publishedAt || row.createdAt)}</small><small>${escapeHTML(row.slug)}</small></div>${contentActions(type, row)}</article>`;
    if (type === "events") return `<article class="content-row"><div><strong>${escapeHTML(row.title)}</strong><small>${formatDateTime(row.startsAt)}${row.endsAt ? ` – ${formatDateTime(row.endsAt)}` : ""} · ${escapeHTML(row.location || "No location")}</small><small>${new Date(row.endsAt || row.startsAt) >= new Date() ? "Upcoming" : "Past"}</small></div>${contentActions(type, row)}</article>`;
    return `<article class="content-row department-admin-row">${row.imageUrl ? `<img src="${escapeHTML(row.imageUrl)}" alt="${escapeHTML(row.name)} department" loading="lazy">` : `<div class="department-admin-fallback" aria-hidden="true"><i class="bx bx-book-open"></i></div>`}<div><strong>${escapeHTML(row.name)}</strong><small>${escapeHTML(row.description || "No description")}</small><small>${escapeHTML(row.head || "No department head")}</small></div>${contentActions(type, row)}</article>`;
  }).join("");
}

async function loadManagedContent(type) {
  const host = document.getElementById(contentListIds[type]);
  if (!contentCan(type)) { if (host) host.innerHTML = '<p class="empty-state">You do not have access to this section.</p>'; return; }
  if (host) host.innerHTML = '<div class="list-loading">Loading...</div>';
  try {
    const query = contentQuery(type);
    contentState[type] = await api(`${contentEndpoints[type]}${query ? `?${query}` : ""}`);
    renderContent(type);
  } catch (error) { if (host) host.innerHTML = `<p class="empty-state error">${escapeHTML(error.message || `Unable to load ${type}.`)}</p>`; }
}

function showContentForm(type, item = null) {
  const form = document.getElementById(contentForms[type]);
  const panel = document.getElementById(contentPanelIds[type]);
  if (!form || !panel) return;
  form.reset();
  form.dataset.contentId = item?.id || "";
  for (const [key, value] of Object.entries(item || {})) {
    const field = form.elements.namedItem(key);
    if (field && field.type !== "file" && field.type !== "checkbox") {
      const date = key === "startsAt" || key === "endsAt" ? new Date(value) : null;
      field.value = value == null ? "" : date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : String(value);
    }
  }
  if (type === "news" && form.elements.isPublished) form.elements.isPublished.value = item?.isPublished ? "true" : "false";
  if (type === "departments") form.elements.id.value = item?.id || "";
  const preview = form.querySelector(".content-image-preview");
  if (preview) { preview.hidden = !item?.imageUrl; preview.src = item?.imageUrl || ""; }
  panel.classList.remove("hidden");
  form.querySelector("input:not([type=hidden])")?.focus();
}

function contentPayload(form) {
  const data = Object.fromEntries(new FormData(form));
  delete data.image;
  delete data.id;
  if (form.id === "news-form") data.isPublished = data.isPublished === "true";
  return data;
}

async function saveManagedContent(type, form) {
  if (!contentCan(type, true)) throw new Error("You do not have permission to manage this section.");
  const file = form.elements.image?.files?.[0];
  const id = form.dataset.contentId || (type === "departments" ? form.elements.id?.value : "");
  const payload = contentPayload(form);
  if (type === "events") {
    for (const field of ["startsAt", "endsAt"]) {
      if (!payload[field]) { if (field === "endsAt") continue; throw new Error("Enter a valid event start date."); }
      const parsed = new Date(payload[field]);
      if (Number.isNaN(parsed.getTime())) throw new Error("Enter a valid event date.");
      payload[field] = parsed.toISOString();
    }
  }
  const body = file ? new FormData(form) : JSON.stringify(payload);
  if (body instanceof FormData) { body.delete("id"); if (type === "news") body.set("isPublished", form.elements.isPublished.value === "true" ? "true" : "false"); }
  if (body instanceof FormData && type === "events") {
    body.set("startsAt", payload.startsAt);
    if (payload.endsAt) body.set("endsAt", payload.endsAt); else body.delete("endsAt");
  }
  const endpoint = contentEndpoints[type] + (id ? `/${encodeURIComponent(id)}` : "");
  setMessage(`#${form.id}-status`, id ? "Saving changes..." : "Creating... ");
  const saved = await api(endpoint, { method: id ? "PUT" : "POST", body });
  form.reset(); form.dataset.contentId = "";
  const panel = form.closest(".panel"); panel?.classList.add("hidden");
  showToast(`${contentLabels[type]} ${id ? "updated" : "created"}.`);
  return saved;
}

async function editManagedContent(type, id) {
  if (!contentCan(type, true)) return showToast("You do not have permission to edit this content.", "error");
  try { showContentForm(type, await api(`${contentEndpoints[type]}/${encodeURIComponent(id)}`)); }
  catch (error) { showToast(error.message || "Unable to load content for editing.", "error"); }
}

function initializeContentManagement() {
  initializeTickerManagement();
  initializeHomepageBannerManagement();
  for (const type of Object.keys(contentEndpoints)) {
    const section = document.getElementById(`section-${type}`);
    const nav = document.querySelector(`[data-section="${type}"]`);
    const permitted = contentCan(type);
    if (section) section.hidden = !permitted;
    if (nav) nav.hidden = !permitted;
    const canManage = contentCan(type, true);
    const newButton = document.getElementById({ news: "new-news-button", events: "new-event-button", departments: "new-department-button", gallery: "new-gallery-button" }[type]);
    if (newButton) newButton.hidden = !canManage;
    const form = document.getElementById(contentForms[type]);
    if (form) form.addEventListener("submit", async event => {
      event.preventDefault(); event.stopImmediatePropagation();
      await window.AdminAction.run({ lockElement: form, statusElement: document.getElementById(form.id + "-status"), actionName: "content save", operation: () => saveManagedContent(type, form), successMessage: "Content saved successfully.", refresh: () => loadManagedContent(type) });
    }, true);
    const list = document.getElementById(contentListIds[type]);
    list?.addEventListener("click", async event => {
      const edit = event.target.closest("[data-content-edit]");
      const publish = event.target.closest("[data-content-publish]");
      const remove = event.target.closest("[data-content-delete]");
      if (edit) return editManagedContent(type, edit.dataset.contentEdit);
      if (publish) {
        if (!confirm(`${publish.dataset.contentPublish === "true" ? "Publish" : "Unpublish"} this article?`)) return;
        try { const item = await api(`${contentEndpoints.news}/${encodeURIComponent(publish.dataset.contentId)}`); const fd = new FormData(); for (const [key, value] of Object.entries(item)) if (!["id", "createdAt", "updatedAt", "publishedAt"].includes(key) && value != null) fd.set(key, String(value)); fd.set("isPublished", publish.dataset.contentPublish); await api(`${contentEndpoints.news}/${encodeURIComponent(item.id)}`, { method: "PUT", body: fd }); await loadManagedContent("news"); showToast(`Article ${publish.dataset.contentPublish === "true" ? "published" : "unpublished"}.`); }
        catch (error) { showToast(error.message || "Unable to change publication status.", "error"); }
      }
      if (remove) {
        if (!confirm(`Delete this ${contentLabels[type].toLowerCase()}? This cannot be undone.`)) return;
        try { await api(`${contentEndpoints[type]}/${encodeURIComponent(remove.dataset.contentId)}`, { method: "DELETE" }); await loadManagedContent(type); showToast(`${contentLabels[type]} deleted.`); }
        catch (error) { showToast(error.message || "Unable to delete content.", "error"); }
      }
    });
    if (type !== "departments") document.getElementById({ news: "refresh-news", events: "refresh-events", gallery: "refresh-gallery" }[type])?.addEventListener("click", () => loadManagedContent(type));
    const search = document.getElementById(`${type}-search`);
    let timer;
    search?.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => loadManagedContent(type), 250); });
  }
  $("#news-status-filter")?.addEventListener("change", () => loadManagedContent("news"));
  $("#events-period-filter")?.addEventListener("change", () => loadManagedContent("events"));
  document.querySelectorAll(".content-image-preview").forEach(preview => {
    preview.closest("form")?.elements.image?.addEventListener("change", event => { const file = event.target.files?.[0]; if (!file) { preview.hidden = true; return; } if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size > 4 * 1024 * 1024) { event.target.value = ""; preview.hidden = true; setMessage(`#${event.target.form.id}-status`, "Choose a JPG, PNG or WebP image smaller than 4 MB.", "error"); return; } preview.src = URL.createObjectURL(file); preview.hidden = false; });
  });
  $("#new-news-button")?.addEventListener("click", () => showContentForm("news"));
  $("#new-event-button")?.addEventListener("click", () => showContentForm("events"));
  $("#new-gallery-button")?.addEventListener("click", () => showContentForm("gallery"));
  $("#new-department-button")?.addEventListener("click", () => showContentForm("departments"));
  for (const [formId, type] of Object.entries({ "news-form": "news", "event-form": "events", "gallery-form": "gallery", "department-form": "departments" })) {
    const form = document.getElementById(formId);
    for (const button of form?.querySelectorAll("[id^=cancel-], [id^=close-]") || []) button.addEventListener("click", () => { form.closest(".panel")?.classList.add("hidden"); form.reset(); form.dataset.contentId = ""; });
  }
  for (const type of Object.keys(contentEndpoints)) if (contentCan(type)) loadManagedContent(type);
}


$("#new-department-button")
  ?.addEventListener("click", () => {
    $("#department-form-panel")
      ?.classList.remove("hidden");
    $("#department-form [name='name']")?.focus();
  });


["#close-department-form", "#cancel-department"]
  .forEach(selector => {
    $(selector)?.addEventListener("click", () => {
      $("#department-form-panel")
        ?.classList.add("hidden");
    });
  });


$("#department-form")
  ?.addEventListener("submit", async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));

    await window.AdminAction.run({ lockElement: form, statusElement: $("#department-form-status"), actionName: "department creation", operation: () => api("/api/admin/departments", { method: "POST", body: JSON.stringify(data) }), successMessage: "Department saved and published.", onSuccess: () => { form.reset(); showToast("Department added to the public directory."); }, refresh: loadDepartments });
  });


// ============================================================
// NEWS
// ============================================================

$("#news-form")
  ?.addEventListener(
    "submit",
    async event => {

      event.preventDefault();


      const form =
        event.currentTarget;


      const data =
        Object.fromEntries(
          new FormData(form)
        );


      data.isPublished =
        data.isPublished ===
        "true";


      if (!data.slug)
        delete data.slug;


      if (!data.excerpt)
        delete data.excerpt;


      if (!data.imageUrl)
        delete data.imageUrl;


      if (data.isPublished) {

        data.publishedAt =
          new Date().toISOString();

      }


      try {

        setMessage(
          "#news-form-status",
          "Creating news article..."
        );


        await api(
          "/api/admin/news",
          {
            method: "POST",
            body:
              JSON.stringify(data)
          }
        );


        setMessage(
          "#news-form-status",
          "News article created successfully.",
          "success"
        );


        showToast(
          "News article created."
        );


        form.reset();


        await loadOverview();


      } catch (error) {

        setMessage(
          "#news-form-status",
          error.message,
          "error"
        );

      }

    }
  );


// ============================================================
// EVENT FORM
// ============================================================

$("#event-form")
  ?.addEventListener(
    "submit",
    async event => {

      event.preventDefault();


      const form =
        event.currentTarget;


      const data =
        Object.fromEntries(
          new FormData(form)
        );


      const startDate =
        new Date(
          data.startsAt
        );


      if (
        Number.isNaN(
          startDate.getTime()
        )
      ) {

        setMessage(
          "#event-form-status",
          "Please enter a valid start date.",
          "error"
        );

        return;
      }


      data.startsAt =
        startDate.toISOString();


      if (data.endsAt) {

        const endDate =
          new Date(
            data.endsAt
          );


        if (
          Number.isNaN(
            endDate.getTime()
          )
        ) {

          setMessage(
            "#event-form-status",
            "Please enter a valid end date.",
            "error"
          );

          return;
        }


        data.endsAt =
          endDate.toISOString();

      } else {

        delete data.endsAt;

      }


      if (!data.location)
        delete data.location;


      if (!data.description)
        delete data.description;


      if (!data.imageUrl)
        delete data.imageUrl;


      let operationSucceeded = false;
      try {

        setMessage(
          "#event-form-status",
          "Creating event..."
        );


        await api(
          "/api/admin/events",
          {
            method: "POST",
            body:
              JSON.stringify(data)
          }
        );
        operationSucceeded = true;


        setMessage(
          "#event-form-status",
          "Event created successfully.",
          "success"
        );


        showToast(
          "Event created."
        );


        form.reset();


        await loadOverview();


      } catch (error) {
        if (operationSucceeded) {
          setMessage("#event-form-status", "Event was created, but dashboard refresh failed. Do not create it again; refresh the dashboard.", "success");
          return;
        }
        setMessage(
          "#event-form-status",
          error.message,
          "error"
        );

      }

    }
  );


// ============================================================
// PUBLIC SETTINGS
// ============================================================

async function loadPublicSettings() {

  try {

    const settings =
      await api(
        "/api/settings/public"
      );


    setHTML(
      "#public-settings",

      Object.entries(settings).length

        ? Object.entries(settings)
            .map(
              ([key, value]) => `

                <div class="data-row">

                  <div>

                    <strong>
                      ${escapeHTML(key)}
                    </strong>

                  </div>

                  <span>

                    ${escapeHTML(value)}

                  </span>

                </div>

              `
            )
            .join("")

        : `

            <div class="empty-state">

              No public settings configured.

            </div>

          `
    );


  } catch (error) {

    console.error(
      "LOAD PUBLIC SETTINGS ERROR:",
      error
    );

  }
}


// ============================================================
// OVERVIEW STUDENTS
// ============================================================

async function loadOverviewStudents() {

  try {

    const students =
      await api(
        "/api/admin/students"
      );


    setHTML(
      "#overview-students",

      (students.items || students).length

        ? (students.items || students)
            .slice(0, 6)
            .map(student => {

              const enrollment = student.enrollments?.find(item => item.session?.isCurrent && item.status === "ENROLLED") || student.enrollments?.[0];


              return `

                <div
                  class="compact-row"
                >

                  <div>

                    <strong>

                      ${escapeHTML(
                        studentFullName(
                          student
                        )
                      )}

                    </strong>

                    <small>

                      ${escapeHTML(
                        student.studentId
                      )}

                    </small>

                  </div>


                  <span>

                    ${escapeHTML(
                      enrollment?.class?.name ||
                      "No class"
                    )}

                  </span>

                </div>

              `;

            })
            .join("")

        : `

            <div class="empty-state">

              No students found.

            </div>

          `
    );


  } catch (error) {

    console.error(
      "LOAD OVERVIEW STUDENTS ERROR:",
      error
    );
    showRetryState("#overview-students", error.message || "Unable to load students.", "overviewStudents");
    throw error;

  }
}


// ============================================================
// REFRESH BUTTONS
// ============================================================

$("#refresh-dashboard")
  ?.addEventListener(
    "click",
    async () => {

      const jobs = [loadOverview()];
      if (alumniCan("STUDENTS_VIEW")) jobs.push(loadOverviewStudents());
      if (alumniCan("ACADEMICS_VIEW")) jobs.push(loadAcademics(), loadClasses());
      try { await Promise.all(jobs); showToast("Dashboard refreshed."); }
      catch (error) { showToast(`Refresh incomplete: ${error.message}`, "error"); }

    }
  );


$("#refresh-students")
  ?.addEventListener(
    "click",
    () => {

      loadStudents(
        $("#student-search")
          ?.value
          ?.trim() || ""
      );

    }
  );


$("#refresh-alumni")
  ?.addEventListener(
    "click",
    async () => {

      await loadAlumni();

      await loadAlumniYears();

      await loadUpdateRequests();

      showToast(
        "Alumni data refreshed."
      );

    }
  );


$("#refresh-requests")
  ?.addEventListener(
    "click",
    () => {

      loadUpdateRequests();

    }
  );


$("#refresh-messages")
  ?.addEventListener(
    "click",
    () => {

      loadMessages();

    }
  );


$("#refresh-departments")
  ?.addEventListener(
    "click",
    () => {

      loadManagedContent("departments");

    }
  );


// ============================================================
// NEWS FORM UI
// ============================================================

$("#new-news-button")
  ?.addEventListener(
    "click",
    () => {

      $("#news-form-panel")
        ?.classList.remove(
          "hidden"
        );

    }
  );


$("#close-news-form")
  ?.addEventListener(
    "click",
    () => {

      $("#news-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


$("#cancel-news")
  ?.addEventListener(
    "click",
    () => {

      $("#news-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


// ============================================================
// EVENT FORM UI
// ============================================================

$("#new-event-button")
  ?.addEventListener(
    "click",
    () => {

      $("#event-form-panel")
        ?.classList.remove(
          "hidden"
        );

    }
  );


$("#close-event-form")
  ?.addEventListener(
    "click",
    () => {

      $("#event-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


$("#cancel-event")
  ?.addEventListener(
    "click",
    () => {

      $("#event-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


// ============================================================
// GALLERY FORM UI
// ============================================================

$("#new-gallery-button")
  ?.addEventListener(
    "click",
    () => {

      $("#gallery-form-panel")
        ?.classList.remove(
          "hidden"
        );

    }
  );


$("#close-gallery-form")
  ?.addEventListener(
    "click",
    () => {

      $("#gallery-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


$("#cancel-gallery")
  ?.addEventListener(
    "click",
    () => {

      $("#gallery-form-panel")
        ?.classList.add(
          "hidden"
        );

    }
  );


// ============================================================
// CLASS MODAL
// ============================================================

function openClassModal(
  classData = null
) {

  const modal =
    $("#class-modal");


  if (!modal) return;


  setElementText(
    "#class-modal-title",
    classData
      ? "Edit Class"
      : "Create Class"
  );


  const classId =
    $("#class-id");


  const className =
    $("#class-name");


  const classLevel =
    $("#class-level");


  const classTeacher =
    $("#class-teacher");


  const classDescription =
    $("#class-description");


  if (classId) {

    classId.value =
      classData?.id || "";

  }


  if (className) {

    className.value =
      classData?.name || "";

  }


  if (classLevel) {

    classLevel.value =
      classData?.level || "";

  }


  if (classTeacher) {

    classTeacher.value =
      classData?.classTeacher || "";

  }


  if (classDescription) {

    classDescription.value =
      classData?.description || "";

  }


  modal.hidden = false;

}


function closeClassModal() {

  const modal =
    $("#class-modal");


  if (!modal) return;


  modal.hidden = true;

}


$("#add-class-btn")
  ?.addEventListener(
    "click",
    () => {
      openClassModal();
    }
  );


$("#edit-class-btn")
  ?.addEventListener(
    "click",
    () => {
      if (window.selectedAdminClass) {
        openClassModal(window.selectedAdminClass);
      }
    }
  );

$$("[data-close-class-modal]")
  .forEach(button => {

    button.addEventListener(
      "click",
      closeClassModal
    );

  });


// ============================================================
// CLASS FORM
// ============================================================

$("#class-form")
  ?.addEventListener(
    "submit",
    async event => {
      event.preventDefault();

      const classId = $("#class-id")?.value.trim();
      const payload = {
        name: $("#class-name")?.value.trim(),
        level: $("#class-level")?.value.trim(),
        classTeacher: $("#class-teacher")?.value.trim(),
        description: $("#class-description")?.value.trim()
      };
      const status = classId ? "Updating class..." : "Creating class...";

      setMessage("#class-form-status", status);

      try {
        await api(
          classId
            ? `/api/admin/classes/${encodeURIComponent(classId)}`
            : "/api/admin/classes",
          {
            method: classId ? "PUT" : "POST",
            body: JSON.stringify(payload)
          }
        );

        setMessage(
          "#class-form-status",
          classId ? "Class updated successfully." : "Class created successfully.",
          "success"
        );
        showToast(classId ? "Class updated." : "Class created.");
        closeClassModal();
        await loadClasses();

        if (classId) {
          await openClassDetail(classId);
        }
      } catch (error) {
        setMessage(
          "#class-form-status",
          error.message || "Unable to save class.",
          "error"
        );
        showToast(error.message || "Unable to save class.", "error");
      }
    }
  );

// ============================================================
// STAFF MANAGEMENT
// ============================================================

const staffEndpoint = "/api/admin/staff";
let staffPage = 1;
let staffItems = [];
let staffOptions = { departments: [], accounts: [] };
const staffCanView = () => alumniCan("STAFF_VIEW") || alumniCan("STAFF_MANAGE");
const staffCanManage = () => alumniCan("STAFF_MANAGE");
let staffCreateAttempt = null;

function createStaffCreateAttempt() {
  let storage = null;
  try { storage = sessionStorage; } catch { /* The attempt remains available in memory. */ }
  return window.StaffCreateAttempt.create({
    storage,
    actorId: currentUser?.id,
    createKey: () => crypto.randomUUID()
  });
}

function getStaffCreateAttempt() {
  if (!staffCreateAttempt) staffCreateAttempt = createStaffCreateAttempt();
  return staffCreateAttempt;
}

async function loadStaffOptions() {
  staffOptions = await api(`${staffEndpoint}/options`);
}

function staffAppointmentRow(appointment = {}) {
  const departmentOptions = staffOptions.departments.map(department => `<option value="${escapeHTML(department.id)}" ${department.id === appointment.departmentId ? "selected" : ""}>${escapeHTML(department.name)}</option>`).join("");
  return `<fieldset class="staff-appointment-row" data-appointment-id="${escapeHTML(appointment.id || "")}">
    <legend>Position / responsibility</legend>
    <div class="form-grid">
      <label><span>Position</span><input data-appointment-field="position" maxlength="160" value="${escapeHTML(appointment.position || "")}" required></label>
      <label><span>Department</span><select data-appointment-field="departmentId"><option value="">No department</option>${departmentOptions}</select></label>
      <label><span>Department label <small>(optional)</small></span><input data-appointment-field="departmentLabel" maxlength="120" value="${escapeHTML(appointment.departmentLabel || "")}"></label>
      <label><span>Subjects <small>(comma separated)</small></span><input data-appointment-field="subjects" maxlength="1000" value="${escapeHTML((appointment.subjects || []).join(", "))}"></label>
      <label><span>Start date</span><input data-appointment-field="startDate" type="date" value="${escapeHTML(appointment.startDate ? String(appointment.startDate).slice(0, 10) : "")}"></label>
      <label><span>End date</span><input data-appointment-field="endDate" type="date" value="${escapeHTML(appointment.endDate ? String(appointment.endDate).slice(0, 10) : "")}"></label>
      <label><span>Start year</span><input data-appointment-field="startYear" type="number" min="1000" max="9999" value="${escapeHTML(appointment.startYear ?? "")}"></label>
      <label><span>End year</span><input data-appointment-field="endYear" type="number" min="1000" max="9999" value="${escapeHTML(appointment.endYear ?? "")}"></label>
      <label><span>Approximate period</span><input data-appointment-field="approximatePeriod" maxlength="120" value="${escapeHTML(appointment.approximatePeriod || "")}"></label>
      <label><span>Historical label</span><input data-appointment-field="historicalLabel" maxlength="160" value="${escapeHTML(appointment.historicalLabel || "")}"></label>
    </div>
    <label class="check-row"><input data-appointment-field="isCurrent" type="checkbox" ${appointment.isCurrent ? "checked" : ""}><span>Current responsibility</span></label>
    <button type="button" class="button danger staff-remove-appointment">Remove position</button>
  </fieldset>`;
}

function renderStaff() {
  const host = $("#staff-list");
  if (!host) return;
  if (!staffItems.length) { host.innerHTML = '<p class="empty-state">No staff profiles match this search.</p>'; return; }
  host.innerHTML = `<div class="table-wrap"><table class="data-table staff-table"><thead><tr><th>Staff member</th><th>Employment</th><th>Verification</th><th>Positions and departments</th><th>Portal account</th><th>Actions</th></tr></thead><tbody>${staffItems.map(item => {
    const positions = (item.appointments || []).map(appointment => `<li><strong>${escapeHTML(appointment.position)}</strong><small>${escapeHTML(appointment.department?.name || appointment.departmentLabel || "No department")}${appointment.isCurrent ? " · Current" : ""}${appointment.startYear || appointment.endYear ? ` · ${escapeHTML(appointment.startYear || "?")}–${escapeHTML(appointment.endYear || (appointment.isCurrent ? "present" : "?"))}` : ""}</small></li>`).join("") || '<li class="muted">No positions recorded</li>';
    const account = item.user
      ? `<span class="status-badge ${item.user.isActive ? "active" : "inactive"}">${item.user.isActive ? "Active" : "Inactive"}</span><small>${escapeHTML(item.user.username || item.user.email || "Staff account")}</small>${item.user.mustChangePassword ? "<small>Password change required</small>" : ""}${staffCanManage() ? `<button type="button" class="table-action" data-staff-account-action="reset-password" data-staff-id="${escapeHTML(item.id)}">Reset password</button><button type="button" class="table-action" data-staff-account-action="${item.user.isActive ? "deactivate" : "activate"}" data-staff-id="${escapeHTML(item.id)}">${item.user.isActive ? "Deactivate" : "Activate"}</button>` : ""}`
      : `<span class="muted">Not created</span>${staffCanManage() ? `<button type="button" class="table-action" data-staff-account-action="create" data-staff-id="${escapeHTML(item.id)}">Create account</button>` : ""}`;
    return `<tr><td><strong>${escapeHTML(item.fullName)}</strong><small>${escapeHTML(item.formerStaffId)}</small>${item.formerName ? `<small>Formerly ${escapeHTML(item.formerName)}</small>` : ""}</td><td><span class="status-badge ${String(item.employmentStatus).toLowerCase()}">${escapeHTML(item.employmentStatus)}</span></td><td><span class="status-badge ${String(item.verificationStatus).toLowerCase()}">${escapeHTML(item.verificationStatus.replaceAll("_", " "))}</span></td><td><ul class="staff-position-list">${positions}</ul></td><td>${account}</td><td><button type="button" class="button secondary" data-staff-open="${escapeHTML(item.id)}">${staffCanManage() ? "Edit" : "Details"}</button></td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function renderStaffPagination(data) {
  const host = $("#staff-pagination");
  if (!host) return;
  host.innerHTML = data.pages > 1 ? `<button class="button secondary" type="button" data-staff-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button><span>Page ${data.page} of ${data.pages} · ${data.total} staff profiles</span><button class="button secondary" type="button" data-staff-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""}>Next</button>` : "";
}

async function loadStaff(page = staffPage) {
  const host = $("#staff-list");
  if (!staffCanView()) { if (host) host.innerHTML = '<p class="empty-state">You do not have access to staff records.</p>'; return; }
  staffPage = page;
  if (host) host.innerHTML = '<div class="list-loading">Loading staff...</div>';
  const params = new URLSearchParams({ page: String(page), pageSize: "30" });
  const q = $("#staff-search")?.value.trim();
  const employmentStatus = $("#staff-employment-filter")?.value;
  const verificationStatus = $("#staff-verification-filter")?.value;
  if (q) params.set("q", q);
  if (employmentStatus) params.set("employmentStatus", employmentStatus);
  if (verificationStatus) params.set("verificationStatus", verificationStatus);
  try {
    const result = await api(`${staffEndpoint}?${params}`);
    staffItems = result.items;
    if ($("#staff-count")) $("#staff-count").textContent = `${result.total} staff profile${result.total === 1 ? "" : "s"}`;
    renderStaff();
    renderStaffPagination(result);
  } catch (error) {
    if (host) host.innerHTML = `<p class="empty-state error">${escapeHTML(error.message || "Unable to load staff.")}</p>`;
  }
}

function collectStaffAppointments() {
  return [...$("#staff-appointments").querySelectorAll(".staff-appointment-row")].map(row => {
    const value = field => row.querySelector(`[data-appointment-field="${field}"]`);
    return {
      ...(row.dataset.appointmentId ? { id: row.dataset.appointmentId } : {}),
      position: value("position").value.trim(),
      departmentId: value("departmentId").value || null,
      departmentLabel: value("departmentLabel").value.trim() || null,
      subjects: value("subjects").value.split(",").map(subject => subject.trim()).filter(Boolean),
      startDate: value("startDate").value || null,
      endDate: value("endDate").value || null,
      startYear: value("startYear").value || null,
      endYear: value("endYear").value || null,
      approximatePeriod: value("approximatePeriod").value.trim() || null,
      historicalLabel: value("historicalLabel").value.trim() || null,
      isCurrent: value("isCurrent").checked
    };
  }).filter(appointment => appointment.position);
}

function showStaffForm(profile = null) {
  const form = $("#staff-form");
  const panel = $("#staff-form-panel");
  if (!form || !panel || !staffCanView()) return;
  form.reset();
  form.elements.id.value = profile?.id || "";
  form.elements.fullName.value = profile?.fullName || "";
  form.elements.formerName.value = profile?.formerName || "";
  form.elements.employmentStatus.value = profile?.employmentStatus || "FORMER";
  form.elements.verificationStatus.value = profile?.verificationStatus || "PENDING";
  form.elements.biography.value = profile?.biography || "";
  form.elements.memories.value = profile?.memories || "";
  form.elements.isPublic.checked = profile?.isPublic === true;
  form.elements.publicName.checked = profile?.publicName === true;
  form.elements.publicServiceHistory.checked = profile?.publicServiceHistory === true;
  form.elements.publicBiography.checked = profile?.publicBiography === true;
  if (!profile) {
    getStaffCreateAttempt().begin();
  }
  const accountSelect = form.elements.userId;
  accountSelect.innerHTML = '<option value="">No account linked</option>' + staffOptions.accounts.map(account => `<option value="${escapeHTML(account.id)}" ${account.linked && account.id !== profile?.user?.id ? "disabled" : ""}>${escapeHTML(account.username || account.email || account.id)}${account.linked && account.id !== profile?.user?.id ? " · linked to another profile" : ""}</option>`).join("");
  if (profile?.user && !staffOptions.accounts.some(account => account.id === profile.user.id)) accountSelect.insertAdjacentHTML("beforeend", `<option value="${escapeHTML(profile.user.id)}">${escapeHTML(profile.user.username || profile.user.email || profile.user.id)} · linked</option>`);
  accountSelect.value = profile?.user?.id || "";
  const provisionField = $("#staff-provision-account-field");
  if (provisionField) provisionField.hidden = !staffCanManage() || Boolean(profile?.user);
  if (form.elements.provisionPortalAccount) form.elements.provisionPortalAccount.checked = false;
  const appointmentHost = $("#staff-appointments");
  appointmentHost.innerHTML = (profile?.appointments || []).map(staffAppointmentRow).join("");
  if (profile && !(profile.appointments || []).length) appointmentHost.innerHTML = '<p class="muted staff-no-appointments">No positions recorded.</p>';
  const canManage = staffCanManage();
  for (const element of form.querySelectorAll("input, select, textarea")) element.disabled = !canManage;
  for (const button of form.querySelectorAll("button")) button.hidden = !canManage;
  const abandonButton = $("#abandon-staff-create");
  if (abandonButton) abandonButton.hidden = !canManage || Boolean(profile);
  $("#staff-form-title").textContent = profile ? (canManage ? "Edit staff profile" : "Staff profile details") : "Add staff profile";
  $("#staff-form-kicker").textContent = profile?.formerStaffId || "STAFF PROFILE";
  panel.classList.remove("hidden");
  if (canManage) form.elements.fullName.focus();
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function openStaffProfile(id) {
  try { showStaffForm(await api(`${staffEndpoint}/${encodeURIComponent(id)}`)); }
  catch (error) { showToast(error.message || "Unable to load staff profile.", "error"); }
}

function initializeStaffManagement() {
  const section = $("#section-staff");
  const nav = document.querySelector('[data-section="staff"]');
  const canView = staffCanView();
  if (section) section.hidden = !canView;
  if (nav) nav.hidden = !canView;
  if (!canView) return;
  const form = $("#staff-form");
  $("#add-staff-button")?.addEventListener("click", () => showStaffForm());
  $("#close-staff-form")?.addEventListener("click", () => $("#staff-form-panel").classList.add("hidden"));
  $("#cancel-staff-form")?.addEventListener("click", () => $("#staff-form-panel").classList.add("hidden"));
  $("#abandon-staff-create")?.addEventListener("click", () => {
    if (staffSaveInProgress || !staffCanManage()) return;
    if (form.elements.id.value) return;
    getStaffCreateAttempt().abandon();
    showStaffForm();
    setMessage("#staff-form-status", "The previous attempt was abandoned. A new creation attempt is ready.");
  });
  $("#add-staff-appointment")?.addEventListener("click", () => {
    $("#staff-appointments .staff-no-appointments")?.remove();
    $("#staff-appointments").insertAdjacentHTML("beforeend", staffAppointmentRow());
  });
  $("#staff-appointments")?.addEventListener("click", event => {
    const remove = event.target.closest(".staff-remove-appointment");
    if (remove) remove.closest(".staff-appointment-row")?.remove();
  });
  form?.elements.userId?.addEventListener("change", () => {
    const provisionField = $("#staff-provision-account-field");
    if (provisionField) provisionField.hidden = Boolean(form.elements.userId.value);
  });
  $("#staff-list")?.addEventListener("click", event => {
    const button = event.target.closest("[data-staff-open]");
    if (button) openStaffProfile(button.dataset.staffOpen);
    const accountButton = event.target.closest("[data-staff-account-action]");
    if (accountButton) {
      accountButton.disabled = true;
      const action = accountButton.dataset.staffAccountAction;
      const base = `/api/admin/staff/${encodeURIComponent(accountButton.dataset.staffId)}/account`;
      api(`${base}${action === "create" ? "" : `/${action}`}`, { method: "POST", body: "{}" }).then(result => {
        if (result.initialCredentials) showAccountCredentials("Staff portal credentials", [{ name: staffItems.find(item => item.id === accountButton.dataset.staffId)?.fullName || "Staff", ...result.initialCredentials }]);
        showToast("Staff portal account updated."); return loadStaff(staffPage);
      }).catch(error => { accountButton.disabled = false; showToast(error.message, "error"); });
    }
  });
  $("#staff-pagination")?.addEventListener("click", event => {
    const button = event.target.closest("[data-staff-page]");
    if (button && !button.disabled) loadStaff(Number(button.dataset.staffPage));
  });
  $("#refresh-staff")?.addEventListener("click", () => loadStaff(1));
  $("#staff-employment-filter")?.addEventListener("change", () => loadStaff(1));
  $("#staff-verification-filter")?.addEventListener("change", () => loadStaff(1));
  let timer;
  $("#staff-search")?.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => loadStaff(1), 250); });
  let staffSaveInProgress = false;
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    if (staffSaveInProgress) return;
    if (!staffCanManage()) return showToast("You do not have permission to manage staff.", "error");
    const payload = {
      fullName: form.elements.fullName.value.trim(),
      formerName: form.elements.formerName.value.trim() || null,
      employmentStatus: form.elements.employmentStatus.value,
      verificationStatus: form.elements.verificationStatus.value,
      userId: form.elements.userId.value || null,
      biography: form.elements.biography.value.trim() || null,
      memories: form.elements.memories.value.trim() || null,
      isPublic: form.elements.isPublic.checked,
      publicName: form.elements.publicName.checked,
      publicServiceHistory: form.elements.publicServiceHistory.checked,
      publicBiography: form.elements.publicBiography.checked,
      appointments: collectStaffAppointments()
    };
    let id = form.elements.id.value;
    const submitButton = form.querySelector('button[type="submit"]');
    let headers;
    if (!id) {
      headers = { "Idempotency-Key": getStaffCreateAttempt().begin() };
    }
    staffSaveInProgress = true;
    if (submitButton) submitButton.disabled = true;
    try {
      setMessage("#staff-form-status", id ? "Saving staff profile..." : "Creating staff profile...");
      const saved = await api(id ? `${staffEndpoint}/${encodeURIComponent(id)}` : staffEndpoint, { method: id ? "PUT" : "POST", body: JSON.stringify(payload), ...(headers ? { headers } : {}) });
      if (!id) {
        getStaffCreateAttempt().complete();
        id = saved.id;
        form.elements.id.value = saved.id;
        $("#staff-form-title").textContent = "Edit staff profile";
        $("#staff-form-kicker").textContent = saved.formerStaffId || "STAFF PROFILE";
      }
      if (form.elements.provisionPortalAccount.checked && !payload.userId && !saved.user) {
        const provisioned = await api(`${staffEndpoint}/${encodeURIComponent(saved.id)}/account`, { method: "POST", body: "{}" });
        if (provisioned.initialCredentials) showAccountCredentials("Staff portal credentials", [{ name: saved.fullName, ...provisioned.initialCredentials }]);
      }
      $("#staff-form-panel").classList.add("hidden");
      showToast(`Staff profile ${id ? "updated" : "created"}.`);
      await loadStaff(staffPage);
    } catch (error) {
      setMessage("#staff-form-status", error.message || "Unable to save staff profile.", "error");
    } finally {
      staffSaveInProgress = false;
      if (submitButton) submitButton.disabled = false;
    }
  });
  (async () => {
    try { await loadStaffOptions(); await loadStaff(); }
    catch (error) { const host = $("#staff-list"); if (host) host.innerHTML = `<p class="empty-state error">${escapeHTML(error.message || "Unable to load staff options.")}</p>`; }
  })();
}


// ============================================================
// LOGOUT
// ============================================================

$("#logout")
  ?.addEventListener(
    "click",
    async () => {
      if (teacherDraftIsDirty()) {
        try { await flushTeacherDraft(); }
        catch (error) {
          if (!confirm(`The latest score draft could not be saved. ${error.message} Sign out anyway?`)) return;
        }
      }
      if (!confirm("Are you sure you want to sign out?")) return;


      try {

        await api(
          "/api/auth/logout",
          {
            method: "POST"
          }
        );

      } catch {

        // Leave admin area even
        // if server logout fails.

      }


      window.location.href =
        "admin/login.html";

    }
  );


// ============================================================
// INITIALIZATION
// ============================================================

const resultState = { periods: [], teacherPeriods: [], subjects: [], assignments: [], roster: null, draftSavedSignature: null, draftSavePromise: null, runDraftSave: createSingleFlight(), draftSaveTimer: null, submissionInFlight: false };
const resultTermName = value => ({ FIRST: "First term", SECOND: "Second term", THIRD: "Third term" }[value] || value);
const resultStatus = value => ({ DRAFT: "Draft", SUBMITTED: "Submitted", RETURNED: "Returned", APPROVED: "Approved" }[value] || value || "Not started");
const resultStatusClass = value => String(value || "not-started").toLowerCase().replace(/[^a-z-]/g, "-");
const resultOption = (item, label) => `<option value="${escapeHTML(item.id)}">${escapeHTML(label)}</option>`;

function setSelectOptions(selector, items, label, placeholder = "Select…") {
  const select = typeof selector === "string" ? $(selector) : selector; if (!select) return;
  const previous = select.value;
  select.innerHTML = `<option value="">${placeholder}</option>${items.map(item => resultOption(item, label(item))).join("")}`;
  if (items.some(item => item.id === previous)) select.value = previous;
}

function resultCanManage() { return alumniCan("ACADEMICS_MANAGE"); }
function resultCanReview() { return alumniCan("RESULTS_REVIEW"); }

async function loadResultPeriods() {
  resultState.periods = await api("/api/admin/results/periods");
  const opts = resultState.periods.map(period => ({ ...period, id: period.id, label: `${period.session?.name || "Session"} · ${resultTermName(period.term)}` }));
  for (const selector of ["#teacher-period-select", "#broadsheet-period-select", "#printing-period-select", '#result-exemption-form [name="periodId"]']) setSelectOptions(selector, opts, item => item.label, "Choose a result period");
  for (const selector of ["#promotion-period-select"]) setSelectOptions(selector, opts, item => item.label, "Choose a result period");
  const list = $("#result-period-list");
  if (list) list.innerHTML = resultState.periods.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Session</th><th>Term</th><th>Created</th></tr></thead><tbody>${resultState.periods.map(p => `<tr><td>${escapeHTML(p.session?.name)}</td><td>${escapeHTML(resultTermName(p.term))}</td><td>${escapeHTML(formatDate(p.createdAt))}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No result periods have been created.</p>';
}

async function loadResultRequirements(classId) {
  const host = $("#result-requirements-checks"); if (!host) return;
  if (!resultState.subjects.length) resultState.subjects = await api("/api/admin/results/subjects");
  setSelectOptions('#result-assignment-form [name="subjectId"]', resultState.subjects.filter(subject => subject.isActive), subject => subject.name, "Choose subject");
  const subjectList = $("#result-subject-list");
  if (subjectList) subjectList.innerHTML = resultState.subjects.length ? `<ul class="result-subject-list">${resultState.subjects.map(s => `<li><span>${escapeHTML(s.name)}${s.code ? ` · ${escapeHTML(s.code)}` : ""}</span><span class="result-status ${s.isActive ? "approved" : "draft"}">${s.isActive ? "Active" : "Inactive"}</span></li>`).join("")}</ul>` : '<p class="empty-state">No subjects are configured.</p>';
  let selected = new Set();
  if (classId) {
    const sessionId = $("#result-requirements-form [name=sessionId]")?.value;
    const rows = await api(`/api/admin/results/classes/${encodeURIComponent(classId)}/subjects`);
    selected = new Set(rows.filter(row => !sessionId || row.sessionId === sessionId).map(row => row.subjectId));
  }
  host.innerHTML = resultState.subjects.filter(s => s.isActive).map(subject => `<label class="check-row"><input type="checkbox" name="subjectId" value="${escapeHTML(subject.id)}" ${selected.has(subject.id) ? "checked" : ""}><span>${escapeHTML(subject.name)}${subject.code ? ` (${escapeHTML(subject.code)})` : ""}</span></label>`).join("") || '<p class="muted">No active subjects are available.</p>';
  await loadTc1CurriculumAvailability(classId, $("#result-requirements-form [name=sessionId]")?.value);
}

async function loadTc1CurriculumAvailability(classId, sessionId) {
  const panel = $("#tc1-curriculum-availability-panel"), host = $("#tc1-curriculum-availability-list");
  if (!panel || !host) return;
  const isAdmin = currentUser?.role === "ADMIN";
  panel.hidden = !isAdmin || !classId || !sessionId;
  if (panel.hidden) return;
  try {
    const data = await api(`/api/admin/results/classes/${encodeURIComponent(classId)}/curriculum/tc1-first-term/availability?sessionId=${encodeURIComponent(sessionId)}`);
    host.innerHTML = `<div class="table-wrap"><table class="data-table"><thead><tr><th>Compulsory subject</th><th>Availability</th><th>Score-entry workflow</th><th>Marksheet workflow</th><th>Score-entry progress</th><th>Submission / publication</th><th>Latest audit</th><th>Action</th></tr></thead><tbody>${data.subjects.map(row => {
      const history = row.history?.length ? `<ul>${row.history.map(change => `<li>${escapeHTML(change.newIsOffered ? "Marked offered" : "Marked not offered")} · ${escapeHTML(change.reason)}<small>${escapeHTML(change.actor?.username || change.actor?.email || "Admin")} · ${escapeHTML(formatDateTime(change.createdAt))}</small></li>`).join("")}</ul>` : "No changes recorded";
      const availabilityLabel = { OFFERED: "Offered", NOT_OFFERED: "Not Offered", NOT_REVIEWED: "Not Yet Reviewed" }[row.availabilityStatus] || "Not Yet Reviewed";
      const availabilityClass = row.availabilityStatus === "NOT_OFFERED" ? "draft" : row.availabilityStatus === "NOT_REVIEWED" ? "not-started" : "approved";
      const workflow = row.configured ? "Curriculum included" : "Apply curriculum first";
      const scoreEntry = row.scoreEntryIncluded ? "Included · primary assignment set" : !row.configured ? "Not included · curriculum not applied" : row.availabilityStatus === "NOT_OFFERED" ? "Not offered" : "Not included · no primary assignment";
      const marksheet = row.marksheetIncluded ? row.marksheetUsesCurriculumFallback ? "Included · configured curriculum fallback" : `Included · ${row.registeredStudentCount} registered` : !row.configured ? "Not included · curriculum not applied" : row.availabilityStatus === "NOT_OFFERED" ? "Not offered" : "Not included · no subject registrations";
      const progressLabel = { NOT_OFFERED: "Not offered", NO_RESULT_PERIOD: "No First Term result period", NO_SUBJECT_REGISTRATIONS: "No students registered for this subject", NO_ACTIVE_STUDENTS: "No active students", NO_SCORES_ENTERED: `No scores entered yet · 0/${row.expectedStudentCount}`, INCOMPLETE: `Incomplete score entry · ${row.studentsWithCompleteScores}/${row.expectedStudentCount} complete; ${row.studentsWithScores} with scores`, COMPLETE: `Complete score entry · ${row.studentsWithCompleteScores}/${row.expectedStudentCount}` }[row.scoreEntryActivity] || "Unavailable";
      const results = `${escapeHTML(row.submissionStatus ? resultStatus(row.submissionStatus) : "No submission")}${row.resultsPublished ? " · Class results published" : " · Not published"}`;
      return `<tr><td>${escapeHTML(row.subjectName)}</td><td><span class="result-status ${availabilityClass}">${availabilityLabel}</span></td><td>${escapeHTML(scoreEntry)}<small>${escapeHTML(workflow)}</small></td><td>${escapeHTML(marksheet)}</td><td>${escapeHTML(progressLabel)}${row.studentsWithScores == null ? "" : `<small>${escapeHTML(row.studentsWithScores)} student(s) have at least one recorded score.</small>`}</td><td>${results}</td><td>${history}</td><td>${row.configured ? `<button class="button secondary" type="button" data-tc1-availability-subject="${escapeHTML(row.subjectId)}" data-next-offered="${row.availabilityStatus === "OFFERED" ? "false" : "true"}">${row.availabilityStatus === "OFFERED" ? "Mark Not Offered" : "Confirm Offered"}</button>` : "Apply curriculum first"}</td></tr>`;
    }).join("")}</tbody></table></div>`;
    setMessage("#tc1-curriculum-availability-status", "Availability changes are audited and blocked after registrations, marks, submissions, or publication exist.", "info");
  } catch (error) {
    host.innerHTML = "";
    setMessage("#tc1-curriculum-availability-status", error.message || "Unable to load TC1 subject availability.", "error");
  }
}

async function loadResultAssignments() {
  const [assignments, staffResult] = await Promise.all([api("/api/admin/results/assignments"), api("/api/admin/staff?employmentStatus=CURRENT&pageSize=100")]);
  resultState.assignments = assignments;
  const profiles = staffResult.items || [];
  setSelectOptions('#result-assignment-form [name="staffProfileId"]', profiles, item => item.fullName);
  const host = $("#result-assignment-list");
  if (host) host.innerHTML = assignments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Class</th><th>Subject</th><th>Session</th><th>Teacher</th><th>Result-entry teacher</th><th></th></tr></thead><tbody>${assignments.map(a => `<tr><td>${escapeHTML(a.class?.name)}</td><td>${escapeHTML(a.subject?.name)}</td><td>${escapeHTML(a.session?.name)}</td><td>${escapeHTML(a.staffProfile?.fullName)}</td><td><span class="result-status ${a.isPrimary ? "approved" : "draft"}">${a.isPrimary ? "Primary" : "Supporting"}</span></td><td>${a.isPrimary ? "" : `<button class="button secondary" data-primary-assignment="${escapeHTML(a.id)}" type="button">Make primary</button>`}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No teaching assignments found.</p>';
  if (currentUser?.role === "ADMIN") setSelectOptions("#teacher-assignment-select", assignments.filter(a => a.subject?.isActive).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary)), a => `${a.class?.name} · ${a.subject?.name} · ${a.session?.name} · ${a.isPrimary ? "Primary" : "Supporting"}`, "Choose assignment");
  refreshTeacherArmFilter();
}

function renderTeacherRoster(data) {
  resultState.roster = data;
  const host = $("#teacher-roster"); if (!host) return;
  const locked = Boolean(data.submission) && !["DRAFT", "RETURNED"].includes(data.submission.status);
  host.innerHTML = `<div class="section-intro"><div><h3>${escapeHTML(data.assignment.class.name)} · ${escapeHTML(data.assignment.subject.name)}</h3><p>${escapeHTML(data.period.session?.name)} · ${escapeHTML(resultTermName(data.period.term))} · <span class="result-status ${resultStatusClass(data.submission?.status)}">${escapeHTML(resultStatus(data.submission?.status))}</span></p></div><span>${data.roster.length} students</span></div><div class="table-wrap"><table class="data-table result-entry-table"><thead><tr><th>Student</th><th>Attendance</th><th>CA1 / ${data.assessmentPolicy.caMaxima[0]}</th><th>CA2 / ${data.assessmentPolicy.caMaxima[1]}</th><th>CA3 / ${data.assessmentPolicy.caMaxima[2]}</th><th>CA4 / ${data.assessmentPolicy.caMaxima[3]}</th><th>CA subtotal / ${data.assessmentPolicy.caMaxima.reduce((a,b)=>a+b,0)}</th><th>Examination / ${data.assessmentPolicy.examinationMaximum}</th><th>Total / ${data.assessmentPolicy.totalMaximum}</th></tr></thead><tbody>${data.roster.map(row => { const result = row.result || {}, absent = result.attendance === "ABSENT", disabled = locked || absent; const input = (index, key) => `<input data-result-ca-component="${index}" class="${result[key] == null ? "score-input-missing" : ""}" title="${result[key] == null ? "Missing score" : "Recorded score"}" type="number" min="0" max="${data.assessmentPolicy.caMaxima[index-1]}" step="1" inputmode="numeric" aria-label="CA${index} score out of ${data.assessmentPolicy.caMaxima[index-1]} for ${escapeHTML(studentFullName(row))}" value="${result[key] ?? ""}" ${disabled ? "disabled" : ""}>`; return `<tr data-enrollment="${escapeHTML(row.enrollmentId)}" ${result.caScore != null && ![result.ca1Score, result.ca2Score, result.ca3Score, result.ca4Score].some(value => value != null) ? `data-result-legacy-ca="${escapeHTML(result.caScore)}"` : ""}><td><strong>${escapeHTML(studentFullName(row))}</strong><small>${escapeHTML(row.studentId || "")}</small></td><td><select data-result-attendance aria-label="Attendance for ${escapeHTML(studentFullName(row))}" ${locked ? "disabled" : ""}><option value="PRESENT" ${!absent ? "selected" : ""}>Present</option><option value="ABSENT" ${absent ? "selected" : ""}>Absent</option></select></td><td>${input(1,"ca1Score")}</td><td>${input(2,"ca2Score")}</td><td>${input(3,"ca3Score")}</td><td>${input(4,"ca4Score")}</td><td data-result-ca-subtotal>${absent ? "Absent" : result.caScore == null ? "Not entered" : `${escapeHTML(result.caScore)}${trLegacy(result)}`}</td><td><input data-result-exam class="${result.examScore == null ? "score-input-missing" : ""}" title="${result.examScore == null ? "Missing score" : "Recorded score"}" type="number" min="0" max="${data.assessmentPolicy.examinationMaximum}" step="1" inputmode="numeric" aria-label="Examination score out of ${data.assessmentPolicy.examinationMaximum} for ${escapeHTML(studentFullName(row))}" value="${result.examScore ?? ""}" ${disabled ? "disabled" : ""}></td><td data-result-total>${absent ? "Absent" : result.totalScore == null ? "Not entered" : escapeHTML(result.totalScore)}</td></tr>`; }).join("")}</tbody></table></div><p class="muted">Blank CA and examination cells are missing scores, not zero. CA subtotals and totals update as you type; the server validates and recalculates them when saved.</p><div class="form-actions"><button class="button secondary" type="button" data-save-result-draft ${locked ? "disabled" : ""}>Save draft</button><button class="button" type="button" data-submit-results ${locked ? "disabled" : ""}>Submit for review</button></div>`;
  const resultByEnrollment = new Map(data.roster.map(row => [row.enrollmentId, row.result || null]));
  for (const tr of host.querySelectorAll("tr[data-enrollment]")) {
    const result = resultByEnrollment.get(tr.dataset.enrollment);
    tr.dataset.resultPresent = String(Boolean(result));
    tr.dataset.resultUpdatedAt = result?.updatedAt ? new Date(result.updatedAt).toISOString() : "";
  }
  resultState.draftSavedSignature = JSON.stringify(teacherEntries());
  host.insertAdjacentHTML("beforeend", `<p id="teacher-draft-state" class="form-status ${locked ? "" : "success"}" role="status" aria-live="polite">${locked ? `This submission is ${escapeHTML(resultStatus(data.submission.status).toLowerCase())} and cannot be edited.` : data.submission ? "Draft loaded from the server. New edits are protected by automatic draft saving." : "New score sheet. Entered marks are automatically saved as a validated server draft."}</p>`);
  setElementText("#teacher-result-status", locked ? `This submission is ${resultStatus(data.submission.status).toLowerCase()} and cannot be edited.` : "Server drafts are saved automatically and can be recovered by reopening this class, subject and period.");
}

function updateTeacherScorePreview(row, policy = resultState.roster?.assessmentPolicy) {
  if (!row || !policy) return;
  const attendance = row.querySelector("[data-result-attendance]")?.value;
  const subtotalCell = row.querySelector("[data-result-ca-subtotal]");
  const totalCell = row.querySelector("[data-result-total]");
  if (attendance === "ABSENT") {
    if (subtotalCell) subtotalCell.textContent = "Absent";
    if (totalCell) totalCell.textContent = "Absent";
    return;
  }
  const caInputs = [...row.querySelectorAll("[data-result-ca-component]")];
  const caValues = caInputs.map(input => input.value === "" ? null : Number(input.value));
  const caComplete = caValues.length === 4 && caValues.every((value, index) => Number.isInteger(value) && value >= 0 && value <= policy.caMaxima[index]);
  const subtotal = caComplete ? caValues.reduce((sum, value) => sum + value, 0) : null;
  if (subtotalCell) subtotalCell.textContent = subtotal == null ? "Not entered" : String(subtotal);
  const examInput = row.querySelector("[data-result-exam]");
  const exam = examInput?.value === "" ? null : Number(examInput?.value);
  const examValid = Number.isInteger(exam) && exam >= 0 && exam <= policy.examinationMaximum;
  if (totalCell) totalCell.textContent = subtotal != null && examValid ? String(subtotal + exam) : "Not entered";
}

function trLegacy(result) { return result.caScore != null && [result.ca1Score, result.ca2Score, result.ca3Score, result.ca4Score].some(value => value == null) ? " · saved aggregate" : ""; }

function teacherEntries() {
  return [...document.querySelectorAll("#teacher-roster tr[data-enrollment]")].map(tr => {
    const attendance = tr.querySelector("[data-result-attendance]").value;
    const entry = { enrollmentId: tr.dataset.enrollment, expectedResultPresent: tr.dataset.resultPresent === "true", expectedResultUpdatedAt: tr.dataset.resultUpdatedAt || null, attendance, examScore: attendance === "ABSENT" || tr.querySelector("[data-result-exam]").value === "" ? null : Number(tr.querySelector("[data-result-exam]").value) };
    const inputs = [...tr.querySelectorAll("[data-result-ca-component]")];
    if (attendance !== "ABSENT" && inputs.some(input => input.value !== "")) {
      inputs.forEach(input => { entry[`ca${input.dataset.resultCaComponent}Score`] = input.value === "" ? null : Number(input.value); });
    } else if (attendance !== "ABSENT" && tr.dataset.resultLegacyCa != null) entry.caScore = Number(tr.dataset.resultLegacyCa);
    else inputs.forEach(input => { entry[`ca${input.dataset.resultCaComponent}Score`] = null; });
    return entry;
  });
}

function scheduleTeacherDraftSave() {
  if (!hasOpenScoreRoster() || !resultState.roster || resultState.submissionInFlight) return;
  const entries = teacherEntries(), signature = JSON.stringify(entries);
  if (resultState.draftSavedSignature != null && sameDraft(entries, JSON.parse(resultState.draftSavedSignature))) { setElementText("#teacher-draft-state", "All changes saved.", "success"); return; }
  setElementText("#teacher-draft-state", "Unsaved changes · saving draft…", "info");
  clearTimeout(resultState.draftSaveTimer);
  resultState.draftSaveTimer = setTimeout(() => saveTeacherDraft({ automatic: true }).catch(() => {}), 1400);
}

async function saveTeacherDraft({ automatic = false } = {}) {
  if (resultState.draftSavePromise) return resultState.draftSavePromise;
  const assignmentId = resultState.roster?.assignment?.id || $("#teacher-assignment-select")?.value;
  const periodId = resultState.roster?.period?.id || $("#teacher-period-select")?.value;
  if (!assignmentId || !periodId || !hasOpenScoreRoster()) throw new Error("Open a score-entry roster before saving.");
  const entries = teacherEntries(), signature = JSON.stringify(entries);
  if (signature === resultState.draftSavedSignature) return { unchanged: true };
  setElementText("#teacher-draft-state", automatic ? "Saving draft to server…" : "Saving draft…", "info");
  resultState.draftSavePromise = resultState.runDraftSave(() => api(`/api/teacher/results/assignments/${encodeURIComponent(assignmentId)}/periods/${encodeURIComponent(periodId)}/draft${resultState.roster?.arm ? `?arm=${encodeURIComponent(resultState.roster.arm)}` : ""}`, { method: "PUT", body: JSON.stringify({ entries }) }))
    .then(saved => {
      for (const version of saved.resultVersions || []) {
        const tr = [...document.querySelectorAll("#teacher-roster tr[data-enrollment]")].find(row => row.dataset.enrollment === version.enrollmentId);
        if (tr) { tr.dataset.resultPresent = "true"; tr.dataset.resultUpdatedAt = version.updatedAt ? new Date(version.updatedAt).toISOString() : ""; }
      }
      resultState.draftSavedSignature = signature;
      const stillDirty = !sameDraft(teacherEntries(), entries);
      setElementText("#teacher-draft-state", stillDirty ? "Saved snapshot; newer edits are still unsaved." : "Draft saved securely on the server.", stillDirty ? "info" : "success");
      if (stillDirty) scheduleTeacherDraftSave();
      return saved;
    })
    .catch(error => {
      setElementText("#teacher-draft-state", `Draft save failed. Your entered values remain on this page. ${error.message}`, "error");
      if (error.status === 409) $("#teacher-draft-state")?.insertAdjacentHTML("afterend", '<button class="button secondary" type="button" data-reload-result-roster>Load latest saved scores</button>');
      throw error;
    })
    .finally(() => { resultState.draftSavePromise = null; });
  return resultState.draftSavePromise;
}

async function flushTeacherDraft() {
  while (teacherDraftIsDirty()) await saveTeacherDraft();
}

function refreshTeacherArmFilter() {
  const assignment = resultState.assignments.find(row => row.id === $("#teacher-assignment-select")?.value);
  const className = String(assignment?.class?.name || "").replace(/\s+/g, "").toUpperCase();
  const allowed = /^TC[12]$/.test(className);
  const wrap = $("#teacher-arm-filter-wrap");
  if (wrap) wrap.hidden = !allowed;
  if (!allowed && $("#teacher-arm-select")) $("#teacher-arm-select").value = "";
}

async function openTeacherRoster() {
  if (teacherDraftIsDirty()) await flushTeacherDraft();
  const assignmentId = $("#teacher-assignment-select")?.value, periodId = $("#teacher-period-select")?.value;
  if (!assignmentId) throw new Error(currentUser?.role === "ADMIN" ? "No teaching assignment is available. Create an assignment in Results → Teaching assignments." : "No primary teaching assignment is selected. Ask an Admin to assign your class and subject.");
  if (!periodId) throw new Error("No result period is selected for this assignment. Create a result period for its academic session, then try again.");
  const period = resultState.teacherPeriods.find(item => item.id === periodId);
  if (!period?.assignmentIds?.includes(assignmentId)) throw new Error("This period has no valid primary assignment for the selected class and subject.");
  if (period.closedAssignmentIds?.includes(assignmentId)) throw new Error("Results for this class and period are already published and closed.");
  refreshTeacherArmFilter();
  const arm = $("#teacher-arm-filter-wrap")?.hidden ? "" : $("#teacher-arm-select")?.value || "";
  const query = arm ? `?arm=${encodeURIComponent(arm)}` : "";
  const data = await api(`/api/teacher/results/assignments/${encodeURIComponent(assignmentId)}/periods/${encodeURIComponent(periodId)}/roster${query}`);
  renderTeacherRoster(data);
}

function refreshTeacherPeriodOptions() {
  const assignmentSelect = $("#teacher-assignment-select");
  if (!assignmentSelect) return;
  if (!assignmentSelect.value) {
    const firstAssignment = [...assignmentSelect.options].find(option => option.value);
    if (firstAssignment) assignmentSelect.value = firstAssignment.value;
  }
  const assignmentId = assignmentSelect.value;
  const periods = resultState.teacherPeriods.filter(period => period.assignmentIds?.includes(assignmentId));
  const select = $("#teacher-period-select"); if (!select) return;
  const previousPeriodId = select.value;
  select.innerHTML = `<option value="">${periods.length ? "Choose a result period" : "No periods for this assignment"}</option>${periods.map(period => {
    const isClosed = period.closedAssignmentIds?.includes(assignmentId);
    return `<option value="${escapeHTML(period.id)}" ${isClosed ? "disabled" : ""}>${escapeHTML(period.session?.name)} · ${escapeHTML(resultTermName(period.term))}${isClosed ? " · Published / closed" : ""}</option>`;
  }).join("")}`;
  if (periods.some(period => period.id === previousPeriodId && !period.closedAssignmentIds?.includes(assignmentId))) select.value = previousPeriodId;
  else {
    const firstOpenPeriod = periods.find(period => !period.closedAssignmentIds?.includes(assignmentId));
    if (firstOpenPeriod) select.value = firstOpenPeriod.id;
  }
  select.disabled = !periods.some(period => !period.closedAssignmentIds?.includes(assignmentId));
  const status = $("#teacher-result-status");
  if (!periods.length) setElementText("#teacher-result-status", currentUser?.role === "ADMIN" ? "No result period exists for this assignment's session. Go to Results → Dashboard and create the needed term period." : "No result period exists for this assignment's session. Ask an Admin to create the needed term period.");
  else if (periods.every(period => period.closedAssignmentIds?.includes(assignmentId))) setElementText("#teacher-result-status", "All listed periods for this assignment are published and closed.");
  else if (status?.textContent.includes("no valid assignment")) setElementText("#teacher-result-status", "Choose a period to open the roster.");
}

async function loadResultReview() {
  const host = $("#result-review-queue"); if (!host) return;
  const rows = await api("/api/admin/results/submissions?status=SUBMITTED");
  if (!resultCanManage() && rows.length) {
    const periods = [...new Map(rows.map(row => [row.resultPeriod.id, { ...row.resultPeriod, label: `${row.resultPeriod.session?.name || "Session"} · ${resultTermName(row.resultPeriod.term)}` }])).values()];
    setSelectOptions("#broadsheet-period-select", periods, p => p.label, "Choose a period with submissions");
    setSelectOptions("#broadsheet-class-select", [...new Map(rows.map(row => [row.class.id, row.class])).values()], c => c.name, "Choose a class with submissions");
  }
  host.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Class / Subject</th><th>Period</th><th>Teacher</th><th>Updated</th><th>Feedback and action</th></tr></thead><tbody>${rows.map(s => `<tr><td><strong>${escapeHTML(s.class?.name)} · ${escapeHTML(s.subject?.name)}</strong><small class="result-status ${resultStatusClass(s.status)}">${escapeHTML(resultStatus(s.status))}</small></td><td>${escapeHTML(s.resultPeriod?.session?.name)} · ${escapeHTML(resultTermName(s.resultPeriod?.term))}</td><td>${escapeHTML(s.teachingAssignment?.staffProfile?.fullName)}</td><td>${escapeHTML(formatDateTime(s.updatedAt))}</td><td><form class="result-review-form" data-submission="${escapeHTML(s.id)}"><textarea name="reason" rows="2" maxlength="1000" placeholder="Feedback required when returning"></textarea><button class="button secondary" name="action" value="RETURNED">Return</button><button class="button" name="action" value="APPROVED">Approve</button></form></td></tr>${(s.reviews || []).filter(r => r.reason).map(r => `<tr class="result-feedback-row"><td colspan="5"><strong>${escapeHTML(resultStatus(r.action))} feedback:</strong> ${escapeHTML(r.reason)}</td></tr>`).join("")}`).join("")}</tbody></table></div>` : '<p class="empty-state">No submitted results are waiting for review.</p>';
}

async function loadPublicationControls() {
  const host = $("#result-publication-controls"); if (!host) return;
  if (!resultCanManage()) { host.innerHTML = ""; return; }
  const classes = window.adminClasses || [];
  host.innerHTML = `<h3>Publish whole class results</h3><div class="content-toolbar"><label><span>Period</span><select id="publish-period-select"><option value="">Choose a result period</option>${resultState.periods.map(p => `<option value="${escapeHTML(p.id)}">${escapeHTML(p.session?.name)} · ${escapeHTML(resultTermName(p.term))}</option>`).join("")}</select></label><label><span>Class</span><select id="publish-class-select"><option value="">Choose a class</option>${classes.map(c => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.name)}</option>`).join("")}</select></label><button class="button" id="publish-class-results" type="button">Publish class results</button></div><p id="publish-status" class="form-status" role="status"></p>`;
}

function refreshBroadsheetArmFilter() {
  const className = String(window.adminClasses?.find(row => row.id === $("#broadsheet-class-select")?.value)?.name || "").replace(/\s+/g, "").toUpperCase();
  const supported = /^TC[12]$/.test(className);
  const wrap = $("#broadsheet-arm-wrap");
  if (wrap) wrap.hidden = !supported;
  if (!supported && $("#broadsheet-arm-select")) $("#broadsheet-arm-select").value = "";
}

async function loadBroadsheet() {
  const periodId = $("#broadsheet-period-select")?.value, classId = $("#broadsheet-class-select")?.value;
  if (!periodId || !classId) throw new Error("Choose a result period and class.");
  refreshBroadsheetArmFilter();
  const arm = $("#broadsheet-arm-wrap")?.hidden ? "" : $("#broadsheet-arm-select")?.value || "";
  const query = arm ? `?arm=${encodeURIComponent(arm)}` : "";
  const data = await api(`/api/admin/results/periods/${encodeURIComponent(periodId)}/classes/${encodeURIComponent(classId)}/broadsheet${query}`);
  const subjects = data.requirements.map(r => r.subject);
  $("#broadsheet-view").innerHTML = `<div class="broadsheet-heading"><h2>SJSTCM · ${escapeHTML(data.period.session?.name)} · ${escapeHTML(resultTermName(data.period.term))}</h2><p>${escapeHTML(window.adminClasses?.find(c => c.id === classId)?.name || "Class")} · ${data.published ? "Published" : "Not published"}</p></div><div class="table-wrap"><table class="data-table broadsheet-table"><thead><tr><th>Student</th><th>POSITION IN CLASS</th>${subjects.map(s => `<th>${escapeHTML(s.name)}<small>CA1 · CA2 · CA3 · CA4 · Subtotal · Exam · Total · Grade · Position</small></th>`).join("")}</tr></thead><tbody>${data.students.map(student => `<tr><td><strong>${escapeHTML(studentFullName(student))}</strong><small>${escapeHTML(student.studentId || "")}</small></td><td>${student.summary?.overallPosition ? `${escapeHTML(student.summary.positionNumber)} / ${escapeHTML(student.summary.classSize)}` : "—"}</td>${subjects.map(subject => { const r = student.results.find(item => item.subjectId === subject.id); return `<td>${!r ? "Not entered" : r.notTaught ? "Not Taught" : r.attendance === "ABSENT" ? "Absent" : `${[r.ca1Score,r.ca2Score,r.ca3Score,r.ca4Score].map(value => value == null ? "—" : escapeHTML(value)).join(" · ")} · ${r.caScore == null ? "—" : escapeHTML(r.caScore)} · ${r.examScore == null ? "—" : escapeHTML(r.examScore)} · ${r.totalScore == null ? "Not entered" : escapeHTML(r.totalScore)} · ${escapeHTML(r.grade || "—")} · ${escapeHTML(r.position ?? "—")}`}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`;
  setElementText("#broadsheet-status", data.published ? "Published class result." : "Broadsheet preview. Results are not yet published.");
}

function initializeResultUI() {
  const canManage = resultCanManage(), canReview = resultCanReview(), canEntry = currentUser?.role === "ADMIN" || (currentUser?.role === "STAFF" && alumniCan("RESULTS_ENTRY"));
  const canPayments = currentUser?.role === "ADMIN" || (currentUser?.role === "STAFF" && alumniCan("BURSARY_PAYMENTS_MANAGE"));
  const canSettings = currentUser?.role === "ADMIN" || (currentUser?.role === "STAFF" && alumniCan("RESULT_CARD_SETTINGS_MANAGE"));
  const canPromotions = currentUser?.role === "ADMIN";
  if (!canManage && !canReview && !canEntry && !canPayments && !canSettings && !canPromotions) return;
  const annualPublisher = $("#annual-report-publisher");
  if (annualPublisher) annualPublisher.hidden = currentUser?.role !== "ADMIN" || !alumniCan("ACADEMICS_MANAGE");
  document.querySelectorAll("[data-result-tab]").forEach(button => button.addEventListener("click", () => {
    const tab = button.dataset.resultTab;
    document.querySelectorAll("[data-result-tab]").forEach(item => item.classList.toggle("active", item === button));
    document.querySelectorAll("[data-result-pane]").forEach(pane => pane.classList.toggle("active", pane.dataset.resultPane === tab));
    if (tab === "review") loadResultReview().then(loadPublicationControls).catch(error => showToast(error.message, "error"));
  }));
  const sessions = window.adminSessions || [], classes = window.adminClasses || [];
  document.querySelectorAll('[data-result-tab="printing"]').forEach(node => { node.hidden = currentUser?.role !== "ADMIN"; });
  setSelectOptions("#printing-class-select", classes, row => row.name, "Choose a class");
  const batchClassSelect = $("#printing-classes-select");
  if (batchClassSelect) batchClassSelect.innerHTML = classes.map(row => `<option value="${escapeHTML(row.id)}" selected>${escapeHTML(row.name)}</option>`).join("");
  setSelectOptions("#printing-session-select", sessions, row => row.name, "Choose an academic session");
  const updatePrintingPeriods = () => {
    const sessionId = $("#printing-session-select")?.value, term = $("#printing-term-select")?.value;
    const filtered = resultState.periods.filter(row => (!sessionId || row.sessionId === sessionId) && (!term || row.term === term));
    setSelectOptions("#printing-period-select", filtered, row => `${row.session?.name || "Session"} · ${resultTermName(row.term)}`, "Choose a result period");
    $("#printing-view").innerHTML = "";
  };
  $("#printing-session-select")?.addEventListener("change", updatePrintingPeriods);
  $("#printing-term-select")?.addEventListener("change", updatePrintingPeriods);
  updatePrintingPeriods();
  setSelectOptions('#result-exemption-form [name="classId"]', classes, row => row.name, "Choose a class");
  const refreshTermExemptions = async () => {
    const form = $("#result-exemption-form"), period = resultState.periods.find(row => row.id === form?.elements.periodId.value), classId = form?.elements.classId.value;
    if (!period || !classId) return;
    const requirements = await api(`/api/admin/results/classes/${encodeURIComponent(classId)}/subjects`);
    const matching = requirements.filter(row => row.sessionId === period.sessionId);
    setSelectOptions('#result-exemption-form [name="requirementId"]', matching, row => row.subject?.name || row.subjectId, "Choose required subject");
    const exemptions = await api(`/api/admin/results/periods/${encodeURIComponent(period.id)}/exemptions`);
    const relevant = exemptions.filter(row => row.requirement.classId === classId);
    $("#result-exemptions-list").innerHTML = relevant.length ? `<ul>${relevant.map(row => `<li><strong>${escapeHTML(row.requirement.subject.name)}</strong> — Not Taught This Term. ${escapeHTML(row.reason)} <small>Authorised by ${escapeHTML(row.authorizedBy?.name || "Admin")} · ${escapeHTML(formatDateTime(row.createdAt))}</small></li>`).join("")}</ul>` : '<p class="muted">No subjects are marked Not Taught for this class and term.</p>';
  };
  for (const selector of ['#result-exemption-form [name="periodId"]', '#result-exemption-form [name="classId"]']) $(selector)?.addEventListener("change", () => refreshTermExemptions().catch(error => showToast(error.message, "error")));
  $("#result-exemption-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget; try { await api(`/api/admin/results/periods/${encodeURIComponent(form.elements.periodId.value)}/exemptions`, { method: "POST", body: JSON.stringify({ requirementId: form.elements.requirementId.value, reason: form.elements.reason.value.trim() }) }); form.elements.reason.value = ""; await refreshTermExemptions(); showToast("Subject marked Not Taught This Term."); } catch (error) { showToast(error.message, "error"); } });
  $("#printing-open")?.addEventListener("click", async () => { const periodId = $("#printing-period-select").value, classId = $("#printing-class-select").value; if (!periodId || !classId) return setMessage("#printing-status", "Choose a period and class.", "error"); try { const data = await api(`/api/admin/results/periods/${encodeURIComponent(periodId)}/classes/${encodeURIComponent(classId)}/broadsheet`); if (!data.published) throw new Error("This class result has not been published."); setSelectOptions("#broadsheet-period-select", resultState.periods, row => `${row.session?.name} · ${resultTermName(row.term)}`, "Choose a result period"); $("#broadsheet-period-select").value = periodId; $("#broadsheet-class-select").value = classId; await loadBroadsheet(); $("#printing-view").innerHTML = $("#broadsheet-view").innerHTML; $("#printing-preview-print").hidden = false; setMessage("#printing-status", "Broadsheet preview is ready. Review it, then print or save as PDF.", "success"); } catch (error) { setMessage("#printing-status", error.message, "error"); } });
  $("#printing-preview-print")?.addEventListener("click", () => { const popup = window.open("", "_blank"); if (!popup) return setMessage("#printing-status", "Allow pop-ups to print the preview.", "error"); const doc = popup.document; doc.open(); doc.write(`<!doctype html><html><head><title>SJSTCM Result Preview</title><style>@page{size:A4 landscape;margin:10mm}body{font:10px Arial,sans-serif;color:#172c45}table{width:100%;border-collapse:collapse}th,td{border:1px solid #8291a0;padding:5px;text-align:center}button{display:block;margin:12px auto}@media print{button{display:none}}</style></head><body>${$("#printing-view").innerHTML}<button onclick="window.print()">Print / Save as PDF</button></body></html>`); doc.close(); popup.focus(); });
  $("#printing-all")?.addEventListener("click", async () => {
    const periodId = $("#printing-period-select").value, period = resultState.periods.find(row => row.id === periodId), button = $("#printing-all");
    if (!period) return setMessage("#printing-status", "Choose an academic session and term.", "error");
    const popup = window.open("", "_blank"); if (!popup) return setMessage("#printing-status", "Allow pop-ups to prepare the print preview.", "error");
    button.disabled = true; setMessage("#printing-status", "Collecting published class results…", "loading");
    try {
      const exemptions = await api(`/api/admin/results/periods/${encodeURIComponent(periodId)}/exemptions`);
      const excludedByClass = new Map(); for (const item of exemptions) { const ids = excludedByClass.get(item.requirement.classId) || new Set(); ids.add(item.requirement.subjectId); excludedByClass.set(item.requirement.classId, ids); }
      const selectedClassIds = [...($("#printing-classes-select")?.selectedOptions || [])].map(option => option.value);
      if (!selectedClassIds.length) throw new Error("Select at least one class for batch printing.");
      const progress = $("#printing-progress"), progressBar = $("#printing-progress-bar"), progressText = $("#printing-progress-text"); progress.hidden = false; progressBar.max = selectedClassIds.length; progressBar.value = 0;
      let completed = 0;
      const runLimited = async (items, concurrency, worker) => { const output = new Array(items.length); let next = 0; await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => { while (next < items.length) { const index = next++; output[index] = await worker(items[index], index); } })); return output; };
      const classes = (window.adminClasses || []).filter(klass => selectedClassIds.includes(klass.id)), responses = await runLimited(classes, 4, async klass => {
        try { const data = await api(`/api/admin/results/periods/${encodeURIComponent(periodId)}/classes/${encodeURIComponent(klass.id)}/broadsheet`); completed++; progressBar.value = completed; progressText.textContent = `Checking classes: ${completed} of ${classes.length} · ${klass.name}`; return { klass, data }; }
        catch (error) { completed++; progressBar.value = completed; progressText.textContent = `Checking classes: ${completed} of ${classes.length} · ${klass.name}`; return { klass, error }; }
      });
      const eligible = [], skipped = [], counts = { eligible: 0, incomplete: 0, unpublished: 0, unavailable: 0 };
      for (const response of responses) {
        if (response.error) { counts.unavailable++; skipped.push({ record: response.klass.name, reason: response.error.message || "Result data could not be loaded." }); continue; }
        if (!response.data.students.length) { counts.unavailable++; skipped.push({ record: response.klass.name, reason: "No enrolled students are available for this session." }); continue; }
        if (!response.data.published) { counts.unpublished++; skipped.push({ record: response.klass.name, reason: "Class results have not been published." }); continue; }
        const excluded = excludedByClass.get(response.klass.id) || new Set(), subjectIds = response.data.requirements.map(row => row.subjectId).filter(id => !excluded.has(id));
        const printableStudents = [];
        for (const student of response.data.students) {
          const missing = subjectIds.filter(subjectId => { const row = student.results.find(result => result.subjectId === subjectId); return !row || (row.attendance !== "ABSENT" && !Number.isFinite(row.totalScore)); });
          if (!missing.length) { counts.eligible++; printableStudents.push(student); }
          else { counts.incomplete++; const names = missing.map(id => response.data.requirements.find(row => row.subjectId === id)?.subject?.name || id); skipped.push({ record: `${studentFullName(student)} (${student.studentId})`, reason: `Incomplete required subjects: ${names.join(", ")}.` }); }
        }
        if (printableStudents.length) eligible.push({ klass: response.klass, data: response.data, printableStudents });
      }
      $("#printing-counts").innerHTML = `<div class="result-grid"><p><strong>${counts.eligible}</strong><br>Eligible student results</p><p><strong>${counts.incomplete}</strong><br>Incomplete student results</p><p><strong>${counts.unpublished}</strong><br>Unpublished classes</p><p><strong>${counts.unavailable}</strong><br>Unavailable classes</p></div>`;
      $("#printing-skipped").innerHTML = skipped.length ? `<h3>Skipped records and reasons</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Record</th><th>Reason</th></tr></thead><tbody>${skipped.map(row => `<tr><td>${escapeHTML(row.record)}</td><td>${escapeHTML(row.reason)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="success">No records were skipped.</p>';
      if (!eligible.length) throw new Error("No published class results are available for this session and term.");
      const candidates = eligible.flatMap(({ printableStudents }) => printableStudents.map(student => student));
      progressBar.max = candidates.length; progressBar.value = 0; progressText.textContent = `Loading official student sheets: 0 of ${candidates.length}`;
      completed = 0;
      const cards = await runLimited(candidates, 3, async student => {
        try { const query = new URLSearchParams({ studentId: student.studentId, sessionId: period.sessionId, term: period.term }); return { student, payload: await api(`/api/admin/results/card?${query}`) }; }
        catch (error) { return { student, error }; }
        finally { completed++; progressBar.value = completed; progressText.textContent = `Loading official student sheets: ${completed} of ${candidates.length}`; }
      });
      counts.eligible = 0;
      for (const card of cards) { if (card.error) { counts.unavailable++; skipped.push({ record: `${studentFullName(card.student)} (${card.student.studentId})`, reason: card.error.message || "Official result sheet unavailable." }); } else counts.eligible++; }
      $("#printing-counts").innerHTML = `<div class="result-grid"><p><strong>${counts.eligible}</strong><br>Eligible student results</p><p><strong>${counts.incomplete}</strong><br>Incomplete student results</p><p><strong>${counts.unpublished}</strong><br>Unpublished classes</p><p><strong>${counts.unavailable}</strong><br>Unavailable classes / students</p></div>`;
      $("#printing-skipped").innerHTML = skipped.length ? `<h3>Skipped records and reasons</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>Record</th><th>Reason</th></tr></thead><tbody>${skipped.map(row => `<tr><td>${escapeHTML(row.record)}</td><td>${escapeHTML(row.reason)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="success">No records were skipped.</p>';
      const printableCards = cards.filter(card => card.payload);
      if (!printableCards.length) throw new Error("No eligible official result sheets are available for this selection.");
      const doc = popup.document; doc.open(); doc.write("<!doctype html>"); doc.close(); doc.title = "SJSTCM Official Student Results";
      let rendered = 0;
      for (const { payload } of printableCards) {
        window.renderOfficialReport(payload, doc, { actions: false });
        printableCards[rendered].payload = null;
        rendered++;
        if (rendered % 20 === 0) { progressText.textContent = `Building print preview: ${rendered} of ${printableCards.length} student sheets`; await new Promise(resolve => requestAnimationFrame(resolve)); }
      }
      const actions = doc.createElement("div"), printButton = doc.createElement("button"); actions.className = "preview-actions"; printButton.type = "button"; printButton.textContent = "Print / Save as PDF"; printButton.addEventListener("click", () => popup.print()); actions.append(printButton); doc.body.prepend(actions); const previewStyle = doc.createElement("style"); previewStyle.textContent = ".preview-actions{text-align:center;margin:12px}@media print{.preview-actions{display:none}}"; doc.head.append(previewStyle);
      popup.focus(); setMessage("#printing-status", `Preview ready: ${rendered} eligible student result sheet(s). Review them, then choose Print / Save as PDF.`, "success");
    } catch (error) { if (popup && !popup.closed) popup.close(); setMessage("#printing-status", error.message, "error"); }
    finally { button.disabled = false; }
  });
  $("#printing-student-search")?.addEventListener("click", async () => {
    const query = $("#printing-student-query")?.value.trim(), sessionId = $("#printing-session-select")?.value, term = $("#printing-term-select")?.value;
    if (!query || query.length < 2 || !sessionId || !term) return setMessage("#printing-status", "Choose a session and one term, then enter at least two search characters.", "error");
    try {
      const students = await api(`/api/admin/results/printing-students?q=${encodeURIComponent(query)}&sessionId=${encodeURIComponent(sessionId)}`);
      const host = $("#printing-student-results");
      host.innerHTML = students.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Permanent ID</th><th>Action</th></tr></thead><tbody>${students.map(student => `<tr><td>${escapeHTML(studentFullName(student))}</td><td>${escapeHTML(student.studentId)}</td><td><button type="button" class="button secondary" data-print-student="${escapeHTML(student.studentId)}">Print / Save as PDF</button></td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No enrolled students matched this search.</p>';
      host.dataset.sessionId = sessionId; host.dataset.term = term;
      setMessage("#printing-status", `${students.length} matching student(s). Only published results can be printed.`, "success");
    } catch (error) { setMessage("#printing-status", error.message, "error"); }
  });
  $("#printing-student-results")?.addEventListener("click", event => {
    const button = event.target.closest("[data-print-student]"); if (!button) return;
    const form = $("#admin-result-card-form"); if (!form) return;
    form.elements.studentId.value = button.dataset.printStudent;
    form.elements.sessionId.value = event.currentTarget.dataset.sessionId;
    form.elements.term.value = event.currentTarget.dataset.term;
    form.requestSubmit();
  });
  if ($("#result-card-settings-form")) $("#result-card-settings-form").hidden = currentUser?.role !== "ADMIN";
  if ($("#result-card-settings-admin-only")) $("#result-card-settings-admin-only").hidden = currentUser?.role === "ADMIN";
  if ($("#result-card-payment-form")) $("#result-card-payment-form").hidden = !canPayments;
  if ($("#admin-result-card-form")) $("#admin-result-card-form").hidden = currentUser?.role !== "ADMIN";
  if ($("#result-card-payments-list")) $("#result-card-payments-list").parentElement.hidden = !canPayments;
  for (const selector of ['#result-card-payment-form [name="sessionId"]', '#admin-result-card-form [name="sessionId"]']) setSelectOptions(selector, sessions, item => item.name, "Choose session");
  setSelectOptions("#promotion-target-session", sessions, item => item.name, "Choose destination session");
  setSelectOptions("#promotion-target-class", classes, item => item.name, "Choose destination class");
  setSelectOptions("#promotion-class-select", classes, item => item.name, "Choose class");
  for (const selector of ['#result-period-form [name="sessionId"]', '#result-requirements-form [name="sessionId"]', '#result-assignment-form [name="sessionId"]']) setSelectOptions(selector, sessions, x => x.name);
  for (const selector of ['#result-requirements-form [name="classId"]', '#result-assignment-form [name="classId"]', '#broadsheet-class-select']) setSelectOptions(selector, classes, x => x.name);
  for (const selector of ["#promotion-period-select"]) setSelectOptions(selector, resultState.periods, item => `${item.session?.name || "Session"} · ${resultTermName(item.term)}`, "Choose a result period");
  for (const selector of ['#result-assignment-form [name="subjectId"]']) setSelectOptions(selector, resultState.subjects, x => x.name);
  $("#result-requirements-form [name=sessionId]")?.addEventListener("change", () => loadResultRequirements($("#result-requirements-form [name=classId]").value).catch(e => showToast(e.message, "error")));
  $("#result-requirements-form [name=classId]")?.addEventListener("change", e => loadResultRequirements(e.target.value).catch(error => showToast(error.message, "error")));
  $("#result-period-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget;
    await window.AdminAction.run({ lockElement: form, statusElement: $("#result-period-status"), actionName: "result period creation", operation: () => api("/api/admin/results/periods", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Result period created.", refresh: loadResultPeriods });
  });
  $("#result-subject-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget;
    await window.AdminAction.run({ lockElement: form, statusElement: $("#result-subject-status"), actionName: "subject creation", operation: () => api("/api/admin/results/subjects", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Subject added.", onSuccess: () => { form.reset(); resultState.subjects = []; }, refresh: () => loadResultRequirements($("#result-requirements-form [name=classId]")?.value) });
  });
  $("#result-requirements-form")?.addEventListener("submit", async event => {
    event.preventDefault(); const form = event.currentTarget;
    const subjectIds = [...form.querySelectorAll('[name="subjectId"]:checked')].map(item => item.value);
    await window.AdminAction.run({ lockElement: form, statusElement: $("#result-requirements-status"), actionName: "class subject requirements update", operation: () => api("/api/admin/results/classes/" + encodeURIComponent(form.elements.classId.value) + "/subjects", { method: "PUT", body: JSON.stringify({ sessionId: form.elements.sessionId.value, subjectIds }) }), successMessage: "Class requirements saved." });
  });
  $("#apply-tc1-first-term-curriculum")?.addEventListener("click", async event => {
    const form = $("#result-requirements-form"), classId = form?.elements.classId.value, sessionId = form?.elements.sessionId.value;
    if (!classId || !sessionId) return setMessage("#result-requirements-status", "Choose a class and session.", "error");
    await window.AdminAction.run({ lockElement: event.currentTarget, statusElement: $("#result-requirements-status"), actionName: "TC1 curriculum application", operation: () => api("/api/admin/results/classes/" + encodeURIComponent(classId) + "/curriculum/tc1-first-term", { method: "POST", body: JSON.stringify({ sessionId }) }), successMessage: "TC1 First Term requirements saved.", refresh: () => loadResultRequirements(classId) });
  });
  $("#tc1-curriculum-availability-list")?.addEventListener("click", async event => {
    const button = event.target.closest("[data-tc1-availability-subject]");
    if (!button) return;
    const form = $("#result-requirements-form"), classId = form?.elements.classId.value, sessionId = form?.elements.sessionId.value;
    const isOffered = button.dataset.nextOffered === "true";
    const reason = window.prompt(`Enter the reason for marking this subject ${isOffered ? "offered" : "not offered"} (8–1000 characters):`, "");
    if (reason == null) return;
    if (reason.trim().length < 8 || reason.trim().length > 1000) return setMessage("#tc1-curriculum-availability-status", "Enter a reason between 8 and 1000 characters.", "error");
    await window.AdminAction.run({
      lockElement: button,
      statusElement: $("#tc1-curriculum-availability-status"),
      actionName: "TC1 First Term subject availability update",
      operation: () => api(`/api/admin/results/classes/${encodeURIComponent(classId)}/curriculum/tc1-first-term/availability`, { method: "POST", body: JSON.stringify({ sessionId, subjectId: button.dataset.tc1AvailabilitySubject, isOffered, reason: reason.trim(), requestId: crypto.randomUUID() }) }),
      successMessage: `Subject marked ${isOffered ? "offered" : "not offered"}.`,
      refresh: () => loadTc1CurriculumAvailability(classId, sessionId)
    });
  });
  $("#register-required-subjects")?.addEventListener("click", async event => {
    const form = $("#result-requirements-form"), classId = form?.elements.classId.value, sessionId = form?.elements.sessionId.value;
    if (!classId || !sessionId) return setMessage("#required-registration-status", "Choose a class and session.", "error");
    await window.AdminAction.run({ lockElement: event.currentTarget, statusElement: $("#required-registration-status"), actionName: "required-subject registration", operation: () => api("/api/admin/results/classes/" + encodeURIComponent(classId) + "/registrations/required", { method: "POST", body: JSON.stringify({ sessionId, term: "FIRST" }) }), successMessage: "Required subject registrations completed.", refresh: () => loadResultRequirements(classId) });
  });
  $("#result-assignment-form")?.addEventListener("submit", async event => {
    event.preventDefault(); const form = event.currentTarget;
    await window.AdminAction.run({ lockElement: form, statusElement: $("#result-assignment-status"), actionName: "teaching assignment", operation: () => api("/api/admin/results/assignments", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Teaching assignment created. The first assignment for a class, subject and session becomes primary.", refresh: loadResultAssignments });
  });
  $("#result-assignment-list")?.addEventListener("click", async event => { const button = event.target.closest("[data-primary-assignment]"); if (!button) return; const reason = window.prompt("Reason for changing the primary result-entry teacher (optional):") || ""; try { await api(`/api/admin/results/assignments/${encodeURIComponent(button.dataset.primaryAssignment)}/primary`, { method: "PATCH", body: JSON.stringify({ reason }) }); await loadResultAssignments(); } catch (error) { showToast(error.message, "error"); } });
  $("#teacher-roster-load")?.addEventListener("click", () => openTeacherRoster().catch(error => setMessage("#teacher-result-status", error.message, "error")));
  $("#teacher-assignment-select")?.addEventListener("change", () => { refreshTeacherArmFilter(); refreshTeacherPeriodOptions(); });
  $("#teacher-arm-select")?.addEventListener("change", () => { if (hasOpenScoreRoster() && !teacherDraftIsDirty()) openTeacherRoster().catch(error => setMessage("#teacher-result-status", error.message, "error")); });
  $("#teacher-roster")?.addEventListener("input", event => { if (event.target.matches("[data-result-ca-component], [data-result-exam]")) { updateTeacherScorePreview(event.target.closest("tr")); scheduleTeacherDraftSave(); } });
  $("#teacher-roster")?.addEventListener("change", event => { if (event.target.matches("[data-result-attendance]")) { const tr = event.target.closest("tr"); const absent = event.target.value === "ABSENT"; tr.querySelectorAll("[data-result-ca-component]").forEach(input => { input.disabled = absent; if (absent) input.value = ""; }); tr.querySelector("[data-result-exam]").disabled = absent; if (absent) tr.querySelector("[data-result-exam]").value = ""; updateTeacherScorePreview(tr); scheduleTeacherDraftSave(); } });
  $("#teacher-roster")?.addEventListener("click", async event => {
    const reloadLatest = event.target.closest("[data-reload-result-roster]");
    if (reloadLatest) {
      if (!confirm("Discard the score changes on this page and load the latest saved scores?")) return;
      resultState.draftSavedSignature = JSON.stringify(teacherEntries());
      reloadLatest.remove();
      openTeacherRoster().catch(error => setMessage("#teacher-result-status", error.message, "error"));
      return;
    }
    const save = event.target.closest("[data-save-result-draft]"), submit = event.target.closest("[data-submit-results]");
    if ((!save && !submit) || resultState.submissionInFlight) return;
    resultState.submissionInFlight = true;
    const buttons = [$("[data-save-result-draft]"), $("[data-submit-results]")].filter(Boolean);
    buttons.forEach(button => { button.disabled = true; });
    const scoreFields = [...document.querySelectorAll("#teacher-roster [data-result-attendance], #teacher-roster [data-result-ca-component], #teacher-roster [data-result-exam]")];
    scoreFields.forEach(field => { field.disabled = true; });
    clearTimeout(resultState.draftSaveTimer);
    try {
      await saveTeacherDraft();
      if (submit) {
        setElementText("#teacher-draft-state", "Draft saved. Submitting for review…", "info");
        await api(`/api/teacher/results/assignments/${encodeURIComponent($("#teacher-assignment-select").value)}/periods/${encodeURIComponent($("#teacher-period-select").value)}/submit`, { method: "POST", body: "{}" });
        setElementText("#teacher-draft-state", "Submitted for review.", "success");
      } else setElementText("#teacher-draft-state", "Draft saved securely on the server.", "success");
      await openTeacherRoster();
      setMessage("#teacher-result-status", submit ? "Submitted for review." : "Draft saved by the server.", "success");
    } catch (error) {
      setElementText("#teacher-draft-state", `Save or submission failed. Entered values remain available for retry. ${error.message}`, "error");
      setMessage("#teacher-result-status", error.message, "error");
    } finally {
      resultState.submissionInFlight = false;
      buttons.forEach(button => { button.disabled = Boolean(resultState.roster?.submission && !["DRAFT", "RETURNED"].includes(resultState.roster.submission.status)); });
      const locked = Boolean(resultState.roster?.submission && !["DRAFT", "RETURNED"].includes(resultState.roster.submission.status));
      scoreFields.forEach(field => { field.disabled = locked || (field.matches("[data-result-ca-component], [data-result-exam]") && field.closest("tr")?.querySelector("[data-result-attendance]")?.value === "ABSENT"); });
    }
  });
  $("#result-review-queue")?.addEventListener("submit", async event => { const form = event.target.closest(".result-review-form"); if (!form) return; event.preventDefault(); const action = event.submitter?.value; try { await api(`/api/admin/results/submissions/${encodeURIComponent(form.dataset.submission)}/review`, { method: "POST", body: JSON.stringify({ action, reason: form.elements.reason.value }) }); await loadResultReview(); showToast(action === "APPROVED" ? "Submission approved." : "Submission returned with feedback."); } catch (error) { showToast(error.message, "error"); } });
  $("#result-refresh")?.addEventListener("click", () => initializeResultData().catch(e => showToast(e.message, "error")));
  $("#review-refresh")?.addEventListener("click", () => loadResultReview().catch(e => showToast(e.message, "error")));
  $("#broadsheet-load")?.addEventListener("click", () => loadBroadsheet().catch(e => setMessage("#broadsheet-status", e.message, "error")));
  $("#broadsheet-class-select")?.addEventListener("change", refreshBroadsheetArmFilter);
  $("#broadsheet-arm-select")?.addEventListener("change", () => loadBroadsheet().catch(e => setMessage("#broadsheet-status", e.message, "error")));
  $("#broadsheet-print")?.addEventListener("click", () => window.print());
  $("#result-publication-controls")?.addEventListener("click", async event => { if (!event.target.closest("#publish-class-results")) return; const periodId = $("#publish-period-select")?.value, classId = $("#publish-class-select")?.value; if (!periodId || !classId) { setMessage("#publish-status", "Choose a period and class.", "error"); return; } try { await api(`/api/admin/results/periods/${encodeURIComponent(periodId)}/classes/${encodeURIComponent(classId)}/publish`, { method: "POST", body: "{}" }); setMessage("#publish-status", "Class results published.", "success"); } catch (error) { setMessage("#publish-status", error.message, "error"); } });
  $("#result-card-settings-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget; const fields = Object.fromEntries(new FormData(form)); fields.paymentRequired = form.elements.paymentRequired.checked; try { await api("/api/admin/result-card/settings", { method: "PUT", body: JSON.stringify(fields) }); setMessage("#result-card-settings-status", "Payment settings saved.", "success"); await loadPhase5Data(); } catch (error) { setMessage("#result-card-settings-status", error.message, "error"); } });
  $("#result-card-payment-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget;
    await window.AdminAction.run({ lockElement: form, statusElement: $("#result-card-payment-status"), actionName: "result-card payment recording", operation: () => api("/api/admin/result-card/payments", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Payment recorded and receipt reference saved.", onSuccess: () => form.reset(), refresh: loadPhase5Payments });
  });
  $("#admin-result-card-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (currentUser?.role !== "ADMIN") return;
    const form = event.currentTarget, status = $("#admin-result-card-status"), popup = window.open("", "_blank");
    if (!popup) { status.textContent = "Allow pop-ups to view and print the result."; return; }
    try {
      const query = new URLSearchParams(Object.fromEntries(new FormData(form)));
      const payload = await api(`/api/admin/results/card?${query}`);
      const doc = popup.document; doc.open(); doc.write("<!doctype html>"); doc.close(); window.renderOfficialReport(payload, doc); popup.focus(); status.textContent = "Result preview is ready. Review it, then choose Print / Save as PDF in the preview window.";
    } catch (error) { popup.close(); status.textContent = error.message || "Unable to load the official result."; }
  });
  $("#annual-report-publish-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget, status = $("#annual-report-publish-status"), popup = window.open("", "_blank");
    if (!popup) { status.textContent = "Allow pop-ups to print the annual report."; return; }
    try {
      const payload = await api("/api/admin/annual-reports/publish", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      const qrData = `data:image/svg+xml;base64,${btoa(payload.qrSvg)}`;
      const doc = popup.document; doc.open(); doc.write("<!doctype html>"); doc.close(); doc.title = "Annual student report";
      const style = doc.createElement("style"); style.textContent = "@page{size:A4 portrait;margin:12mm}body{font:11px Arial,sans-serif;color:#172c45}header{text-align:center;border-bottom:3px solid #142c4f;padding:8px;margin-bottom:14px}h1{font-size:20px}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #8290a1;padding:5px;text-align:center}th{background:#e9eef5}.status{font-weight:bold;margin:12px 0}.verification-qr{position:fixed;right:12mm;bottom:10mm;width:112px;text-align:center;font-size:8px}.verification-qr img{width:96px;height:96px}.summary{margin-top:12px}@media print{button{display:none}}"; doc.head.append(style);
      const header = doc.createElement("header"), school = doc.createElement("h2"), title = doc.createElement("h1"), identity = doc.createElement("p"); school.textContent = payload.schoolName; title.textContent = "ANNUAL REPORT SHEET"; identity.textContent = `${payload.student.name} · ID ${payload.student.studentId} · ${payload.class} · ${payload.session}`; header.append(school, title, identity); doc.body.append(header);
      const table = doc.createElement("table"), head = doc.createElement("tr"); ["Subject", "Term 1 CA /40", "Exam /60", "Total /100", "Term 2 CA /40", "Exam /60", "Total /100", "Term 3 CA /40", "Exam /60", "Total /100", "Annual average", "Grade", "Remarks"].forEach(label => { const th = doc.createElement("th"); th.textContent = label; head.append(th); }); table.append(head);
      for (const row of payload.report.rows) { const tr = doc.createElement("tr"), cells = [row.subject, ...["FIRST", "SECOND", "THIRD"].flatMap(term => [row.terms[term]?.ca ?? "—", row.terms[term]?.exam ?? "—", row.terms[term]?.total ?? "—"]), row.average == null ? "—" : row.average.toFixed(2), row.grade || "—", row.remarks || "—"]; for (const value of cells) { const td = doc.createElement("td"); td.textContent = String(value); tr.append(td); } table.append(tr); }
      doc.body.append(table);
      const summary = doc.createElement("p"); summary.className = "summary"; summary.textContent = `Total marks: ${payload.report.totalMarks?.toFixed(2) ?? "—"} · Student average: ${payload.report.average?.toFixed(2) ?? "—"} · Cumulative class position: ${payload.report.position ?? "—"} · Record ${payload.incomplete ? "INCOMPLETE" : "COMPLETE"}`; doc.body.append(summary);
      const qr = doc.createElement("aside"); qr.className = "verification-qr"; const image = doc.createElement("img"); image.src = qrData; image.alt = "Scan to verify this report"; const caption = doc.createElement("div"); caption.textContent = "Scan to verify authenticity"; qr.append(image, caption); doc.body.append(qr);
      const host = $("#annual-report-published-view"); host.replaceChildren(); const message = document.createElement("p"); message.textContent = `Published · ${payload.verificationUrl} · ${payload.incomplete ? "Annual record incomplete" : "Annual record complete"}`; const revoke = document.createElement("button"); revoke.className = "button danger"; revoke.type = "button"; revoke.textContent = "Revoke this report"; revoke.dataset.revokeAnnualReport = payload.id; host.append(message, revoke);
      status.textContent = "Annual report published with a public verification QR code."; popup.focus(); popup.print();
    } catch (error) { popup.close(); status.textContent = error.message || "Unable to publish annual report."; }
  });
  $("#annual-report-published-view")?.addEventListener("click", async event => { const button = event.target.closest("[data-revoke-annual-report]"); if (!button) return; const reason = window.prompt("Reason for revoking this annual report:"); if (!reason || reason.trim().length < 4) return; try { await api(`/api/admin/annual-reports/${encodeURIComponent(button.dataset.revokeAnnualReport)}/revoke`, { method: "POST", body: JSON.stringify({ reason }) }); button.disabled = true; button.textContent = "Report revoked"; setMessage("#annual-report-publish-status", "Report revoked and the event audited.", "success"); } catch (error) { setMessage("#annual-report-publish-status", error.message, "error"); } });
  $("#result-card-payments-refresh")?.addEventListener("click", () => loadPhase5Payments().catch(error => setMessage("#result-card-payment-status", error.message, "error")));
  $("#result-card-payments-list")?.addEventListener("click", async event => { const reverse = event.target.closest("[data-reverse-payment]"), correct = event.target.closest("[data-correct-payment]"); if (correct) { const amount = window.prompt("Correct amount (must equal the configured result-card price):"); if (amount == null) return; const referenceNumber = window.prompt("Correct receipt/reference number:"); if (referenceNumber == null) return; const reason = window.prompt("Reason for correcting this payment:"); if (!reason || reason.trim().length < 4) return showToast("A correction reason is required.", "error"); try { await api(`/api/admin/result-card/payments/${encodeURIComponent(correct.dataset.correctPayment)}`, { method: "PATCH", body: JSON.stringify({ amount: Number(amount), referenceNumber, reason }) }); await loadPhase5Payments(); showToast("Payment corrected and audited."); } catch (error) { showToast(error.message, "error"); } return; } if (!reverse) return; const reason = window.prompt("Enter the reason for reversing this payment:"); if (!reason || reason.trim().length < 4) return showToast("A reversal reason is required.", "error"); try { await api(`/api/admin/result-card/payments/${encodeURIComponent(reverse.dataset.reversePayment)}/reverse`, { method: "POST", body: JSON.stringify({ reason }) }); await loadPhase5Payments(); showToast("Payment reversed and audited."); } catch (error) { showToast(error.message, "error"); } });
  $("#promotion-policy-form")?.addEventListener("submit", async event => { event.preventDefault(); const form = event.currentTarget, lines = form.elements.subjectRequirements.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean); const subjectRequirements = lines.map(line => { const [subjectId, minimumScore] = line.split(",").map(value => value.trim()); return { subjectId, minimumScore: Number(minimumScore) }; }); if (subjectRequirements.some(rule => !rule.subjectId || !Number.isFinite(rule.minimumScore))) return setMessage("#promotion-policy-status", "Use one subject ID and minimum score separated by a comma on each line.", "error"); try { await api("/api/admin/promotions/policy", { method: "PUT", body: JSON.stringify({ minimumAverage: Number(form.elements.minimumAverage.value), subjectRequirements, reason: form.elements.reason.value }) }); setMessage("#promotion-policy-status", "Promotion policy saved and audited.", "success"); } catch (error) { setMessage("#promotion-policy-status", error.message, "error"); } });
  $("#promotion-candidates-load")?.addEventListener("click", () => loadPromotionCandidates().catch(error => setMessage("#promotion-candidates-status", error.message, "error")));
  $("#promotion-candidates-list")?.addEventListener("click", async event => {
    const button = event.target.closest("[data-promotion-action]"); if (!button) return;
    const action = button.dataset.promotionAction, reason = window.prompt("Reason for " + button.dataset.promotionAction.toLowerCase() + " decision:");
    if (!reason || reason.trim().length < 4) return showToast("A decision reason is required.", "error");
    const body = { enrollmentId: button.dataset.enrollment, resultPeriodId: $("#promotion-period-select").value, action, reason };
    if (action === "APPROVE") { body.targetClassId = $("#promotion-target-class").value; body.targetSessionId = $("#promotion-target-session").value; body.targetDepartmentId = $("#promotion-target-department")?.value || ""; }
    await window.AdminAction.run({ lockElement: button, statusElement: $("#promotion-candidates-status"), actionName: "promotion decision", operation: () => api("/api/admin/promotions/decisions", { method: "POST", body: JSON.stringify(body) }), successMessage: "Promotion decision saved.", refresh: loadPromotionCandidates });
  });
  if (canSettings) loadPhase5Data().catch(error => setMessage("#result-card-settings-status", error.message, "error"));
  if (canPayments) { loadPhase5Payments().catch(error => setMessage("#result-card-payment-status", error.message, "error")); loadPhase5Sessions().catch(error => setMessage("#result-card-payment-status", error.message, "error")); }
  if (canPromotions) loadPromotionPolicy().catch(error => setMessage("#promotion-policy-status", error.message, "error"));
  initializeResultData().catch(error => { const status = $("#teacher-result-status"); if (status) status.textContent = error.message; });
}

async function loadPhase5Data() {
  const form = $("#result-card-settings-form"); if (!form) return;
  const settings = await api("/api/admin/result-card/settings");
  form.elements.price.value = Number(settings.price);
  form.elements.scope.value = settings.scope;
  form.elements.paymentRequired.checked = settings.paymentRequired;
  form.elements.schoolAddress.value = settings.schoolAddress || "";
  form.elements.reason.value = "";
}

async function loadPhase5Payments() {
  const rows = await api("/api/admin/result-card/payments");
  const host = $("#result-card-payments-list"); if (!host) return;
  host.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Session / term</th><th>Amount</th><th>Receipt</th><th>Method</th><th>Status</th><th>Action</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHTML(`${row.student?.firstName || ""} ${row.student?.lastName || ""}`)}<small>${escapeHTML(row.student?.studentId || "")}</small></td><td>${escapeHTML(row.session?.name || "")} · ${escapeHTML(resultTermName(row.term))}</td><td>${escapeHTML(row.amount)}</td><td>${escapeHTML(row.referenceNumber)}</td><td>${escapeHTML(row.method)}</td><td>${escapeHTML(row.status)}</td><td>${row.status === "CONFIRMED" ? `<button class="table-action" type="button" data-correct-payment="${escapeHTML(row.id)}">Correct</button> <button class="table-action danger" type="button" data-reverse-payment="${escapeHTML(row.id)}">Reverse</button>` : "—"}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No result-card payments recorded.</p>';
}

async function loadPhase5Sessions() {
  const sessions = await api("/api/admin/result-card/sessions");
  setSelectOptions('#result-card-payment-form [name="sessionId"]', sessions, session => session.name, "Choose session");
  setSelectOptions('#admin-result-card-form [name="sessionId"]', sessions, session => session.name, "Choose session");
  setSelectOptions('#annual-report-publish-form [name="sessionId"]', sessions, session => session.name, "Choose session");
}

async function loadPromotionPolicy() {
  const [policy, subjects] = await Promise.all([api("/api/admin/promotions/policy"), api("/api/admin/results/subjects")]), form = $("#promotion-policy-form"); if (!form) return;
  form.elements.minimumAverage.value = policy.minimumAverage;
  form.elements.subjectRequirements.value = (policy.subjectRequirements || []).map(rule => `${rule.subjectId}, ${rule.minimumScore}`).join("\n");
  form.elements.reason.value = "";
  const catalog = $("#promotion-subject-catalog");
  if (catalog) catalog.textContent = subjects.length ? `Subject IDs: ${subjects.map(subject => `${subject.id} — ${subject.name}`).join("; ")}` : "No subjects are configured yet.";
}

async function loadPromotionCandidates() {
  const periodId = $("#promotion-period-select")?.value, classId = $("#promotion-class-select")?.value;
  if (!periodId || !classId) throw new Error("Choose a result period and class.");
  const rows = await api(`/api/admin/promotions/candidates?resultPeriodId=${encodeURIComponent(periodId)}&classId=${encodeURIComponent(classId)}`), host = $("#promotion-candidates-list");
  host.innerHTML = rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Average</th><th>Eligibility</th><th>Decision</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHTML(`${row.student.firstName} ${row.student.lastName}`)}<small>${escapeHTML(row.student.studentId)}</small></td><td>${row.average == null ? "Needs review" : `${escapeHTML(row.average)}%`}</td><td>${escapeHTML(row.eligibility)}${row.missingSubjectIds?.length ? `<small>Missing approved subjects: ${escapeHTML(row.missingSubjectIds.join(", "))}</small>` : ""}</td><td>${["APPROVE", "WITHHOLD", "DEFER"].map(action => `<button class="table-action" type="button" data-enrollment="${escapeHTML(row.enrollmentId)}" data-promotion-action="${action}">${action[0]}${action.slice(1).toLowerCase()}</button>`).join(" ")}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No enrolled students found for this approved result period.</p>';
}

async function initializeResultData() {
  const jobs = [];
  const canEntry = currentUser?.role === "ADMIN" || (currentUser?.role === "STAFF" && alumniCan("RESULTS_ENTRY"));
  if (resultCanManage()) {
    await Promise.all([loadResultPeriods(), loadResultAssignments()]);
    await loadResultRequirements();
  }
  if (canEntry && currentUser?.role === "ADMIN") {
    const assignments = resultState.assignments.filter(a => a.subject?.isActive).sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
    resultState.teacherPeriods = resultState.periods.map(period => ({
      ...period,
      assignmentIds: assignments.filter(assignment => assignment.sessionId === period.sessionId).map(assignment => assignment.id),
      closedAssignmentIds: []
    }));
    setSelectOptions("#teacher-assignment-select", assignments, a => `${a.class?.name} · ${a.subject?.name} · ${a.session?.name} · ${a.isPrimary ? "Primary" : "Supporting"}`, "Choose assignment");
    refreshTeacherPeriodOptions();
    if (!assignments.length) setMessage("#teacher-result-status", "No teaching assignments with active subjects are available. Add one in Results → Teaching assignments.", "error");
    else if (!resultState.teacherPeriods.some(period => period.assignmentIds.length)) setMessage("#teacher-result-status", "No result periods exist for the sessions in these assignments. Create a period in Results → Dashboard.", "error");
  } else if (canEntry) jobs.push(Promise.all([api("/api/teacher/results/assignments"), api("/api/teacher/results/periods")]).then(([assignments, periods]) => { resultState.assignments = assignments; resultState.teacherPeriods = periods; setSelectOptions("#teacher-assignment-select", assignments, a => `${a.class?.name} · ${a.subject?.name} · ${a.session?.name}`, "Choose assignment"); refreshTeacherArmFilter(); refreshTeacherPeriodOptions(); if (!assignments.length) setMessage("#teacher-result-status", "No current primary teaching assignments are available for result entry.", "error"); else if (!periods.length) setMessage("#teacher-result-status", "No result periods exist for the sessions in these assignments. Contact an Admin to create one.", "error"); }));
  if (resultCanReview()) jobs.push(loadResultReview(), loadPublicationControls());
  if (resultCanReview() || resultCanManage()) jobs.push(loadBroadsheetClasses());
  await Promise.all(jobs);
  initializeMarksheetControls();
}

function initializeMarksheetControls() {
  const sessionSelect = $("#marksheet-session"), classSelect = $("#marksheet-class"), termSelect = $("#marksheet-term");
  if (!sessionSelect || !classSelect || !termSelect) return;
  const sessions = currentUser?.role === "ADMIN" ? (window.adminSessions || []) : [...new Map(resultState.assignments.map(row => [row.sessionId, row.session])).values()];
  const classes = currentUser?.role === "ADMIN" ? (window.adminClasses || []) : [...new Map(resultState.assignments.map(row => [row.classId, row.class])).values()];
  setSelectOptions(sessionSelect, sessions, row => row.name, "Choose a session");
  setSelectOptions(classSelect, classes, row => row.name, "Choose a class");
  const keepSession = resultState.assignments.find(row => row.id === $("#teacher-assignment-select")?.value)?.sessionId;
  const keepClass = resultState.assignments.find(row => row.id === $("#teacher-assignment-select")?.value)?.classId;
  if (keepSession) sessionSelect.value = keepSession;
  if (keepClass) classSelect.value = keepClass;
  const refreshSubjects = () => { refreshMarksheetArmFilter(); loadMarksheetSubjects().catch(error => setMessage("#marksheet-status", error.message, "error")); };
  sessionSelect.onchange = refreshSubjects;
  classSelect.onchange = refreshSubjects;
  termSelect.onchange = refreshSubjects;
  $("#marksheet-arm")?.addEventListener("change", refreshSubjects);
  refreshSubjects();
}

function refreshMarksheetArmFilter() {
  const name = String($("#marksheet-class")?.selectedOptions?.[0]?.textContent || "").replace(/\\s+/g, "").toUpperCase();
  const allowed = /^TC[12]$/.test(name), wrap = $("#marksheet-arm-wrap");
  if (wrap) wrap.hidden = !allowed;
  if (!allowed && $("#marksheet-arm")) $("#marksheet-arm").value = "";
}

async function loadMarksheetSubjects() {
  const select = $("#marksheet-subject"), classId = $("#marksheet-class")?.value, sessionId = $("#marksheet-session")?.value, term = $("#marksheet-term")?.value;
  if (!select) return;
  const previous = select.value;
  if (!classId || !sessionId || !term) { setSelectOptions(select, [], row => row.name, "Choose a subject"); return; }
  const query = new URLSearchParams({ classId, sessionId, term });
  const arm = $("#marksheet-arm-wrap")?.hidden ? "" : $("#marksheet-arm")?.value || "";
  if (arm) query.set("arm", arm);
  const subjects = await api(`/api/teacher/results/marksheet/subjects?${query}`);
  setSelectOptions(select, subjects, row => row.name, subjects.length ? "Choose a subject" : "No registered subjects");
  if (subjects.some(subject => subject.id === previous)) select.value = previous;
}

async function downloadMarksheet(subjectId = "") {
  const classId = $("#marksheet-class")?.value, sessionId = $("#marksheet-session")?.value, term = $("#marksheet-term")?.value;
  if (!classId || !sessionId || !term) return setMessage("#marksheet-status", "Choose a session, class and term.", "error");
  if (subjectId && !$("#marksheet-subject")?.value) return setMessage("#marksheet-status", "Choose a subject.", "error");
  try {
    const query = new URLSearchParams({ classId, sessionId, term });
  const arm = $("#marksheet-arm-wrap")?.hidden ? "" : $("#marksheet-arm")?.value || "";
  if (arm) query.set("arm", arm);
    if (subjectId) query.set("subjectId", subjectId);
    const response = await fetch(`/api/teacher/results/marksheet?${query}`, { credentials: "include" });
    if (!response.ok) { let payload = {}; try { payload = await response.json(); } catch {} throw new Error(payload.error || "Unable to download marksheet."); }
    const blob = await response.blob(), url = URL.createObjectURL(blob), link = document.createElement("a");
    const disposition = response.headers.get("content-disposition") || "", encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1], quotedName = disposition.match(/filename="([^"]+)"/i)?.[1];
    link.href = url; link.download = encodedName ? decodeURIComponent(encodedName) : quotedName || `SJSTCM-${classId}-${term}-marksheet.xlsx`; link.click(); URL.revokeObjectURL(url);
    setMessage("#marksheet-status", subjectId ? "Subject Excel marksheet downloaded." : "Class-wide Excel marksheet downloaded.", "success");
  } catch (error) { setMessage("#marksheet-status", error.message, "error"); }
}

$("#marksheet-download")?.addEventListener("click", () => downloadMarksheet());
$("#marksheet-subject-download")?.addEventListener("click", () => downloadMarksheet($("#marksheet-subject")?.value || ""));

$("#marksheet-upload-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget, file = form.elements.workbook.files?.[0], host = $("#marksheet-preview");
  if (!file) return setMessage("#marksheet-status", "Choose a completed .xlsx workbook.", "error");
  try {
    const body = new FormData(); body.append("workbook", file);
    const preview = await api("/api/teacher/results/marksheet/preview", { method: "POST", body });
    const rejectedHtml = preview.rejected.map(row => `<tr><td>${row.row ?? "—"}</td><td>${escapeHTML(row.studentId || "—")}</td><td>Rejected</td><td>${escapeHTML(row.reasons.join(" "))}</td></tr>`).join("");
    const acceptedHtml = preview.accepted.map(row => `<tr><td>${row.row}</td><td>${escapeHTML(row.studentId)}</td><td>${escapeHTML(row.status || "Accepted")} · ${row.subjects.length} subject(s)</td><td>${escapeHTML(row.subjects.map(subject => subject.changedFields ? `${subject.subjectId}: ${subject.changedFields.length ? `updated ${subject.changedFields.join(", ")}` : "no score cells changed"}` : `${subject.subjectId}: CA ${subject.caTotal}/40, Exam ${subject.exam}/60, Total ${subject.total}/100`).join("; "))}</td></tr>`).join("");
    const warningHtml = preview.warnings.map(row => `<tr><td>${row.row}</td><td>${escapeHTML(row.studentId)}</td><td>Warning</td><td>${escapeHTML(row.reason)}</td></tr>`).join("");
    host.innerHTML = `<h4>Import preview · ${escapeHTML(preview.subject || "Class-wide")}${preview.subject ? " · " : " · "}${escapeHTML(preview.class)} · ${escapeHTML(preview.session)} · ${escapeHTML(preview.term)}</h4><p>${preview.summary?.updatedRows ?? preview.accepted.length} updated row(s); ${preview.summary?.unchangedRows ?? 0} unchanged row(s); ${preview.rejected.length} rejected row(s); ${preview.warnings.length} warning(s).</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Row</th><th>Student ID</th><th>Status</th><th>Details</th></tr></thead><tbody>${acceptedHtml}${rejectedHtml}${warningHtml}</tbody></table></div>${preview.canConfirm ? `<button class="button" type="button" data-marksheet-confirm="${escapeHTML(preview.previewToken)}">Confirm import as drafts</button><p class="muted">For confirmation, the same workbook is uploaded again and checked against current records.</p>` : "<p class=\"form-status\">Correct rejected rows and upload the workbook again. No scores have been imported.</p>"}`;
    setMessage("#marksheet-status", "Preview ready. Confirm only after reviewing every accepted score and warning.", "success");
  } catch (error) { host.innerHTML = ""; setMessage("#marksheet-status", error.message, "error"); }
});

$("#marksheet-preview")?.addEventListener("click", async event => {
  const button = event.target.closest("[data-marksheet-confirm]"); if (!button) return;
  button.disabled = true;
  try {
    const file = $("#marksheet-upload-form")?.elements.workbook.files?.[0];
    if (!file) throw new Error("Select the same workbook used for the preview, then upload it again.");
    const body = new FormData(); body.append("workbook", file);
    const result = await api("/api/teacher/results/marksheet/confirm", { method: "POST", headers: { "X-Marksheet-Preview-Token": button.dataset.marksheetConfirm }, body });
    setMessage("#marksheet-status", `${result.imported} score(s) imported as drafts. Continue through the existing submission and review workflow.`, "success");
    button.remove();
  } catch (error) { button.disabled = false; setMessage("#marksheet-status", error.message, "error"); }
});

async function loadBroadsheetClasses() {
  const classes = window.adminClasses || [];
  setSelectOptions("#broadsheet-class-select", classes, c => c.name, "Choose a class");
  refreshBroadsheetArmFilter();
}

$("#results-nav-item")?.addEventListener("click", () => {
  const tab = currentUser?.role === "STAFF" && alumniCan("RESULTS_ENTRY")
    ? "workspace"
    : (currentUser?.role === "ADMIN" || alumniCan("ACADEMICS_MANAGE")) ? "dashboard"
      : currentUser?.role === "STAFF" && (alumniCan("BURSARY_PAYMENTS_MANAGE") || alumniCan("RESULT_CARD_SETTINGS_MANAGE")) ? "payments" : "review";
  document.querySelector(`[data-result-tab="${tab}"]:not([hidden])`)?.click();
});
$("#section-results")?.addEventListener("click", event => { if (event.target.closest('[data-result-tab="dashboard"]')) loadResultPeriods().catch(error => showToast(error.message, "error")); });

let formMasterAssignments = [];
let formMasterDepartments = [];
let formMasterPreviewToken = "";

function selectedFormMasterAssignment() {
  return formMasterAssignments.find(item => item.id === $("#form-master-assignment-select")?.value) || null;
}

function isFormMasterTechnicalClassName(name) { return /^TC\s*[123]$/i.test(name || ""); }
function isFormMasterTechnicalClass() { return isFormMasterTechnicalClassName(selectedFormMasterAssignment()?.class?.name); }

function updateFormMasterDepartmentFields() {
  const technical = isFormMasterTechnicalClass();
  for (const [hostSelector, termSelector, departmentSelector] of [
    ["#form-master-individual-department-fields", "#form-master-individual-department-term", "#form-master-individual-department"],
    ["#form-master-import-department-fields", "#form-master-import-department-term", "#form-master-import-department"]
  ]) {
    const host = $(hostSelector), term = $(termSelector), department = $(departmentSelector);
    if (host) host.hidden = !technical;
    if (term) { term.disabled = !technical; term.required = technical; }
    if (department) department.disabled = !technical;
  }
  const updateDepartmentRequirement = (termSelector, departmentSelector) => {
    const term = $(termSelector), department = $(departmentSelector);
    if (department) department.required = technical && !(selectedFormMasterAssignment()?.class?.name?.replace(/\s+/g, "").toUpperCase() === "TC1" && term?.value === "FIRST");
  };
  updateDepartmentRequirement("#form-master-individual-department-term", "#form-master-individual-department");
  updateDepartmentRequirement("#form-master-import-department-term", "#form-master-import-department");
}

function formMasterImportDepartmentContext() {
  if (!isFormMasterTechnicalClass()) return { departmentTerm: "", departmentId: "" };
  return { departmentTerm: $("#form-master-import-department-term")?.value || "", departmentId: $("#form-master-import-department")?.value || "" };
}

async function loadFormMasterRoster() {
  const assignment = selectedFormMasterAssignment();
  if (!assignment) { setElementText("#form-master-roster", "Choose an assigned class and session."); return; }
  const data = await api(`/api/form-master/classes/${encodeURIComponent(assignment.classId)}/sessions/${encodeURIComponent(assignment.sessionId)}/roster`);
  const technical = isFormMasterTechnicalClassName(data.class.name);
  setHTML("#form-master-roster", data.students.length ? `<div class="section-intro"><h3>${escapeHTML(data.class.name)} · ${escapeHTML(data.session.name)}</h3><span>${data.students.length} students</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Permanent ID</th><th>Student</th><th>Status</th>${technical ? "<th>Departments by term</th>" : ""}</tr></thead><tbody>${data.students.map(student => { const assignments = student.enrollment.departmentAssignments || []; const departments = assignments.map(item => `${resultTermName(item.term)}: ${item.department?.name || "Department Pending"}`).join(" · ") || "Department Pending"; const missingTerms = ["FIRST", "SECOND", "THIRD"].filter(term => !assignments.some(item => item.term === term)); const assignControl = technical && missingTerms.length ? `<form class="form-master-department-assign" data-enrollment-id="${escapeHTML(student.enrollment.id)}"><label><span>Assign department term</span><select name="term">${missingTerms.map(term => `<option value="${term}">${escapeHTML(resultTermName(term))}</option>`).join("")}</select></label><label><span>Department</span><select name="departmentId" required><option value="">Choose department</option>${formMasterDepartments.map(item => `<option value="${escapeHTML(item.id)}">${escapeHTML(item.name)}</option>`).join("")}</select></label><button class="button secondary" type="submit">Assign</button></form>` : ""; return `<tr><td>${escapeHTML(student.studentId)}</td><td>${escapeHTML(studentFullName(student))}</td><td>${escapeHTML(student.status)}</td>${technical ? `<td>${escapeHTML(departments)}${assignControl}</td>` : ""}</tr>`; }).join("")}</tbody></table></div>` : '<p class="empty-state">No students are enrolled in this class and session yet.</p>');
}

async function initializeFormMasterUI() {
  if (currentUser?.role !== "STAFF" || !alumniCan("FORM_CLASS_MANAGE")) return;
  try {
    formMasterAssignments = await api("/api/form-master/assignments");
    formMasterDepartments = await api("/api/form-master/departments");
    for (const selector of ["#form-master-individual-department", "#form-master-import-department"]) setSelectOptions(selector, formMasterDepartments, item => item.name, "Choose department");
    setSelectOptions("#form-master-assignment-select", formMasterAssignments.map(item => ({ ...item, label: `${item.class.name} · ${item.session.name}` })), item => item.label, "Choose an assigned class");
    updateFormMasterDepartmentFields();
    if (!formMasterAssignments.length) setMessage("#form-master-status", "No class roster has been assigned to your staff account. Contact an administrator.", "error");
    else await loadFormMasterRoster();
  } catch (error) { setMessage("#form-master-status", error.message, "error"); }

  $("#form-master-assignment-select")?.addEventListener("change", () => { updateFormMasterDepartmentFields(); formMasterPreviewToken = ""; if ($("#form-master-commit-import")) $("#form-master-commit-import").disabled = true; loadFormMasterRoster().catch(error => setMessage("#form-master-status", error.message, "error")); });
  for (const selector of ["#form-master-individual-department-term", "#form-master-import-department-term", "#form-master-import-department"]) $(selector)?.addEventListener("change", () => updateFormMasterDepartmentFields());
  $("#form-master-roster")?.addEventListener("submit", async event => {
    const form = event.target.closest(".form-master-department-assign"); if (!form) return;
    event.preventDefault();
    const assignment = selectedFormMasterAssignment();
    if (!assignment) return setMessage("#form-master-status", "Choose an assigned class first.", "error");
    try {
      await api(`/api/form-master/classes/${encodeURIComponent(assignment.classId)}/sessions/${encodeURIComponent(assignment.sessionId)}/roster/${encodeURIComponent(form.dataset.enrollmentId)}/department`, { method: "PATCH", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      setMessage("#form-master-status", "Department assigned to the selected enrollment and term.", "success");
      await loadFormMasterRoster();
    } catch (error) { setMessage("#form-master-status", error.message, "error"); }
  });
  $("#form-master-roster-refresh")?.addEventListener("click", () => loadFormMasterRoster().catch(error => setMessage("#form-master-status", error.message, "error")));
  $("#form-master-individual-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const assignment = selectedFormMasterAssignment();
    if (!assignment) return setMessage("#form-master-status", "Choose an assigned class first.", "error");
    try {
      const response = await api(`/api/form-master/classes/${encodeURIComponent(assignment.classId)}/sessions/${encodeURIComponent(assignment.sessionId)}/roster`, { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))) });
      event.currentTarget.reset();
      const shownName = response.student.name || studentFullName(response.student);
      setMessage("#form-master-status", response.type === "CREATED" ? `Registered ${shownName}. Permanent Student ID: ${response.student.studentId}.` : `Added ${shownName} (${response.student.studentId}) to this class roster.`, "success");
      if (["ENROLLED", "CREATED"].includes(response.type)) await loadFormMasterRoster();
    } catch (error) { setMessage("#form-master-status", error.message, "error"); }
  });

  const csvForm = $("#form-master-csv-form");
  const readStudentUpload = async () => {
    const file = csvForm?.elements.csvFile.files?.[0];
    if (!file) throw new Error("Choose an Excel workbook or CSV file first.");
    const isWorkbook = file.name.toLowerCase().endsWith(".xlsx");
    if (file.size > (isWorkbook ? 1_000_000 : 500_000)) throw new Error(isWorkbook ? "Excel workbooks must be 1 MB or smaller." : "CSV files must be 500 KB or smaller.");
    if (!isWorkbook) return { file, body: { csvText: await file.text() }, token: `${file.name}:${file.size}:${file.lastModified}` };
    const bytes = new Uint8Array(await file.arrayBuffer()); let binary = "";
    for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
    return { file, body: { workbookBase64: btoa(binary) }, token: `${file.name}:${file.size}:${file.lastModified}` };
  };
  $("#form-master-preview-import")?.addEventListener("click", async () => {
    const assignment = selectedFormMasterAssignment();
    try {
      if (!assignment) throw new Error("Choose an assigned class first.");
      const upload = await readStudentUpload();
      const departmentContext = formMasterImportDepartmentContext();
      const preview = await api(`/api/form-master/classes/${encodeURIComponent(assignment.classId)}/sessions/${encodeURIComponent(assignment.sessionId)}/preview`, { method: "POST", body: JSON.stringify({ ...upload.body, ...departmentContext }) });
      formMasterPreviewToken = `${upload.token}|${departmentContext.departmentTerm}|${departmentContext.departmentId}`;
      const summary = preview.summary;
      setHTML("#form-master-import-preview", `<p role="status">Preview: ${summary.total} rows · ${summary.matched + summary.newStudents} ready to process · ${summary.warnings} duplicate warnings · ${summary.rejected} rejected.</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Row</th><th>Student</th><th>Existing ID</th><th>Preview status</th><th>Details</th></tr></thead><tbody>${preview.rows.map(row => `<tr><td>${row.row}</td><td>${escapeHTML([row.firstName,row.middleName,row.lastName].filter(Boolean).join(" "))}</td><td>${escapeHTML(row.studentId || "—")}</td><td>${escapeHTML(row.status.replaceAll("_", " "))}</td><td>${escapeHTML(row.matchedStudent ? `${row.matchedStudent.name} (${row.matchedStudent.studentId}) · ${row.reason}` : row.reason)}</td></tr>`).join("")}</tbody></table></div>`);
      $("#form-master-commit-import").disabled = !preview.rows.some(row => row.status === "MATCHED" || row.status === "NEW_STUDENT");
      setMessage("#form-master-import-status", "Review every row. Existing students are matched first; invalid and duplicate rows will not be imported.", "success");
    } catch (error) { formMasterPreviewToken = ""; $("#form-master-commit-import").disabled = true; setMessage("#form-master-import-status", error.message, "error"); }
  });
  $("#form-master-commit-import")?.addEventListener("click", async () => {
    const assignment = selectedFormMasterAssignment();
    try {
      if (!assignment) throw new Error("Choose an assigned class first.");
      const upload = await readStudentUpload();
      const departmentContext = formMasterImportDepartmentContext();
      const contextToken = `${upload.token}|${departmentContext.departmentTerm}|${departmentContext.departmentId}`;
      if (!formMasterPreviewToken || contextToken !== formMasterPreviewToken) throw new Error("The file or department selection changed after preview. Preview it again before importing.");
      const result = await api(`/api/form-master/classes/${encodeURIComponent(assignment.classId)}/sessions/${encodeURIComponent(assignment.sessionId)}/import`, { method: "POST", body: JSON.stringify({ ...upload.body, ...departmentContext }) });
      const { summary } = result;
      setHTML("#form-master-import-preview", `<p>Import results: ${summary.enrolled} enrolled with existing or newly assigned IDs · ${summary.alreadyEnrolled} already enrolled · ${summary.rejected} rejected.</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Row</th><th>Student</th><th>Permanent ID</th><th>Status</th><th>Details</th></tr></thead><tbody>${result.rows.map(row => `<tr><td>${row.row}</td><td>${escapeHTML([row.firstName,row.middleName,row.lastName].filter(Boolean).join(" "))}</td><td>${escapeHTML(row.studentId || row.matchedStudent?.studentId || "—")}</td><td>${escapeHTML(row.status.replaceAll("_", " "))}</td><td>${escapeHTML(row.reason || "")}</td></tr>`).join("")}</tbody></table></div>`);
      formMasterPreviewToken = ""; $("#form-master-commit-import").disabled = true;
      setMessage("#form-master-import-status", "Import completed. Every submitted row has a result above.", "success");
      await loadFormMasterRoster();
    } catch (error) { setMessage("#form-master-import-status", error.message, "error"); }
  });
}

async function initializeFormMasterAdminUI() {
  if (!alumniCan("STUDENTS_MANAGE")) return;
  try {
    const options = await api("/api/admin/form-master/options");
    for (const [selector, items, label] of [
      ["#form-master-assignment-form [name=staffProfileId]", options.staff, item => `${item.fullName}${item.userId ? " · linked account" : " · no account"}`],
      ["#form-master-assignment-form [name=classId]", options.classes, item => item.name],
      ["#form-master-assignment-form [name=sessionId]", options.sessions, item => item.name]
    ]) setSelectOptions(selector, items, label);
    await loadFormMasterAdminLists();
  } catch (error) { setMessage("#form-master-assignment-status", error.message, "error"); }
  $("#form-master-assignment-form")?.addEventListener("submit", async event => {
    event.preventDefault(); const form = event.currentTarget;
    await window.AdminAction.run({ lockElement: form, statusElement: $("#form-master-assignment-status"), actionName: "Form Master assignment", operation: () => api("/api/admin/form-master/assignments", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) }), successMessage: "Form Master assignment saved.", onSuccess: () => form.reset(), refresh: loadFormMasterAdminLists });
  });

  $("#refresh-pending-student-registrations")?.addEventListener("click", () => loadFormMasterAdminLists().catch(error => showToast(error.message, "error")));
  $("#pending-student-registrations-list")?.addEventListener("submit", async event => {
    const form = event.target.closest("[data-pending-registration]");
    if (!form) return;
    event.preventDefault();
    await window.AdminAction.run({ lockElement: form, statusElement: $("#form-master-assignment-status"), actionName: "student approval and enrollment", operation: () => api(`/api/admin/student-registration-requests/${encodeURIComponent(form.dataset.pendingRegistration)}/approve`, { method: "POST", body: "{}" }), successMessage: "Student identity approved and enrolled.", onSuccess: saved => setMessage("#form-master-assignment-status", "Student identity approved and enrolled. Permanent Student ID: " + saved.student.studentId + ".", "success"), refresh: async () => { await loadFormMasterAdminLists(); await loadStudents(); } });
  });
}

async function loadFormMasterAdminLists() {
  const [assignments, pending] = await Promise.all([api("/api/admin/form-master/assignments"), api("/api/admin/student-registration-requests")]);
  setHTML("#form-master-assignment-list", assignments.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Class</th><th>Session</th><th>Form Master</th></tr></thead><tbody>${assignments.map(item => `<tr><td>${escapeHTML(item.class.name)}</td><td>${escapeHTML(item.session.name)}</td><td>${escapeHTML(item.staffProfile.fullName)}</td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No Form Master assignments yet.</p>');
  setHTML("#pending-student-registrations-list", pending.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Requested class/session</th><th>Details</th><th>Approval</th></tr></thead><tbody>${pending.map(item => `<tr><td>${escapeHTML([item.firstName,item.middleName,item.lastName].filter(Boolean).join(" "))}</td><td>${escapeHTML(item.class.name)} · ${escapeHTML(item.session.name)}</td><td>${escapeHTML([item.dateOfBirth ? formatDate(item.dateOfBirth) : "",item.email || "",item.phone || ""].filter(Boolean).join(" · ") || "—")}</td><td><form data-pending-registration="${escapeHTML(item.id)}"><button class="button" type="submit">Approve and assign ID</button></form></td></tr>`).join("")}</tbody></table></div>` : '<p class="empty-state">No student registrations are waiting for approval.</p>');
}

let centralSettingsCache;
async function loadCentralSettings() {
  const data = await api("/api/admin/settings"); centralSettingsCache=data; const s=data.settings;
  const put=(section,name,value)=>{const e=document.querySelector('[data-settings-form="'+section+'"] [name="'+name+'"]');if(e)e.value=value??"";};
  const p=s.schoolProfile;
  for(const k of ["name","abbreviation","logoUrl","address","phone","email","motto","principalName","principalTitle"])put("schoolProfile",k,p[k]);
  const signaturePreview=$("#principal-signature-preview"), signatureEmpty=$("#principal-signature-empty"); if(signaturePreview){signaturePreview.hidden=!p.principalSignatureUrl;if(p.principalSignatureUrl)signaturePreview.src=p.principalSignatureUrl;} if(signatureEmpty)signatureEmpty.hidden=!!p.principalSignatureUrl;
  for(const k of ["navy","accent","gold"])put("schoolProfile",k,p.colours[k]);
  document.querySelector('[data-settings-form="schoolProfile"] [name="principalPublic"]').checked=!!p.principalPublic;
  put("academic","calendars",s.academic.calendars.map(x=>[x.sessionId,x.term,x.startsOn,x.endsOn].join(", ")).join("\n"));
  s.assessment.caMaxima.forEach((x,i)=>put("assessment","ca"+(i+1),x));
  put("assessment","examinationMaximum",s.assessment.examinationMaximum);put("assessment","totalMaximum",s.assessment.totalMaximum);
  put("assessment","gradeBoundaries",s.assessment.gradeBoundaries.map(x=>x.grade+", "+x.minimum).join("\n"));
  put("promotion","minimumAverage",s.promotion.minimumAverage);
  put("promotion","subjectRequirements",s.promotion.subjectRequirements.map(x=>x.subjectId+", "+x.minimumScore).join("\n"));
  document.querySelector('[data-settings-form="promotion"] [name="requireReason"]').checked=!!s.promotion.reviewSettings.requireReason;
  document.querySelector('[data-settings-form="promotion"] [name="allowOverride"]').checked=!!s.promotion.reviewSettings.allowOverride;
  for(const k of ["absent","exempt","incomplete","retake"])put("resultPolicies",k,s.resultPolicies[k]||"");
  for(const k of ["price","scope","schoolAddress","receiptPrefix","receiptFooter"])put("finance",k,s.finance[k]);
  document.querySelector('[data-settings-form="finance"] [name="paymentRequired"]').checked=!!s.finance.paymentRequired;
  put("assessmentDomains","domains",JSON.stringify(s.assessmentDomains,null,2));
  setElementText("#school-settings-summary","Settings revision "+data.revision+"; policies are stored as immutable versions.");
  setHTML("#settings-session-catalog",data.sessions.map(x=>escapeHTML(x.name)+" · "+escapeHTML(x.id)+(x.isCurrent?" (current)":"")).join("<br>")||"No sessions.");
  setHTML("#settings-subject-catalog",data.subjects.map(x=>escapeHTML(x.name)+" · "+escapeHTML(x.id)).join("<br>")||"No subjects.");
  const audit=await api("/api/admin/settings/audit");
  setHTML("#school-settings-audit-list",audit.length?'<div class="table-wrap"><table class="data-table"><thead><tr><th>Date</th><th>Section</th><th>User</th><th>Reason</th><th>Previous</th><th>New</th></tr></thead><tbody>'+audit.map(x=>'<tr><td>'+escapeHTML(formatDate(x.createdAt))+'</td><td>'+escapeHTML(x.section)+'</td><td>'+escapeHTML(x.actor?.email||"")+'</td><td>'+escapeHTML(x.reason)+'</td><td><pre>'+escapeHTML(JSON.stringify(x.before))+'</pre></td><td><pre>'+escapeHTML(JSON.stringify(x.after))+'</pre></td></tr>').join("")+'</tbody></table></div>':'<p class="empty-state">No settings changes recorded.</p>');
}
function initializeCentralSettings() {
  if(currentUser?.role!=="ADMIN"||!alumniCan("SYSTEM_MANAGE"))return;
  document.querySelectorAll("[data-settings-tab]").forEach(b=>b.addEventListener("click",()=>{document.querySelectorAll("[data-settings-tab]").forEach(x=>x.classList.toggle("active",x===b));document.querySelectorAll("[data-settings-pane]").forEach(x=>x.classList.toggle("active",x.dataset.settingsPane===b.dataset.settingsTab));}));
  $("#school-settings-refresh")?.addEventListener("click",()=>loadCentralSettings().catch(e=>setMessage("#school-settings-status",e.message,"error")));
  document.querySelectorAll("[data-open-section=academics]").forEach(b=>b.addEventListener("click",()=>openSection("academics")));
  document.querySelectorAll("[data-settings-form]").forEach(form=>form.addEventListener("submit",async event=>{
    event.preventDefault();const section=form.dataset.settingsForm,f=Object.fromEntries(new FormData(form)),reason=f.reason;delete f.reason;
    const lines=v=>v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean),pairs=v=>lines(v).map(x=>x.split(/[;,]\s*/));
    try{
      let settings;
      if(section==="schoolProfile"){const {navy,accent,gold,...profile}=f;settings={...profile,principalSignatureUrl:centralSettingsCache?.settings?.schoolProfile?.principalSignatureUrl||"",principalPublic:form.elements.principalPublic.checked,colours:{navy,accent,gold}};}
      else if(section==="academic")settings={...centralSettingsCache.settings.academic,calendars:pairs(f.calendars).map(([sessionId,term,startsOn,endsOn])=>({sessionId,term:term?.toUpperCase(),startsOn,endsOn}))};
      else if(section==="assessment")settings={caMaxima:[1,2,3,4].map(i=>Number(f["ca"+i])),examinationMaximum:Number(f.examinationMaximum),totalMaximum:Number(f.totalMaximum),gradeBoundaries:pairs(f.gradeBoundaries).map(([grade,minimum])=>({grade,minimum:Number(minimum)}))};
      else if(section==="promotion")settings={minimumAverage:Number(f.minimumAverage),subjectRequirements:pairs(f.subjectRequirements).map(([subjectId,minimumScore])=>({subjectId,minimumScore:Number(minimumScore)})),reviewSettings:{requireReason:form.elements.requireReason.checked,allowOverride:form.elements.allowOverride.checked}};
      else if(section==="resultPolicies")settings=Object.fromEntries(["absent","exempt","incomplete","retake"].map(k=>[k,f[k]||null]));
      else if(section==="finance")settings={price:Number(f.price),scope:f.scope,schoolAddress:f.schoolAddress,receiptPrefix:f.receiptPrefix,receiptFooter:f.receiptFooter,paymentRequired:form.elements.paymentRequired.checked};
      else settings=JSON.parse(f.domains||"[]");
      await api("/api/admin/settings/"+section,{method:"PUT",body:JSON.stringify({reason,settings})});
      const status=form.querySelector(".form-status");if(status){status.textContent="Settings saved and audit history recorded.";status.className="form-status success";}await loadCentralSettings();
    }catch(error){const status=form.querySelector(".form-status");if(status){status.textContent=error.message;status.className="form-status error";}}
  }));
  $("#school-logo-upload-form")?.addEventListener("submit",async event=>{event.preventDefault();try{await api("/api/admin/settings/profile/logo",{method:"POST",body:new FormData(event.currentTarget)});setMessage("#school-settings-status","Logo saved in a new settings version.","success");await loadCentralSettings();}catch(error){setMessage("#school-settings-status",error.message,"error");}});
  $("#principal-signature-upload-form")?.addEventListener("submit",async event=>{event.preventDefault();const form=event.currentTarget,button=form.querySelector('[type="submit"]');if(form.dataset.submitting==="true")return;form.dataset.submitting="true";if(button)button.disabled=true;try{const result=await api("/api/admin/settings/profile/principal-signature",{method:"POST",body:new FormData(form)});window.AdminUIWorkflows.applyPrincipalSignatureResult(centralSettingsCache,result,$("#principal-signature-preview"),$("#principal-signature-empty"));setMessage("#principal-signature-status",result.unchanged?"This signature is already saved. No duplicate file or settings version was created.":"Principal signature saved and audited.","success");form.reset();}catch(error){window.AdminUIWorkflows.restorePrincipalSignaturePreview(centralSettingsCache,$("#principal-signature-preview"),$("#principal-signature-empty"));setMessage("#principal-signature-status",error.message,"error");}finally{delete form.dataset.submitting;if(button)button.disabled=false;}});
  $("#principal-signature-upload-form [name=image]")?.addEventListener("change",event=>{const file=event.currentTarget.files?.[0],preview=$("#principal-signature-preview"),empty=$("#principal-signature-empty");if(!file||!preview)return;if(preview.dataset.objectUrl)URL.revokeObjectURL(preview.dataset.objectUrl);const url=URL.createObjectURL(file);preview.dataset.objectUrl=url;preview.src=url;preview.hidden=false;if(empty)empty.hidden=true;});
  $("#principal-signature-remove-form")?.addEventListener("submit",async event=>{event.preventDefault();try{await api("/api/admin/settings/profile/principal-signature/remove",{method:"POST",body:JSON.stringify({reason:event.currentTarget.elements.reason.value})});setMessage("#principal-signature-status","Principal signature removed and audited.","success");event.currentTarget.reset();await loadCentralSettings();}catch(error){setMessage("#principal-signature-status",error.message,"error");}});
}
let reportSheetData = null;
const reportCalculatedFields = new Set(["session","term","daysPresent","daysAbsent","totalSchoolDays","average","overallPosition","resultRemarks"]);
const reportSchoolRecordFields = new Set(["studentPhoto","studentName","studentId","class","admissionDetails","affectiveAssessment","psychomotorAssessment","teacherComment","principalComment","principalName","principalSignature"]);
const reportManualFields = new Set(["affectiveAssessment","psychomotorAssessment","teacherComment","principalComment"]);
const reportUnavailableFields = new Set(["daysPresent","daysAbsent","totalSchoolDays","admissionDetails","affectiveAssessment","psychomotorAssessment","teacherComment","principalComment"]);
function reportFieldHelp(id, prefix) {
  if (prefix === "column") return "Calculated from the approved result entry for each published term.";
  if (reportManualFields.has(id)) return reportUnavailableFields.has(id) ? "MANUAL ENTRY · Unavailable until this record can be saved for a student." : "MANUAL ENTRY · Entered by authorized staff when that record is supported.";
  if (reportUnavailableFields.has(id)) return "UNAVAILABLE · The current report data does not include this saved record yet.";
  if (reportCalculatedFields.has(id)) return "AUTOMATIC · Requires all required term results to be approved and published.";
  if (["schoolLogo","schoolName","abbreviation","address","contacts","motto","principalName"].includes(id)) return "SCHOOL SETTINGS · Uses the saved school profile.";
  if (reportSchoolRecordFields.has(id)) return "SCHOOL RECORD · Uses the saved student or class record.";
  return "REPORT SETTING · Uses the selected report period or saved layout.";
}
function reportFieldRow(field, prefix) {
  const unavailable = prefix === "field" && reportUnavailableFields.has(field.id);
  return '<div class="report-designer-row'+(unavailable?' unavailable':'')+'"><label class="check-row"><input type="checkbox" data-report-' + prefix + '-visible="' + escapeHTML(field.id) + '" ' + (field.visible ? 'checked' : '') + (unavailable?' disabled':'')+'><span>Show ' + escapeHTML(field.label) + '</span></label><label><span>Printed label</span><input data-report-' + prefix + '-label="' + escapeHTML(field.id) + '" maxlength="120" value="' + escapeHTML(field.label) + '"'+(unavailable?' disabled':'')+'><small>' + escapeHTML(reportFieldHelp(field.id, prefix)) + '</small></label><label><span>Display order</span><input data-report-' + prefix + '-order="' + escapeHTML(field.id) + '" type="number" min="1" max="40" value="' + escapeHTML(field.order) + '"'+(unavailable?' disabled':'')+'></label></div>';
}
function renderReportSheetControls(template) {
  reportSheetData = structuredClone(template);
  const form=$("#report-sheet-form");if(!form)return;
  form.elements.pageLayout.value=template.pageLayout;form.elements.heading.value=template.heading;form.elements.footerText.value=template.footerText||"";
  setHTML("#report-sheet-sections",template.sections.map(section=>'<div class="report-designer-row"><label class="check-row"><input type="checkbox" data-report-section-visible="'+escapeHTML(section.id)+'" '+(section.visible?'checked':'')+'><span>Show '+escapeHTML(section.label)+'</span></label><label><span>Section heading</span><input data-report-section-label="'+escapeHTML(section.id)+'" maxlength="80" value="'+escapeHTML(section.label)+'"><small>Turns this whole report block on or off.</small></label><label><span>Display order</span><input data-report-section-order="'+escapeHTML(section.id)+'" type="number" min="1" max="10" value="'+escapeHTML(section.order)+'"></label></div>').join(""));
  setHTML("#report-sheet-fields",template.fields.map(field=>reportFieldRow(field,"field")).join(""));setHTML("#report-sheet-columns",template.columns.map(field=>reportFieldRow(field,"column")).join(""));renderReportSheetPreview(readReportSheetForm(false));
}
function readReportSheetForm(parseCustom=true) {
  const form=$("#report-sheet-form"),base=structuredClone(reportSheetData);base.pageLayout=form.elements.pageLayout.value;base.heading=form.elements.heading.value.trim();base.footerText=form.elements.footerText.value;
  for(const section of base.sections){section.visible=form.querySelector('[data-report-section-visible="'+CSS.escape(section.id)+'"]').checked;section.label=form.querySelector('[data-report-section-label="'+CSS.escape(section.id)+'"]').value;section.order=Number(form.querySelector('[data-report-section-order="'+CSS.escape(section.id)+'"]').value);}
  for(const [rows,prefix] of [[base.fields,"field"],[base.columns,"column"]])for(const row of rows){row.visible=form.querySelector('[data-report-'+prefix+'-visible="'+CSS.escape(row.id)+'"]').checked;row.label=form.querySelector('[data-report-'+prefix+'-label="'+CSS.escape(row.id)+'"]').value;row.order=Number(form.querySelector('[data-report-'+prefix+'-order="'+CSS.escape(row.id)+'"]').value);}
  return base;
}
function renderReportSheetPreview(template) {
  const host=$("#report-sheet-preview");if(!host)return;host.replaceChildren();
  const frame=document.createElement("iframe");frame.title="Fictional sample official report preview";frame.style.cssText="display:block;width:100%;height:760px;border:0;background:white";host.append(frame);
  const doc=frame.contentDocument;doc.open();doc.write("<!doctype html><html><head></head><body></body></html>");doc.close();
  const savedProfile=centralSettingsCache?.settings?.schoolProfile||{};window.renderOfficialReport({template,school:{name:savedProfile.name||"St. Joseph's Science and Technical College Makurdi",abbreviation:savedProfile.abbreviation||"SJSTCM",logoUrl:savedProfile.logoUrl||"/assets/images/logo.png",address:savedProfile.address||"Makurdi, Benue State",motto:savedProfile.motto||"Diligence and Progress",principalName:savedProfile.principalName||"",principalSignatureUrl:savedProfile.principalSignatureUrl||""},student:{studentId:"SAMPLE-0001",firstName:"Chika",middleName:"Sample",lastName:"Learner"},class:{name:"JSS 2 · Sample Arm"},session:{name:"2026/2027"},term:"FIRST",summary:{average:85.78,overallPosition:"3rd of 28 (sample)"},attendance:{daysPresent:58,daysAbsent:2,totalSchoolDays:60},comments:{teacher:"Fictional teacher remark for layout preview.",principal:"Fictional principal remark for layout preview."},affectiveAssessments:["Responsibility: 4/5 (sample)"],psychomotorAssessments:["Handwriting: 4/5 (sample)"],assessment:{gradeBoundaries:[{grade:"A",minimum:75},{grade:"B",minimum:65},{grade:"C",minimum:55},{grade:"D",minimum:45},{grade:"E",minimum:40},{grade:"F",minimum:0}]},results:[{subject:"Mathematics",caScore:36,examScore:55,totalScore:91,grade:"A"},{subject:"English Studies",caScore:34,examScore:50,totalScore:84,grade:"B"},{subject:"Basic Science",caScore:33,examScore:49,totalScore:82,grade:"B"}]},doc,{actions:false});
  const banner=doc.createElement("div");banner.textContent="SAMPLE DATA · FICTIONAL LEARNER · NOT AN ACTUAL STUDENT RECORD";banner.style.cssText="position:fixed;z-index:3;top:0;left:0;right:0;text-align:center;padding:4px;background:#fff3ef;color:#9d3b26;border:1px solid #9d3b26;font:bold 11px Arial";doc.body.prepend(banner);
}
function initializeReportSheetDesigner() {
  if(currentUser?.role!=="ADMIN"||!alumniCan("SYSTEM_MANAGE"))return;
  const form=$("#report-sheet-form");if(!form)return;
  const preview=()=>{try{renderReportSheetPreview(readReportSheetForm());}catch(error){setMessage("#report-sheet-status",error.message,"error");}};
  form.addEventListener("input",preview);$("#report-sheet-preview-button")?.addEventListener("click",preview);
  $("#report-sheet-print-preview")?.addEventListener("click",()=>{const popup=window.open("","_blank");if(!popup)return setMessage("#report-sheet-status","Allow pop-ups to print the fictional sample.","error");const frame=$("#report-sheet-preview iframe"),doc=popup.document;doc.open();doc.write(frame?.contentDocument?.documentElement?.outerHTML||"<!doctype html><html><body></body></html>");doc.close();popup.focus();popup.print();});
  $("#report-sheet-reset")?.addEventListener("click",async()=>{try{const data=await api("/api/admin/settings");renderReportSheetControls(data.defaultReportSheet);}catch(error){setMessage("#report-sheet-status",error.message,"error");}});
  form.addEventListener("submit",async event=>{event.preventDefault();try{const template=readReportSheetForm(),reason=form.elements.reason.value;await api("/api/admin/settings/reportSheet",{method:"PUT",body:JSON.stringify({reason,settings:template})});setMessage("#report-sheet-status","Report-sheet layout saved and versioned.","success");const data=await api("/api/admin/settings");renderReportSheetControls(data.settings.reportSheet);form.elements.reason.value=reason;}catch(error){setMessage("#report-sheet-status",error.message,"error");}});
}
async function loadReportSheetDesigner(){const data=await api("/api/admin/settings");renderReportSheetControls(data.settings.reportSheet||data.defaultReportSheet);}

async function initializeAdmin() {

  try {

    await loadCurrentUser();
    if (currentUser?.mustChangePassword) return;
    const pathSection = location.pathname.match(/^\/admin\/([^/]+)\/?$/)?.[1];
    const requestedSection = decodeURIComponent(location.hash.slice(1) || new URLSearchParams(location.search).get("section") || pathSection || "overview");

    initializeFormMasterUI();
    initializeFormMasterAdminUI();

    initializeStaffManagement();
    initializeContentManagement();
    initializeCentralSettings();
    initializeReportSheetDesigner();


    const initializationJobs = [loadOverview()];
    if (alumniCan("STUDENTS_VIEW") || alumniCan("STUDENTS_MANAGE")) initializationJobs.push(loadStudents(), loadStudentFormOptions(), loadOverviewStudents());
    if (alumniCan("ACADEMICS_VIEW") || alumniCan("ACADEMICS_MANAGE")) initializationJobs.push(loadAcademics(), loadClasses());
    if (alumniCan("ALUMNI_VIEW") || alumniCan("ALUMNI_MANAGE")) initializationJobs.push(loadAlumni(), loadAlumniYears());
    if (alumniCan("ALUMNI_VERIFY")) initializationJobs.push(loadUpdateRequests());
    if (currentUser?.role === "ADMIN") initializationJobs.push(loadMessages(), loadPublicSettings());
    if (currentUser?.role === "ADMIN" && alumniCan("SYSTEM_MANAGE")) initializationJobs.push(loadCentralSettings());
    if (currentUser?.role === "ADMIN" && alumniCan("SYSTEM_MANAGE")) initializationJobs.push(loadReportSheetDesigner());
    await Promise.all(initializationJobs);

    if (sectionInfo[requestedSection]) {
      window.__adminRoutingFromHistory = true;
      openSection(requestedSection);
      window.__adminRoutingFromHistory = false;
    }

    initializeResultUI();


    console.log(
      "ADMIN DASHBOARD INITIALIZED"
    );


  } catch (error) {

    console.error(
      "ADMIN INITIALIZATION ERROR:",
      error
    );


    if (
      error.message !==
      "Authentication required"
    ) {

      showToast(
        error.message,
        "error"
      );

    }

  }

}


initializeAdmin();
