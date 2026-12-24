// Unsaved editor text, kept in this browser: phones close background tabs without asking.

export interface Draft {
  /** The version of the page it was written on, so saving still notices other people's changes. */
  base: string;
  body: string;
  values: Record<string, string>;
  at: number;
}

const key = (address: string) => `draft:${address}`;

export function readDraft(address: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key(address)) ?? "null");
    return d && typeof d.base === "string" && typeof d.body === "string" && typeof d.values === "object" && d.values ? d : null;
  } catch {
    return null;
  }
}

export function writeDraft(address: string, draft: Draft) {
  try {
    localStorage.setItem(key(address), JSON.stringify(draft));
  } catch {
    // Private windows and full storage: editing works the same, just without the safety net.
  }
}

export function clearDraft(address: string) {
  try {
    localStorage.removeItem(key(address));
  } catch {}
}
