// Move a row of a dock face into the pane's foot, under the scroll region, so it
// stays in sight however far the page is scrolled and at any zoom.
//
// ⚠ WHY NOT `position: sticky`. Three boxes between a face and the pane's
// scroll region would each break it: the editor box is a scroll container of
// its own, the zoom frame clips, and a zoomed pane is a CSS transform, which
// sticky positions are worked out without.
//
// A face also paints where there is no foot (a card parked in a rail). There
// the row stays where it is in the panel.

/** `show`: whether the row's own tab is the one on screen. Out of its panel the
 *  row is no longer hidden with it, so it has to be told. */
export function faceFoot(row: HTMLElement, show: boolean) {
  const foot = row.closest('.faceplate')?.querySelector<HTMLElement>(':scope > [data-face-foot]');
  const apply = (on: boolean) => {
    if (foot) row.style.display = on ? '' : 'none';
  };
  if (foot) {
    foot.appendChild(row);
    row.classList.add('in-foot');
  }
  apply(show);
  return {
    update: apply,
    destroy: () => row.remove(),
  };
}
