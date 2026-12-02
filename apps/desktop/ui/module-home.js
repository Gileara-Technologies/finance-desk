"use strict";

// A module home that is still being built: the shell draws the frame; the page itself is static.
window.startDesk = async () => {
  await window.DeskShell.load();
};
