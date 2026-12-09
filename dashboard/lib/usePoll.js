"use client";

import { useEffect, useState, useCallback } from "react";

// Poll a Next.js API proxy path every `intervalMs` and expose data + reload.
// Pass `initialData` (from a server component) to skip the first loading state.
export function usePoll(path, intervalMs = 10000, initialData = null) {
  const [data, setData] = useState(initialData);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(initialData == null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(path, { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error?.message || `HTTP ${res.status}`);
      }
      setData(json);
      setError(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      await load();
    };
    tick();
    const t = setInterval(tick, intervalMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [load, intervalMs]);

  return { data, error, loading, reload: load };
}

export async function apiAction(path, { method = "POST", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || `HTTP ${res.status}`;
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return json;
}
