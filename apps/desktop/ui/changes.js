"use strict";

const KIND = { added: "Added", changed: "Changed", fixed: "Fixed" };

window.startDesk = async () => {
  await window.DeskShell.load();
  const notes = await fetch("changelog.json").then((res) => res.json());
  const host = document.getElementById("changes");
  host.replaceChildren();
  for (const release of notes) {
    const card = document.createElement("article");
    card.className = "dash-panel change-card";
    const title = document.createElement("h2");
    title.textContent = `Centra ${release.version}`;
    const when = document.createElement("p");
    when.className = "muted";
    when.textContent = release.date;
    const list = document.createElement("ul");
    list.className = "dash-list";
    for (const item of release.items) {
      const li = document.createElement("li");
      const kind = document.createElement("span");
      kind.className = `change-kind ${item.kind}`;
      kind.textContent = KIND[item.kind] || item.kind;
      li.append(kind, document.createTextNode(" " + item.text));
      list.append(li);
    }
    card.append(title, when, list);
    host.append(card);
  }
  if (notes[0]) localStorage.setItem("centra.seenVersion", notes[0].version);
};
