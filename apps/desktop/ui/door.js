// Centra's home and Centra HR's home are in the new app (apps/web, docs/UPGRADE-PLAN.md). The old
// addresses (hub.html, hr.html) stay so every link, bookmark and notice still lands in the right
// place: on the web the new app is at /next/; in the desktop app it is the bundled next/index.html,
// with the page after the #. The query (?id=…) goes along, so links to one record still open it.
(function () {
  const path = (document.documentElement.dataset.page || "/") + location.search;
  location.replace(window.__TAURI__ ? `next/index.html#${path}` : `/next${path}`);
})();
