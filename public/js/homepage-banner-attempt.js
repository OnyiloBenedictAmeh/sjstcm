(() => {
  window.HomepageBannerCreateAttempt = {
    create({ storage, actorId, createKey }) {
      if (!actorId) throw new Error("An authenticated Admin is required.");
      const storageKey = `sjstcm.homepageBanner.createRequest:${encodeURIComponent(String(actorId))}`;
      let saved = null;
      try { saved = JSON.parse(storage?.getItem(storageKey) || "null"); } catch {}
      const persist = value => { try { value ? storage?.setItem(storageKey, JSON.stringify(value)) : storage?.removeItem(storageKey); } catch {} };
      return {
        begin(fingerprint) {
          if (!saved || saved.fingerprint !== fingerprint) saved = { fingerprint, key: createKey() };
          persist(saved);
          return saved.key;
        },
        pendingKey() { return saved?.key || null; },
        complete(key) {
          if (!key || saved?.key !== key) return;
          saved = null;
          persist(null);
        }
      };
    }
  };
})();
