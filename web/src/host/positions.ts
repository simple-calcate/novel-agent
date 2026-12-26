export interface Place {
  head: number;
  top: number;
  length: number;
}
export interface Destination {
  chapter: string;
  head: number;
}

// A single replaceable bookmark per chapter. Never copy text, selections or times
// here. This preference stays local and independent of the recording timeline.
export class Positions {
  private readonly prefix: string;

  constructor(
    workspace: string,
    private storage: Storage,
  ) {
    this.prefix = "yanzhou:position:" + workspace + ":";
  }

  get(book: string, chapter: string): Place | undefined {
    try {
      const raw = this.storage.getItem(this.prefix + book + ":" + chapter);
      if (!raw) return;
      const { head, top, length } = JSON.parse(raw);
      if (
        Number.isSafeInteger(head) &&
        head >= 0 &&
        Number.isSafeInteger(length) &&
        length >= head &&
        Number.isFinite(top) &&
        top >= 0
      )
        return { head, top, length };
    } catch {
      /* An unreadable bookmark must never prevent opening a book. */
    }
  }

  set(book: string, chapter: string, place: Place) {
    try {
      this.storage.setItem(
        this.prefix + book + ":" + chapter,
        JSON.stringify(place),
      );
    } catch {
      /* Drafts take precedence over reading positions when storage is full. */
    }
  }

  // A lookup may end with closing the window instead of immediately going
  // back. Save only its origin caret, without the selected range or text.
  origin(book: string): Destination | undefined {
    try {
      const { chapter, head } = JSON.parse(
        this.storage.getItem(this.prefix + book + ":~origin") ?? "{}",
      );
      if (
        typeof chapter === "string" &&
        Number.isSafeInteger(head) &&
        head >= 0
      )
        return { chapter, head };
    } catch {
      /* A corrupt shortcut can be ignored. */
    }
  }
  setOrigin(book: string, target?: Destination) {
    try {
      const key = this.prefix + book + ":~origin";
      if (target)
        this.storage.setItem(
          key,
          JSON.stringify({
            chapter: target.chapter,
            head: target.head,
          }),
        );
      else this.storage.removeItem(key);
    } catch {
      /* Optional navigation state. */
    }
  }

  recent(book: string): string[] {
    try {
      const ids = JSON.parse(
        this.storage.getItem(this.prefix + book + ":~recent") ?? "[]",
      );
      return Array.isArray(ids)
        ? ids.filter((id) => typeof id === "string").slice(0, 6)
        : [];
    } catch {
      return [];
    }
  }
  visit(book: string, chapter: string) {
    try {
      const ids = [
        chapter,
        ...this.recent(book).filter((id) => id !== chapter),
      ].slice(0, 6);
      this.storage.setItem(
        this.prefix + book + ":~recent",
        JSON.stringify(ids),
      );
    } catch {
      /* Optional navigation shortcut. */
    }
  }
  forget(book?: string, chapter?: string) {
    try {
      const prefix = this.prefix + (book ? book + ":" : "");
      if (chapter) {
        this.storage.removeItem(prefix + chapter);
        if (this.origin(book!)?.chapter === chapter) this.setOrigin(book!);
        const left = this.recent(book!).filter((id) => id !== chapter);
        if (left.length)
          this.storage.setItem(prefix + "~recent", JSON.stringify(left));
        else this.storage.removeItem(prefix + "~recent");
        return;
      }
      for (let i = this.storage.length - 1; i >= 0; i--) {
        const key = this.storage.key(i);
        if (key?.startsWith(prefix)) this.storage.removeItem(key);
      }
    } catch {
      /* The manuscript is still usable without local bookmarks. */
    }
  }
}

export function resumeAt(body: string, place?: Place) {
  if (!place) return 0;
  if (place.head === place.length && place.length > 0) return body.length;
  const index = Math.min(place.head, body.length);
  // Another window may have changed this chapter since the last visit.
  const code = body.charCodeAt(index);
  return code >= 0xdc00 && code <= 0xdfff ? Math.max(0, index - 1) : index;
}
