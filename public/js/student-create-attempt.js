(() => {
  window.StudentCreateAttempt = {
    create({ storage, actorId, createKey }) {
      if (!actorId) throw new Error("An authenticated Admin is required.");
      const storageKey = `sjstcm.student.createRequestKey:${encodeURIComponent(String(actorId))}`;
      let key = null;
      try { key = storage?.getItem(storageKey) || null; } catch {}
      const save = value => { try { if (value) storage?.setItem(storageKey, value); else storage?.removeItem(storageKey); } catch {} };
      return {
        begin() { if (!key) { key = createKey(); save(key); } return key; },
        complete() { key = null; save(null); },
        abandon() { key = createKey(); save(key); return key; }
      };
    }
  };
})();
