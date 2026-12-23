(() => {
  const pending = new WeakSet();

  window.AdminAction = {
    async run({ lockElement, statusElement, actionName, operation, successMessage, refresh, onSuccess }) {
      if (lockElement && pending.has(lockElement)) return { state: "pending" };
      if (lockElement) pending.add(lockElement);
      const controls = lockElement?.matches?.("form")
        ? [...lockElement.querySelectorAll('button:not([type]), button[type="submit"], input[type="submit"]')]
        : lockElement ? [lockElement] : [];
      const priorDisabled = controls.map(control => control.disabled);
      controls.forEach(control => { control.disabled = true; });
      const status = (message, kind) => {
        if (!statusElement || statusElement.isConnected === false) {
          window.showToast?.(message, kind === "error" ? "error" : "success");
          return;
        }
        statusElement.textContent = message;
        statusElement.className = `form-status ${kind || ""}`.trim();
      };

      try {
        status(`Saving ${actionName}…`);
        let result;
        try {
          result = await operation();
        } catch (error) {
          const outcome = error?.outcome === "unknown" ? "unknown" : "failed";
          status(outcome === "unknown"
            ? `${actionName} outcome is uncertain. Check the record before retrying. ${error.message}`
            : `${actionName} failed. ${error.message}`, "error");
          return { state: outcome, error };
        }

        status(successMessage, "success");
        try { await onSuccess?.(result); }
        catch (error) {
          status(`${successMessage} Follow-up UI work failed: ${error.message}`, "success");
          return { state: "succeeded", result, followUpError: error };
        }
        try { await refresh?.(result); }
        catch (error) {
          status(`${successMessage} Dashboard refresh failed: ${error.message}`, "success");
          return { state: "succeeded", result, refreshError: error };
        }
        return { state: "succeeded", result };
      } finally {
        controls.forEach((control, index) => { control.disabled = priorDisabled[index]; });
        if (lockElement) pending.delete(lockElement);
      }
    }
  };
})();
