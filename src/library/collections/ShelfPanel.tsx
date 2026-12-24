import { Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { SourceShelf } from "../../../shared/collections.ts";
import { plainWords } from "./shelves.ts";

export interface SourceShelves {
  source: string;
  name: string;
  shelves: SourceShelf[];
}

interface Group {
  key: string;
  name: string;
  shelves: { source: string; shelf: SourceShelf }[];
}

/** The shelves under their headings: a source's own groups, and its ungrouped ones under its name. */
export function grouped(all: SourceShelves[], typed: string): Group[] {
  const words = plainWords(typed).split(" ").filter(Boolean);
  const groups = new Map<string, Group>();
  for (const { source, name, shelves } of all) {
    for (const shelf of shelves) {
      const heading = shelf.group ?? name;
      const text = `${shelf.label} ${shelf.name} ${heading}`.toLowerCase();
      if (!words.every((word) => text.includes(word))) continue;
      const key = `${source}/${heading}`;
      const group = groups.get(key) ?? { key, name: heading, shelves: [] };
      group.shelves.push({ source, shelf });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

interface ShelfPanelProps {
  all: SourceShelves[];
  chosen: { source: string; name: string } | null;
  onPick: (source: string, name: string) => void;
}

/** Every shelf there is, by subject, with a box to find one by name. */
export function ShelfPanel({ all, chosen, onPick }: ShelfPanelProps) {
  const [typed, setTyped] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const groups = grouped(all, typed);
  // With a mouse the box is ready to type in; on a phone that would raise the keyboard over the shelves.
  useEffect(() => {
    if (window.matchMedia("(hover: hover)").matches) box.current?.focus();
  }, []);
  return (
    <div className="spot-panel">
      <div className="spot-panel-find">
        <label className="visually-hidden" htmlFor={inputId}>
          Find a shelf by name
        </label>
        <Search size={17} aria-hidden="true" />
        <input ref={box} id={inputId} type="search" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Find a shelf" autoComplete="off" />
      </div>
      <div className="spot-panel-groups">
        {groups.map(({ key, name, shelves }) => (
          <section key={key} aria-label={name}>
            <h3>{name}</h3>
            <ul>
              {shelves.map(({ source, shelf }) => (
                <li key={shelf.name}>
                  <button type="button" aria-current={chosen?.source === source && chosen.name === shelf.name ? "true" : undefined} onClick={() => onPick(source, shelf.name)}>
                    <span>{shelf.label}</span> <small>{shelf.count.toLocaleString("en-US")}</small>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {groups.length === 0 && <p role="status">No shelf is called "{typed.trim()}".</p>}
      </div>
    </div>
  );
}
