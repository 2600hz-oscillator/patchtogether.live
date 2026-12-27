// Sharing a private rack copies the link and then moves to the room, which is a
// different page. The outcome of the copy waits here for that page to say it.

let copied: boolean | null = null;

export const shareLinkReport = {
  set(ok: boolean): void {
    copied = ok;
  },
  /** Once only: true or false for how the copy went, null when nobody shared. */
  take(): boolean | null {
    const was = copied;
    copied = null;
    return was;
  },
};
