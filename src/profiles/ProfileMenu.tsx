import { ArrowLeftRight, ChevronDown, HandHeart, LogOut, ShieldCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import { Link, useLocation } from "wouter";
import type { Session } from "../../shared/types.ts";
import { useAiRequests } from "../admin/useAiRequests.ts";
import { ADMIN_PATH, framePage, SHARING_PATH } from "../library/framePage.ts";
import { Avatar } from "./Avatar.tsx";
import { useSession } from "./session.tsx";

/**
 * Who is reading, in the corner of the library, and what that reader can do about it: pick someone else, or open the
 * admin page. A disclosure like the book menu's: its items follow the button in tab order, and Escape, a click elsewhere
 * or tabbing away folds them back in. It is in the top bar of every page of the library, so it says which one is open.
 */
export function ProfileMenu({ session }: { session: Session }) {
  const { signOut, startChoosing } = useSession();
  const [path, navigate] = useLocation();
  const { page } = framePage(path);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { profile } = session;
  // The admin hears of a request for an AI helper here, without opening the admin page. Not while reading as someone else.
  const { requests } = useAiRequests(30_000, session.admin && !session.impersonatedBy);
  const waiting = requests.length;

  useEffect(() => {
    if (!open) return;
    function closeOnOutsideClick(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsideClick);
    return () => document.removeEventListener("pointerdown", closeOnOutsideClick);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    setOpen(false);
    trigger.current?.focus();
  }

  function handleBlur(event: FocusEvent<HTMLDivElement>) {
    // Safari does not focus a button when it is pressed, so a null target is a press inside the panel, not Tab leaving.
    if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
  }

  /** Whoever reads next starts on their shelf: this page may be the admin's, or about a book of this reader's. */
  const toShelf = () => page !== "shelf" && navigate("/");

  /** The panel folds in as the page under it changes, and focus stays with its button. */
  function opened() {
    setOpen(false);
    trigger.current?.focus();
  }

  async function leave() {
    setLeaving(true);
    setError(null);
    try {
      // Shows the profiles, and this page goes with it.
      await signOut();
      toShelf();
    } catch (err) {
      setError(err instanceof Error ? err.message : "You could not be signed out. Please try again.");
      setLeaving(false);
    }
  }

  return (
    <div className="profile-menu" ref={root} onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <button
        ref={trigger}
        type="button"
        className="profile-menu-button"
        aria-label={`${profile.name}, profile menu${waiting > 0 ? `, ${waiting} AI request${waiting === 1 ? "" : "s"} waiting` : ""}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((was) => !was)}
      >
        <span className="profile-menu-picture">
          <Avatar profile={profile} size={32} />
          {waiting > 0 && (
            <span className="profile-menu-badge" aria-hidden>
              {waiting}
            </span>
          )}
        </span>
        <span className="profile-menu-name">{profile.name}</span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {open && (
        <div className="profile-menu-panel" id={panelId}>
          {/* Looks at the profiles but stays signed in: choosing oneself again asks for nothing. */}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              startChoosing();
              toShelf();
            }}
          >
            <ArrowLeftRight size={18} aria-hidden /> Switch profile
          </button>
          <button type="button" disabled={leaving} onClick={() => void leave()}>
            <LogOut size={18} aria-hidden /> Sign out
          </button>
          <Link href={SHARING_PATH} aria-current={page === "sharing" ? "page" : undefined} onClick={opened}>
            <HandHeart size={18} aria-hidden /> Sharing
          </Link>
          {session.admin && (
            <Link href={ADMIN_PATH} aria-current={page === "admin" ? "page" : undefined} onClick={opened}>
              <ShieldCheck size={18} aria-hidden /> Admin
              {waiting > 0 && <span className="profile-menu-waiting">{waiting} waiting</span>}
            </Link>
          )}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
