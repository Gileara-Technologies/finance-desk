"use strict";

// The What's new page: every release as a timeline. Opening it counts as reading them.
window.startDesk = async () => {
  await window.DeskShell.load();
  await window.DeskNews.renderTimeline(document.getElementById("changes"), window.DeskShell.email);
};
