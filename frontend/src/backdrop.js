// Native dialogs also target the dialog itself when its padding is clicked.
export function outsideDialog(event, close) {
  const dialog = event.currentTarget;
  if (event.target !== dialog) return;
  const {left, right, top, bottom} = dialog.getBoundingClientRect();
  const {clientX:x, clientY:y} = event;
  if (x < left || x > right || y < top || y > bottom) close();
}
