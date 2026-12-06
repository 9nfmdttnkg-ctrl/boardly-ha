"use strict";
const GROUP_COLORS = ["#579bfc", "#00c875", "#a25ddc", "#fdab3d", "#df2f4a", "#037f4c", "#ff158a", "#66ccff"];
const state = { boards: [], boardId: null, data: null, view: "table", showArchived: false, collapsed: {}, query: "", kanbanCol: null };

// ---------------------------------------------------------------- helpers
const $ = (s) => document.querySelector(s);
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
async function api(method, url, body) {
  const res = await fetch(url.replace(/^\//, ""), {
    method, headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
async function loadBoards(selectId) {
  state.boards = await api("GET", "/api/boards");
  if (!state.boards.length) {
    const b = await api("POST", "/api/boards", { name: "My first board" });
    state.boards = await api("GET", "/api/boards");
    selectId = b.board.id;
  }
  if (selectId) state.boardId = selectId;
  if (!state.boards.some((b) => b.id === state.boardId)) state.boardId = state.boards[0].id;
  renderSidebar();
  await loadBoard();
}
async function loadBoard() {
  state.data = await api("GET", `/api/boards/${state.boardId}`);
  const statusCols = state.data.columns.filter((c) => c.type === "status");
  if (!statusCols.some((c) => c.id === state.kanbanCol)) state.kanbanCol = statusCols[0]?.id ?? null;
  render();
}
const labelsOf = (col) => col.settings.labels || [];
const labelFor = (col, name) => labelsOf(col).find((l) => l.name === name);

// ---------------------------------------------------------------- popups / modal
let popupEl = null;
function closePopup() { popupEl?.remove(); popupEl = null; }
document.addEventListener("click", (e) => { if (popupEl && !popupEl.contains(e.target)) closePopup(); });
function openPopup(anchor, children) {
  closePopup();
  popupEl = h("div", { class: "popup" }, children);
  document.body.append(popupEl);
  const r = anchor.getBoundingClientRect();
  popupEl.style.left = Math.min(r.left + window.scrollX, window.innerWidth - 200) + "px";
  popupEl.style.top = r.bottom + window.scrollY + 4 + "px";
  setTimeout(() => {}, 0);
}
function menu(anchor, items) {
  openPopup(anchor, items.map(([label, fn, danger]) =>
    h("div", { class: "mi" + (danger ? " danger" : ""), onclick: () => { closePopup(); fn(); } }, label)));
}
function openModal(content) { const m = $("#modal"); m.replaceChildren(...content); $("#overlay").hidden = false; }
function closeModal() { $("#overlay").hidden = true; }
$("#overlay").addEventListener("mousedown", (e) => { if (e.target.id === "overlay") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeModal(); closePopup(); } });

// ---------------------------------------------------------------- sidebar + topbar
function renderSidebar() {
  $("#boardList").replaceChildren(...state.boards.map((b) =>
    h("div", { class: "board-link" + (b.id === state.boardId ? " active" : ""),
      onclick: () => { state.boardId = b.id; renderSidebar(); loadBoard(); } }, b.name)));
}
$("#newBoard").onclick = async () => {
  const name = prompt("Board name?", "New board");
  if (name === null) return;
  const b = await api("POST", "/api/boards", { name });
  loadBoards(b.board.id);
};
$("#deleteBoard").onclick = async () => {
  if (!confirm(`Delete board "${state.data.board.name}" and everything in it?`)) return;
  await api("DELETE", `/api/boards/${state.boardId}`);
  state.boardId = null;
  loadBoards();
};
$("#boardTitle").addEventListener("blur", async (e) => {
  const name = e.target.textContent.trim() || "Untitled";
  if (name === state.data.board.name) return;
  await api("PATCH", `/api/boards/${state.boardId}`, { name });
  state.boards.find((b) => b.id === state.boardId).name = name;
  renderSidebar();
});
$("#boardTitle").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
document.querySelectorAll(".tab").forEach((t) => t.onclick = () => {
  state.view = t.dataset.view;
  document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
  render();
});
$("#showArchived").onchange = (e) => { state.showArchived = e.target.checked; render(); };
$("#search").oninput = (e) => { state.query = e.target.value.toLowerCase(); render(); };
$("#automationsBtn").onclick = openAutomations;

// ---------------------------------------------------------------- main render
function visibleItems() {
  return state.data.items.filter((i) =>
    (state.showArchived || !i.archived) &&
    (!state.query || i.name.toLowerCase().includes(state.query) ||
      Object.values(i.values).some((v) => String(v).toLowerCase().includes(state.query))));
}
function render() {
  if (!state.data) return;
  const title = $("#boardTitle");
  if (document.activeElement !== title) title.textContent = state.data.board.name;
  const scroll = $("#content").scrollTop;
  $("#content").replaceChildren(state.view === "table" ? renderTable() : renderKanban());
  $("#content").scrollTop = scroll;
}

// ---------------------------------------------------------------- table view
function renderTable() {
  const { groups, columns } = state.data;
  const items = visibleItems();
  const wrap = h("div");
  for (const g of groups) wrap.append(renderGroup(g, columns, items.filter((i) => i.group_id === g.id)));
  wrap.append(h("button", { class: "btn", onclick: async () => {
    await api("POST", `/api/boards/${state.boardId}/groups`, { name: "New group", color: GROUP_COLORS[groups.length % GROUP_COLORS.length] });
    loadBoard();
  } }, "+ Add new group"));
  return wrap;
}

function renderGroup(g, columns, items) {
  const collapsed = !!state.collapsed[g.id];
  const head = h("div", { class: "group-head" },
    h("span", { class: "arrow", onclick: () => { state.collapsed[g.id] = !collapsed; render(); } }, collapsed ? "▶" : "▼"),
    h("span", { class: "group-name", style: `color:${g.color}`, contenteditable: "true", spellcheck: "false",
      onblur: async (e) => {
        const name = e.target.textContent.trim() || g.name;
        if (name !== g.name) { await api("PATCH", `/api/groups/${g.id}`, { name }); g.name = name; }
      },
      onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } } }, g.name),
    h("span", { class: "group-count" }, `${items.length} item${items.length === 1 ? "" : "s"}`),
    h("button", { class: "icon-btn", title: "Group options", onclick: (e) => { e.stopPropagation(); menu(e.target, [
      ["Change color", () => openPopupColors(e.target, g)],
      ["Delete group", async () => {
        if (!confirm(`Delete group "${g.name}" and its items?`)) return;
        await api("DELETE", `/api/groups/${g.id}`); loadBoard();
      }, true],
    ]); } }, "⋯"));
  const box = h("div", { class: "group" }, head);
  if (collapsed) return box;

  const grid = h("div", { class: "grid" });
  grid.append(h("div", { class: "row head" },
    h("div", { class: "bar", style: `background:${g.color}` }),
    h("div", { class: "cell name" }, "Item"),
    columns.map((c) => colHeader(c)),
    h("div", { class: "cell addcol" }, h("button", { class: "icon-btn", title: "Add column", onclick: (e) => { e.stopPropagation(); addColumnMenu(e.target); } }, "+"))));
  for (const it of items) grid.append(renderRow(g, columns, it));

  // add-item row (also a drop target for "move to end")
  const input = h("input", { type: "text", placeholder: "+ Add item",
    onkeydown: async (e) => {
      if (e.key !== "Enter" || !e.target.value.trim()) return;
      await api("POST", `/api/boards/${state.boardId}/items`, { group_id: g.id, name: e.target.value.trim() });
      loadBoard().then(() => document.querySelector(`[data-add="${g.id}"] input`)?.focus());
    } });
  const addRow = h("div", { class: "row add-row", "data-add": g.id },
    h("div", { class: "bar", style: `background:${g.color};opacity:.4` }),
    h("div", { class: "cell name" }, input));
  wireDrop(addRow, g.id, null);
  grid.append(addRow);

  // summary bars for status columns
  const statusCols = columns.filter((c) => c.type === "status");
  if (statusCols.length && items.length) {
    const sum = h("div", { class: "row summary" }, h("div", { class: "bar", style: "background:transparent" }), h("div", { class: "cell name" }));
    for (const c of columns) {
      const cell = h("div", { class: "cell" });
      if (c.type === "status") {
        const bar = h("div", { class: "sumbar" });
        const counts = {};
        items.forEach((i) => { const v = i.values[c.id] || ""; counts[v] = (counts[v] || 0) + 1; });
        for (const [v, n] of Object.entries(counts))
          bar.append(h("div", { title: `${v || "No status"}: ${n}`, style: `width:${(n / items.length) * 100}%;background:${labelFor(c, v)?.color || "#c4c4c4"}` }));
        cell.append(bar);
      }
      sum.append(cell);
    }
    sum.append(h("div", { class: "cell addcol" }));
    grid.append(sum);
  }
  box.append(grid);
  return box;
}

function openPopupColors(anchor, g) {
  openPopup(anchor, GROUP_COLORS.map((c) => h("div", { class: "opt", style: `background:${c}`, onclick: async () => {
    closePopup(); await api("PATCH", `/api/groups/${g.id}`, { color: c }); loadBoard();
  } }, " ")));
}

function colHeader(c) {
  return h("div", { class: "cell col-head" }, h("span", { title: c.name }, c.name),
    h("button", { class: "icon-btn", onclick: (e) => { e.stopPropagation(); menu(e.target, [
      ["Rename", async () => {
        const name = prompt("Column name", c.name);
        if (name) { await api("PATCH", `/api/columns/${c.id}`, { name }); loadBoard(); }
      }],
      ...(c.type === "status" ? [["Edit labels", () => editLabels(c)]] : []),
      ["Delete column", async () => {
        if (!confirm(`Delete column "${c.name}"?`)) return;
        await api("DELETE", `/api/columns/${c.id}`); loadBoard();
      }, true],
    ]); } }, "⋯"));
}
function addColumnMenu(anchor) {
  const types = [["Status", "status"], ["Priority", "priority"], ["Text", "text"], ["Number", "number"],
    ["Date", "date"], ["Person", "person"], ["Checkbox", "checkbox"]];
  menu(anchor, types.map(([label, type]) => [label, async () => {
    const name = prompt("Column name", label);
    if (!name) return;
    await api("POST", `/api/boards/${state.boardId}/columns`, { name, type });
    loadBoard();
  }]));
}

function renderRow(g, columns, it) {
  const row = h("div", { class: "row item" + (it.archived ? " archived" : ""), draggable: "true", "data-id": it.id });
  row.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", String(it.id)); e.dataTransfer.effectAllowed = "move"; });
  wireDrop(row, g.id, it.id);
  const nameInput = h("input", { type: "text", value: it.name, onchange: (e) => patchItem(it.id, { name: e.target.value.trim() || it.name }) });
  row.append(
    h("div", { class: "bar", style: `background:${g.color}` }),
    h("div", { class: "cell name" }, h("span", { class: "drag-handle", title: "Drag to reorder" }, "⋮⋮"), nameInput,
      h("div", { class: "row-actions" }, h("button", { class: "icon-btn", onclick: (e) => { e.stopPropagation(); menu(e.target, [
        [it.archived ? "Unarchive" : "Archive", () => patchItem(it.id, { archived: !it.archived })],
        ["Delete", async () => { await api("DELETE", `/api/items/${it.id}`); loadBoard(); }, true],
      ]); } }, "⋯"))),
    ...columns.map((c) => h("div", { class: "cell" }, cellEditor(c, it))), h("div", { class: "cell addcol" }));
  return row;
}

function wireDrop(el, groupId, beforeId) {
  el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("dragover"); });
  el.addEventListener("dragleave", () => el.classList.remove("dragover"));
  el.addEventListener("drop", async (e) => {
    e.preventDefault(); el.classList.remove("dragover");
    const id = Number(e.dataTransfer.getData("text/plain"));
    if (!id || id === beforeId) return;
    await api("PATCH", `/api/items/${id}`, { group_id: groupId, before_id: beforeId });
    loadBoard();
  });
}

async function patchItem(id, body) { await api("PATCH", `/api/items/${id}`, body); await loadBoard(); }
const setValue = (it, col, v) => patchItem(it.id, { values: { [col.id]: v } });

function cellEditor(c, it) {
  const v = it.values[c.id];
  switch (c.type) {
    case "status": {
      const lab = labelFor(c, v);
      return h("div", { class: "pill" + (lab ? "" : " empty"), style: lab ? `background:${lab.color}` : "",
        onclick: (e) => {
          e.stopPropagation();
          openPopup(e.currentTarget, [
            ...labelsOf(c).map((l) => h("div", { class: "opt", style: `background:${l.color}`, onclick: () => { closePopup(); setValue(it, c, l.name); } }, l.name)),
            h("div", { class: "opt", style: "background:#c4c4c4", onclick: () => { closePopup(); setValue(it, c, ""); } }, "(clear)"),
          ]);
        } }, lab ? lab.name : "");
    }
    case "checkbox":
      return h("input", { type: "checkbox", checked: !!v, style: "margin:auto", onchange: (e) => setValue(it, c, e.target.checked) });
    case "number":
      return h("input", { type: "number", value: v ?? "", onchange: (e) => setValue(it, c, e.target.value === "" ? "" : Number(e.target.value)) });
    case "date":
      return h("input", { type: "date", value: v ?? "", onchange: (e) => setValue(it, c, e.target.value) });
    default: // text, person
      return h("input", { type: "text", value: v ?? "", placeholder: c.type === "person" ? "Name" : "", onchange: (e) => setValue(it, c, e.target.value) });
  }
}

// ---------------------------------------------------------------- label editor
function editLabels(col) {
  let labels = labelsOf(col).map((l) => ({ ...l }));
  const list = h("div");
  const draw = () => list.replaceChildren(...labels.map((l, i) => h("div", { class: "mrow" },
    h("input", { type: "color", value: l.color, oninput: (e) => (l.color = e.target.value) }),
    h("input", { type: "text", value: l.name, oninput: (e) => (l.name = e.target.value) }),
    h("button", { class: "btn danger", onclick: () => { labels.splice(i, 1); draw(); } }, "✕"))));
  draw();
  openModal([
    h("h2", {}, `Labels for "${col.name}"`), list,
    h("button", { class: "btn", onclick: () => { labels.push({ name: "New label", color: "#579bfc" }); draw(); } }, "+ Add label"),
    h("div", { class: "mfoot" },
      h("button", { class: "btn", onclick: closeModal }, "Cancel"),
      h("button", { class: "btn primary", onclick: async () => {
        labels = labels.filter((l) => l.name.trim());
        await api("PATCH", `/api/columns/${col.id}`, { settings: { ...col.settings, labels } });
        closeModal(); loadBoard();
      } }, "Save")),
  ]);
}

// ---------------------------------------------------------------- kanban view
function renderKanban() {
  const { columns, groups } = state.data;
  const statusCols = columns.filter((c) => c.type === "status");
  if (!statusCols.length) return h("div", { class: "empty-note" }, "Add a Status column in the table view to use Kanban.");
  const col = statusCols.find((c) => c.id === state.kanbanCol) || statusCols[0];
  const items = visibleItems();
  const bar = h("div", { class: "kbar" }, "Group by",
    h("select", { onchange: (e) => { state.kanbanCol = Number(e.target.value); render(); } },
      statusCols.map((c) => h("option", { value: c.id, selected: c.id === col.id }, c.name))));
  const lanes = [...labelsOf(col).map((l) => ({ key: l.name, name: l.name, color: l.color })),
    { key: "", name: "No status", color: "#c4c4c4" }];
  const board = h("div", { class: "kanban" });
  for (const lane of lanes) {
    const laneItems = items.filter((i) => (i.values[col.id] || "") === lane.key);
    const el = h("div", { class: "klane" }, h("h3", { style: `background:${lane.color}` }, h("span", {}, lane.name), h("span", {}, laneItems.length)));
    el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("over"); });
    el.addEventListener("dragleave", () => el.classList.remove("over"));
    el.addEventListener("drop", async (e) => {
      e.preventDefault(); el.classList.remove("over");
      const id = Number(e.dataTransfer.getData("text/plain"));
      if (id) await patchItem(id, { values: { [col.id]: lane.key } });
    });
    for (const it of laneItems) {
      const grp = groups.find((g) => g.id === it.group_id);
      const meta = h("div", { class: "meta" }, grp ? `● ${grp.name}` : "");
      for (const c of columns) {
        const v = it.values[c.id];
        if (c.id === col.id || v === undefined || v === "" || v === false) continue;
        meta.append(h("span", {}, c.type === "checkbox" ? `✓ ${c.name}` : `${c.name}: ${v}`));
      }
      const card = h("div", { class: "kcard", draggable: "true" }, h("div", {}, it.name), meta);
      card.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/plain", String(it.id)));
      el.append(card);
    }
    board.append(el);
  }
  return h("div", {}, bar, board);
}

// ---------------------------------------------------------------- automations
function openAutomations() {
  const { columns, groups, automations } = state.data;
  const statusCols = columns.filter((c) => c.type === "status");
  const list = h("div");
  for (const a of automations) {
    const col = columns.find((c) => c.id === a.column_id);
    const target = a.action === "archive" ? "archive the item" : `move it to "${groups.find((g) => g.id === a.target_group_id)?.name ?? "?"}"`;
    list.append(h("div", { class: "autorow" },
      h("span", {}, `When ${col?.name ?? "?"} becomes "${a.value}" → ${target}`),
      h("button", { class: "btn danger", onclick: async () => { await api("DELETE", `/api/automations/${a.id}`); await loadBoard(); openAutomations(); } }, "Delete")));
  }
  if (!automations.length) list.append(h("p", { class: "hint" }, "No automations yet."));
  const parts = [h("h2", {}, "⚡ Automations"), h("p", { class: "hint" }, "Rules run whenever a status changes (in the table or by dragging on the Kanban board)."), list];
  if (statusCols.length) {
    const colSel = h("select", {}, statusCols.map((c) => h("option", { value: c.id }, c.name)));
    const valSel = h("select");
    const fillVals = () => {
      const c = statusCols.find((x) => x.id === Number(colSel.value));
      valSel.replaceChildren(...labelsOf(c).map((l) => h("option", { value: l.name }, l.name)));
    };
    colSel.onchange = fillVals; fillVals();
    const actSel = h("select", {}, h("option", { value: "move" }, "move item to group"), h("option", { value: "archive" }, "archive item"));
    const grpSel = h("select", {}, groups.map((g) => h("option", { value: g.id }, g.name)));
    actSel.onchange = () => (grpSel.style.display = actSel.value === "move" ? "" : "none");
    parts.push(h("hr"), h("strong", {}, "New automation"),
      h("div", { class: "mrow", style: "margin-top:8px" }, "When", colSel, "becomes", valSel),
      h("div", { class: "mrow" }, "then", actSel, grpSel),
      h("button", { class: "btn primary", onclick: async () => {
        if (!valSel.value) return;
        await api("POST", `/api/boards/${state.boardId}/automations`, {
          column_id: Number(colSel.value), value: valSel.value, action: actSel.value,
          target_group_id: actSel.value === "move" ? Number(grpSel.value) : null });
        await loadBoard(); openAutomations();
      } }, "Add automation"));
  } else parts.push(h("p", { class: "hint" }, "Add a Status column first."));
  parts.push(h("div", { class: "mfoot" }, h("button", { class: "btn", onclick: closeModal }, "Close")));
  openModal(parts);
}

loadBoards();
