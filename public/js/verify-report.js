const statusNode = document.querySelector("#verification-status");
const detailsNode = document.querySelector("#verification-details");
const timeNode = document.querySelector("#verification-time");
const reference = location.pathname.split("/").filter(Boolean).at(-1) || "";
const labels = [["schoolName", "School"], ["studentName", "Student"], ["maskedStudentId", "Student ID"], ["class", "Class"], ["session", "Session"], ["reportType", "Report type"], ["publicationStatus", "Publication status"], ["verificationStatus", "Verification status"]];
fetch(`/api/public/report-verifications/${encodeURIComponent(reference)}`, { headers: { Accept: "application/json" } })
  .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || "This reference could not be verified."); return data; })
  .then(data => {
    statusNode.textContent = data.currentlyValid ? "Authentic and currently valid" : `Not currently valid (${data.verificationStatus.toLowerCase()})`;
    statusNode.classList.add(data.currentlyValid ? "valid" : "invalid");
    for (const [key, label] of labels) { const term = document.createElement("dt"), value = document.createElement("dd"); term.textContent = label; value.textContent = data[key] || "—"; detailsNode.append(term, value); }
    detailsNode.hidden = false;
    timeNode.textContent = `Verified ${new Date(data.verifiedAt).toLocaleString()}`;
  })
  .catch(error => { statusNode.textContent = error.message; statusNode.classList.add("invalid"); });
