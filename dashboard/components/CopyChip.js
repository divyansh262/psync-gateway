"use client";

import { useState } from "react";

export default function CopyChip({ value, label }) {
  const [copied, setCopied] = useState(false);

  if (!value) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* ignore */
    }
  };

  return (
    <button
      type="button"
      className="copy-chip"
      onClick={copy}
      title={`Copy ${value}`}
    >
      <span>{label || value}</span>
      <span className="faint">{copied ? "copied" : "copy"}</span>
    </button>
  );
}
