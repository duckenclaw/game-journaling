import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";

// A markdown textarea that suggests pages after "[[".

export interface Suggestion {
  name: string;
  title: string;
  kind: "game" | "mechanic" | "entity";
}

const KIND_LABELS = { game: "Game", mechanic: "Mechanic", entity: "Enemy or obstacle" };
const MAX_SHOWN = 8;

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
  const caret = useRef<number | null>(null);
  /** The link being typed: where its text starts and what it says so far. */
  const [open, setOpen] = useState<{ start: number; typed: string } | null>(null);
  const [active, setActive] = useState(0);
  const matches = open ? matchSuggestions(suggestions, open.typed) : [];

  // React puts the caret at the end when the value changes from code.
  useLayoutEffect(() => {
    if (caret.current == null) return;
    ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });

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
    caret.current = open.start + text.length;
    onChange(value.slice(0, open.start) + text + rest.replace(/^\]\]/, ""));
    setOpen(null);
    ref.current?.focus();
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
      <span className="admin-hint">Markdown. Type [[ to link to another page.</span>
    </div>
  );
}
