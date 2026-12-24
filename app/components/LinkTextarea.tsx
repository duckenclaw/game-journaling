import { useId, useRef, useState, type KeyboardEvent } from "react";

// A markdown textarea with formatting buttons, which suggests pages after "[[".

export interface Suggestion {
  name: string;
  title: string;
  kind: "game" | "mechanic" | "entity";
}

const KIND_LABELS = { game: "Game", mechanic: "Mechanic", entity: "Enemy or obstacle" };
const MAX_SHOWN = 8;

const icon = (path: string) => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
);

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Titles that start with what was typed come first, then words that do. Matches inside a word only if there's nothing better. */
export function matchSuggestions(all: Suggestion[], typed: string): Suggestion[] {
  const query = normalize(typed);
  const rank = (s: Suggestion) => {
    const title = normalize(s.title);
    if (title.startsWith(query)) return 0;
    if (` ${title}`.includes(` ${query}`)) return 1;
    return title.includes(query) || normalize(s.name).includes(query) ? 2 : 3;
  };
  const ranked = all.map((s) => ({ s, rank: rank(s) }));
  const worst = ranked.some((m) => m.rank < 2) ? 1 : 2;
  return ranked
    .filter((m) => m.rank <= worst)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MAX_SHOWN)
    .map((m) => m.s);
}

export function LinkTextarea({
  name,
  label,
  value,
  onChange,
  suggestions,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: Suggestion[];
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  /** The link being typed: where its text starts and what it says so far. */
  const [open, setOpen] = useState<{ start: number; typed: string } | null>(null);
  const [active, setActive] = useState(0);
  const matches = open ? matchSuggestions(suggestions, open.typed) : [];

  /** Replaces part of the text as if it was typed, so undo keeps working. Then selects `from` to `to`. */
  const replace = (start: number, end: number, text: string, from: number, to = from) => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(start, end);
    if (!document.execCommand(text ? "insertText" : "delete", false, text)) {
      el.setRangeText(text, start, end, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    el.setSelectionRange(from, to);
  };

  const wrap = (before: string, after: string) => {
    const { selectionStart: start, selectionEnd: end, value: text } = ref.current!;
    const selected = text.slice(start, end);
    replace(start, end, before + selected + after, start + before.length, end + before.length);
  };

  /** Puts a marker in front of the current line, or takes it away. */
  const prefixLine = (prefix: string) => {
    const { selectionStart: at, value: text } = ref.current!;
    const start = text.lastIndexOf("\n", at - 1) + 1;
    const end = text.indexOf("\n", at) === -1 ? text.length : text.indexOf("\n", at);
    const line = text.slice(start, end);
    const bare = line.replace(/^(#+|[-*]) +/, "");
    const next = line.startsWith(prefix) ? bare : prefix + bare;
    replace(start, end, next, start + next.length);
  };

  const link = () => {
    const { selectionStart: start, selectionEnd: end } = ref.current!;
    if (start !== end) return wrap("[[", "]]");
    replace(start, end, "[[", start + 2);
    look(ref.current!);
  };

  const tools = [
    { label: "Link to a page", text: "[[ ]]", run: link },
    { label: "Heading", text: "H", run: () => prefixLine("## ") },
    { label: "Bold", text: <b>B</b>, run: () => wrap("**", "**") },
    { label: "Italic", text: <i>I</i>, run: () => wrap("*", "*") },
    { label: "List item", text: icon("M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"), run: () => prefixLine("- ") },
    { label: "Undo", text: icon("M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3"), run: () => (ref.current!.focus(), document.execCommand("undo")) },
  ];

  const look = (el: HTMLTextAreaElement) => {
    const before = el.selectionStart === el.selectionEnd ? el.value.slice(0, el.selectionStart) : "";
    const typed = before.match(/\[\[([^[\]|#\n]*)$/)?.[1];
    setOpen(typed == null ? null : { start: before.length - typed.length, typed });
    setActive(0);
  };

  const insert = (s: Suggestion) => {
    if (!open) return;
    const rest = value.slice(open.start + open.typed.length);
    const text = `${s.name}]]`;
    replace(open.start, value.length - rest.replace(/^\]\]/, "").length, text, open.start + text.length);
    setOpen(null);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (!matches.length || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") setActive((active + 1) % matches.length);
    else if (e.key === "ArrowUp") setActive((active + matches.length - 1) % matches.length);
    else if (e.key === "Enter" || e.key === "Tab") insert(matches[active]);
    else if (e.key === "Escape") setOpen(null);
    else return;
    e.preventDefault();
  };

  return (
    <div className="editor-write">
      <label className="editor-label" htmlFor={id}>
        {label}
      </label>
      <div className="editor-tools" role="toolbar" aria-label="Formatting">
        {tools.map((t) => (
          <button
            key={t.label}
            type="button"
            aria-label={t.label}
            title={t.label}
            // Keeps the caret in the text, and the keyboard open on phones.
            onMouseDown={(e) => e.preventDefault()}
            onClick={t.run}
          >
            {t.text}
          </button>
        ))}
      </div>
      <textarea
        id={id}
        ref={ref}
        name={name}
        value={value}
        spellCheck
        onChange={(e) => {
          onChange(e.target.value);
          look(e.target);
        }}
        onClick={(e) => look(e.currentTarget)}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(null)}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={matches.length > 0}
        aria-controls={`${id}-pages`}
        aria-activedescendant={matches.length ? `${id}-${active}` : undefined}
      />
      <ul id={`${id}-pages`} className="editor-suggestions" role="listbox" aria-label="Pages" hidden={!matches.length}>
        {matches.map((s, i) => (
          <li
            key={`${s.kind}/${s.name}`}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            // Before the textarea loses focus, which would close the list.
            onMouseDown={(e) => {
              e.preventDefault();
              insert(s);
            }}
          >
            {s.title} <span className="admin-hint">{KIND_LABELS[s.kind]}</span>
          </li>
        ))}
      </ul>
      <span className="admin-hint editor-hint">Markdown. Type [[ to link to another page.</span>
    </div>
  );
}
