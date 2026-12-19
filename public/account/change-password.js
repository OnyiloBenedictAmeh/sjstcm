"use strict";

const form = document.querySelector("#change-password-form");
const status = document.querySelector("#password-change-status");
let portalRole = null;

function destination(role) {
  return role === "ADMIN" || role === "STAFF" ? "/admin/" : role === "STUDENT" ? "/student/index.html" : role === "ALUMNI" ? "/alumni/index.html" : "/";
}

async function loadAccount() {
  try {
    const response = await fetch("/api/auth/me", { credentials: "include", cache: "no-store" });
    if (!response.ok) { window.location.replace("/student/login.html?notice=session-expired"); return; }
    const user = await response.json(); portalRole = user.role;
    if (!user.mustChangePassword) { window.location.replace(destination(user.role)); return; }
    const label = user.username || user.email || user.staffProfile?.fullName || user.student?.firstName || "account";
    document.querySelector("#password-welcome").textContent = `Hello ${label}. Change your temporary password to unlock your portal.`;
  } catch {
    status.textContent = "Unable to verify your session. Refresh and try again.";
  }
}

form?.addEventListener("submit", async event => {
  event.preventDefault();
  const values = new FormData(form), currentPassword = values.get("currentPassword"), newPassword = values.get("newPassword"), confirmPassword = values.get("confirmPassword");
  if (newPassword !== confirmPassword) { status.textContent = "The new passwords do not match."; return; }
  status.textContent = "Updating password…";
  const submit = form.querySelector("button[type=submit]"); submit.disabled = true;
  try {
    const response = await fetch("/api/auth/change-password", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, newPassword }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Unable to change password.");
    status.textContent = "Password changed. Redirecting to your portal…";
    window.location.replace(destination(portalRole));
  } catch (error) { status.textContent = error.message; submit.disabled = false; }
});

document.querySelector("#password-logout")?.addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
  window.location.replace("/student/login.html");
});

loadAccount();
