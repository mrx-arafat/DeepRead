import { Search, X } from "lucide-react";
import { useId, type RefObject } from "react";
import { MAX_SEARCH_QUERY_LENGTH } from "../../../shared/search.ts";

type Props = { field: RefObject<HTMLInputElement | null>; label: string; value: string; onType: (query: string) => void; onEnter: (back: boolean) => void; onFocus?: () => void };

export function FindField({ field, label, value, onType, onEnter, onFocus }: Props) {
  const id = useId();
  return (
    <div className="find-field">
      <Search size={18} aria-hidden />
      <label className="visually-hidden" htmlFor={id}>{label}</label>
      <input
        ref={field}
        id={id}
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        maxLength={MAX_SEARCH_QUERY_LENGTH}
        placeholder={label}
        value={value}
        onFocus={onFocus}
        onChange={(event) => onType(event.target.value)}
        onKeyDown={(event) => {
          // Enter that ends a word being composed (Bangla, Japanese) is not a search.
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onEnter(event.shiftKey);
        }}
      />
      {value && (
        <button type="button" className="find-clear" aria-label="Clear the search" title="Clear" onClick={() => { onType(""); field.current?.focus(); }}>
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}
