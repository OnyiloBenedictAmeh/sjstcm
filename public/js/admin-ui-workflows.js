(function (root) {
  "use strict";

  function formSnapshot(form) {
    if (!form) return "";
    const values = [];
    for (const field of form.elements || []) {
      if (!field.name || ["submit", "button", "reset"].includes(field.type)) continue;
      let value;
      if (field.type === "file") {
        value = [...(field.files || [])].map(file => [file.name, file.size, file.lastModified, file.type]);
      } else if (field.type === "checkbox" || field.type === "radio") {
        value = Boolean(field.checked);
      } else if (field.multiple) {
        value = [...field.selectedOptions].map(option => option.value);
      } else {
        value = String(field.value ?? "");
      }
      values.push([field.name, value]);
    }
    return JSON.stringify(values);
  }

  function createStudentFormState(form) {
    let cleanSnapshot = formSnapshot(form);
    return Object.freeze({
      markClean() { cleanSnapshot = formSnapshot(form); },
      isDirty() { return formSnapshot(form) !== cleanSnapshot; },
      canClose(confirmDiscard) {
        return !this.isDirty() || Boolean(confirmDiscard("Discard the unsaved student details?"));
      }
    });
  }

  function applyPrincipalSignatureResult(cache, result, preview, emptyMessage) {
    if (!result?.settings || typeof result.settings.principalSignatureUrl !== "string") {
      throw new Error("The server did not return the saved principal signature settings.");
    }
    const settings = result.settings;
    if (cache) {
      cache.revision = result.revision ?? cache.revision;
      cache.versionId = result.versionId ?? cache.versionId;
      cache.settings = { ...cache.settings, schoolProfile: settings };
    }
    const url = settings.principalSignatureUrl;
    if (preview) {
      if (preview.dataset?.objectUrl) {
        URL.revokeObjectURL(preview.dataset.objectUrl);
        delete preview.dataset.objectUrl;
      }
      preview.src = url;
      preview.hidden = !url;
    }
    if (emptyMessage) emptyMessage.hidden = Boolean(url);
    return settings;
  }

  function restorePrincipalSignaturePreview(cache, preview, emptyMessage) {
    const url = cache?.settings?.schoolProfile?.principalSignatureUrl || "";
    if (preview) {
      if (preview.dataset?.objectUrl) {
        URL.revokeObjectURL(preview.dataset.objectUrl);
        delete preview.dataset.objectUrl;
      }
      preview.src = url;
      preview.hidden = !url;
    }
    if (emptyMessage) emptyMessage.hidden = Boolean(url);
  }

  root.AdminUIWorkflows = Object.freeze({ createStudentFormState, applyPrincipalSignatureResult, restorePrincipalSignaturePreview });
})(globalThis);
