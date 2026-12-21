"use strict";


// ============================================================
// LOGIN
// ============================================================

const form =
  document.querySelector(
    "#login-form"
  );

function adminReturnDestination() {
  const candidate = new URLSearchParams(window.location.search).get("returnTo");
  if (!candidate) return new URL("admin/", document.baseURI).href;
  try {
    const url = new URL(candidate, window.location.origin);
    if (url.origin === window.location.origin && url.pathname.startsWith("/admin/")) return url.href;
  } catch { /* Ignore malformed return targets. */ }
  return new URL("admin/", document.baseURI).href;
}

async function redirectIfAuthenticated() {
  if (!form) return;

  try {
    const response = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (!response.ok) return;
    const user = await response.json();
    if (user.mustChangePassword) { window.location.replace("/account/change-password.html"); return; }
    const destination = user.role === "ADMIN" || user.role === "STAFF"
      ? "admin/"
      : user.role === "STUDENT"
        ? "student/index.html"
        : user.role === "ALUMNI"
          ? "alumni/index.html"
          : null;
    if (destination) window.location.replace((user.role === "ADMIN" || user.role === "STAFF") ? adminReturnDestination() : new URL(destination, document.baseURI).href);
  } catch {
    // Keep the login form available when session lookup is temporarily unavailable.
  }
}

redirectIfAuthenticated();

const loginStatus = document.querySelector("#login-status");
const resendVerification = document.querySelector("#resend-verification");
if (loginStatus && new URLSearchParams(window.location.search).get("notice") === "session-expired") {
  loginStatus.textContent = "Your session has expired. Please sign in again.";
}


const passwordToggle =
  document.querySelector("#toggle-password");

passwordToggle?.addEventListener("click", () => {
  const passwordInput =
    document.querySelector("#login-password");

  if (!passwordInput) return;

  const showPassword =
    passwordInput.type === "password";

  passwordInput.type =
    showPassword ? "text" : "password";

  const passwordIcon = passwordToggle.querySelector("i");
  passwordIcon?.classList.toggle("bx-show", !showPassword);
  passwordIcon?.classList.toggle("bx-hide", showPassword);

  passwordToggle.setAttribute(
    "aria-label",
    showPassword ? "Hide password" : "Show password"
  );

  passwordToggle.setAttribute(
    "aria-pressed",
    String(showPassword)
  );
});


form?.addEventListener(
  "submit",
  async event => {

    event.preventDefault();


    const status =
      document.querySelector(
        "#login-status"
      );


    const submitButton =
      form.querySelector(
        'button[type="submit"]'
      );


    // --------------------------------------------------------
    // CLEAR PREVIOUS STATUS
    // --------------------------------------------------------

    if (status) {

      status.textContent =
        "Signing in...";

    }


    // --------------------------------------------------------
    // PREVENT DOUBLE SUBMISSION
    // --------------------------------------------------------

    if (submitButton) {

      submitButton.disabled =
        true;

    }


    try {

      // ------------------------------------------------------
      // COLLECT FORM DATA
      // ------------------------------------------------------

      const data =
        Object.fromEntries(
          new FormData(form)
        );


      const identifier = String(data.email || "").trim();


      const password =
        String(
          data.password || ""
        );


      // ------------------------------------------------------
      // VALIDATION
      // ------------------------------------------------------

      if (!identifier) {

        throw new Error(
          "Please enter your username or email address."
        );

      }


      if (!password) {

        throw new Error(
          "Please enter your password."
        );

      }


      // ------------------------------------------------------
      // LOGIN REQUEST
      // ------------------------------------------------------

      const response =
        await fetch(
          "/api/auth/login",
          {

            method: "POST",

            headers: {
              "Content-Type":
                "application/json"
            },

            credentials:
              "include",

            body:
              JSON.stringify({
                identifier,
                password
              })

          }
        );


      // ------------------------------------------------------
      // READ RESPONSE SAFELY
      // ------------------------------------------------------

      let result = {};


      try {

        result =
          await response.json();

      } catch {

        result = {};

      }


      // ------------------------------------------------------
      // LOGIN FAILED
      // ------------------------------------------------------

      if (!response.ok) {

        if (response.status === 403 && /verify your email/i.test(result.error || "")) {
          if (resendVerification) resendVerification.hidden = false;
        }

        throw new Error(
          result.error ||
          "Login failed. Please check your details."
        );

      }

      if (result.mustChangePassword) {
        window.location.replace("/account/change-password.html");
        return;
      }


      // ------------------------------------------------------
      // SUCCESS
      // ------------------------------------------------------

      if (status) {

        status.textContent =
          "Login successful. Redirecting…";

      }


      // ------------------------------------------------------
      // ROLE-BASED REDIRECT
      // ------------------------------------------------------

      if (
        result.role === "ADMIN" ||
        result.role === "STAFF"
      ) {

        window.location.href = adminReturnDestination();

        return;

      }


      if (
        result.role === "STUDENT"
      ) {

        window.location.href =
          new URL("student/index.html", document.baseURI).href;

        return;

      }

      if (result.role === "ALUMNI") {
        window.location.href =
          new URL("alumni/index.html", document.baseURI).href;
        return;
      }


      // ------------------------------------------------------
      // UNKNOWN ROLE
      // ------------------------------------------------------

      throw new Error(
        "Your account does not have a valid portal role."
      );


    } catch (error) {

      console.error(
        "LOGIN ERROR:",
        error
      );


      if (status) {

        status.textContent =
          error.message ||
          "Unable to sign in.";

      }


      // Re-enable button after failure.

      if (submitButton) {

        submitButton.disabled =
          false;

      }

    }

  }
);

resendVerification?.addEventListener("click", async () => {
  const email = document.querySelector("#login-email")?.value.trim().toLowerCase() || "";
  if (!email) {
    if (loginStatus) loginStatus.textContent = "Enter your email address first.";
    return;
  }
  resendVerification.disabled = true;
  try {
    const response = await fetch("/api/auth/resend-verification", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    const result = await response.json().catch(() => ({}));
    if (loginStatus) loginStatus.textContent = result.message || result.error || "If this account needs verification, instructions will be sent.";
  } catch {
    if (loginStatus) loginStatus.textContent = "Unable to request a verification message right now.";
  } finally {
    resendVerification.disabled = false;
  }
});
