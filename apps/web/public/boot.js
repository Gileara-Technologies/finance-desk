(function () {
  var root = document.documentElement;
  try {
    var saved = localStorage.getItem("centra.theme");
    var dark = saved === "dark" || (saved !== "light" && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
    root.dataset.theme = dark ? "dark" : "light";
  } catch (e) {
    root.dataset.theme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  var loc = (location.pathname || "") + " " + (location.hash || "").split("?")[0];
  var m = /[\/#](finance|hr|procurement|inventory|projects)(?:\/|$|\s)/i.exec(loc);
  var mod = m ? m[1].toLowerCase() : "centra";
  // One theme unless the person turned a colour per module on (src/lib/theme.ts).
  var coloured = false;
  try {
    coloured = localStorage.getItem("centra.moduleColours") === "1";
  } catch (e) {}
  root.dataset.module = coloured ? mod : "centra";

  function applyBoot() {
    var labels = {
      centra: "Opening Centra…",
      finance: "Opening Centra Finance…",
      hr: "Opening Centra HR…",
      procurement: "Opening Centra Procurement…",
      inventory: "Opening Centra Inventory…",
      projects: "Opening Centra Projects…",
    };
    var mark = document.getElementById("fd-boot-mark");
    var text = document.getElementById("fd-boot-text");
    if (mark) mark.setAttribute("src", "/brand/" + mod + "-mark.svg");
    if (text) text.textContent = labels[mod] || labels.centra;
  }

  if (document.getElementById("fd-boot-mark") || document.getElementById("fd-boot-text")) {
    applyBoot();
  } else {
    document.addEventListener("DOMContentLoaded", applyBoot);
  }
})();
