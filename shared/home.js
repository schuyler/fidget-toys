// @ts-check
// Every game's menus link back to the site root, and Escape opens the pause menu.

/**
 * Leave the game (close its connection, if any), then go to the site root.
 * @param {(() => void) | null} [leave]
 */
export function goHome(leave) {
  try { leave?.(); } catch { /* going home anyway */ }
  location.href = '../';
}

/**
 * Wire every `[data-home]` button on the page to go home.
 * @param {() => void} [leave]
 */
export function wireHome(leave) {
  for (const b of Array.from(document.querySelectorAll('[data-home]'))) b.addEventListener('click', () => goHome(leave));
}

/**
 * Escape opens the menu when no dialog is open (an open dialog handles its own
 * Escape: closing, or resuming).
 * @param {HTMLElement} button  the menu button
 * @param {() => boolean} [canOpen]  false to let Escape do something else first
 */
export function escapeOpensMenu(button, canOpen = () => true) {
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.repeat || e.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault(); // used, here or by canOpen: a dialog that opens now mustn't take it as its own and close
    if (canOpen()) button.click();
  });
}
