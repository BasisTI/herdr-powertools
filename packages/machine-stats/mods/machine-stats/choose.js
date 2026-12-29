// Small dialog for choosing which machines show stats. Opened by the palette entry and
// Ctrl+Shift+M. It writes shared "powertools.stats.machines", a map of machine name ("" is this
// computer) to false for the machines to hide; a missing or true entry means shown. The collector
// reads it in tick(), so a hidden machine loses its figures and is no longer polled, and any mod
// drawing from shared "machine-stats" stops showing its row without being edited. Toggling also
// notifies the collector at once, so hiding a machine takes effect before the next tick.
import { div, svg } from "gpui-kit";
import { Button, Checkbox, h_flex, v_flex } from "gpui-base";
import { closeOverlay, machines, setShared, shared, theme } from "herdr";
import * as alias from "./alias.js";
import { STATS_KEY } from "./stats-row.js";

export const SHOWN_KEY = "powertools.stats.machines";
const NONE = "#00000000";
const CHECK = "mods/workspace-chrome/check.svg";
const ROW_HEIGHT = 24;
const ROW_GAP = 2;
const MAX_ROWS = 5;
// The rows stop short of the list's right edge while it scrolls, leaving the scrollbar its own
// lane instead of letting a row's hover or focus border cross it.
const SCROLL_LANE = 14;

// The collector in main.js listens here (module scope is shared by every copy of the mod), so a
// preference change invalidates its state at once rather than on the next tick.
const listeners = new Set();
export function onShownChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Made-up labels for connected machines, shared by the chooser and the standalone panel.
// alias.machine() picks from 24 names, so two machines can land on the same one; in sorted
// real-name order each later collision gets " 2", " 3" and so on. Real names are reserved too,
// so a generated label can never show another connected machine's real name. Real names only
// choose which gets the plain label and are never drawn. Pass every connected machine, not just
// shown ones, so hiding one doesn't renumber the others.
export function machineLabels(names, hidden) {
  const labels = new Map();
  if (!hidden) {
    for (const name of names) labels.set(name, name);
    return labels;
  }
  const taken = new Set(["this computer", "this mac", ...names.filter(Boolean).map((n) => n.toLowerCase())]);
  for (const name of [...new Set(names.filter(Boolean))].sort()) {
    const base = alias.machine(name);
    let label = base;
    for (let n = 2; taken.has(label.toLowerCase()); n += 1) label = `${base} ${n}`;
    taken.add(label.toLowerCase());
    labels.set(name, label);
  }
  return labels;
}

function esc(t, close) {
  return Button.new("stats-choose-esc").accessibility_label("Close").tab_index(0).tab_stop(true)
    .on_click(close)
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space") cx.stop_propagation();
    })
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .flex_none().px(6).py(2).rounded(5).line_height(1.618)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .border_1().border_color(NONE).focus((s) => s.border_color(t.accent))
    .cursor_pointer().text_size(11).text_color(t.dim).child("Esc");
}

function row(t, { key, label, on, toggle, index, active, handle }) {
  return Checkbox.new(key ? "stats-machine-m:" + key : "stats-machine-this-computer").accessibility_label(label)
    .tab_index(0).tab_stop(active).checked(on)
    .when(active && Boolean(handle), (el) => el.track_focus(handle))
    .on_change((checked, cx) => toggle(key, checked, cx, index))
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space") cx.stop_propagation();
    })
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .flex().flex_none().items_center().justify_start().h(ROW_HEIGHT).rounded(5)
    .hover((s) => s.bg(t.hover))
    .border_1().border_color(NONE).focus((s) => s.border_color(t.foreground))
    .cursor_pointer()
    .child(h_flex().h_full().min_w(0).px(4).gap(8).items_center()
      .child(h_flex().size(16).flex_none().items_center().justify_center().rounded(4)
        .border_1().border_color(on ? NONE : t.input)
        .when(on, (el) => el.bg(t.accent).text_color(t.accent_foreground).child(svg(CHECK).size(12))))
      .child(div().min_w(0).truncate().text_size(13).child(label)));
}

export function chooseMachines(overlay, state = {}) {
  const t = theme();
  const pref = shared(SHOWN_KEY) ?? {};
  const hidden = shared("names.hidden") === true;
  const close = () => closeOverlay(overlay);
  const list = ["", ...machines().map((m) => m.name).filter(Boolean).sort()];
  const labels = machineLabels(list, hidden);
  const clamp = (i) => Math.max(0, Math.min(Number(i) || 0, list.length - 1));
  const activate = (i) => {
    state.at = i;
    state.handle?.focus();
    state.scroll?.scroll_to_item(i);
  };
  const at = clamp(state.at);
  state.at = at;
  const toggle = (key, on, cx, index) => {
    const prev = shared(SHOWN_KEY) ?? {};
    if ((prev[key] !== false) === on) return;
    const hasCollector = listeners.size > 0;
    const next = { ...prev };
    if (on) delete next[key]; else next[key] = false;
    setShared(SHOWN_KEY, next);
    // With a collector, its onShownChange listener clears the published figures and republishes.
    // Without one (e.g. only Spaces Sidebar and this chooser in the layout), no listener would
    // clear the saved sample, and the sidebar would keep showing it until the three-minute
    // freshness limit; remove this machine's figures here too.
    if (!on && !hasCollector) {
      const value = shared(STATS_KEY);
      if (Object.hasOwn(value?.machines ?? {}, key)) {
        const published = { ...value.machines };
        delete published[key];
        setShared(STATS_KEY, { machines: published });
      }
    }
    activate(index);
    for (const fn of listeners) fn(key, on);
    cx.notify();
  };
  // The list scrolls once it is longer than five rows, so a dialog with many machines still fits
  // a small window at 200% zoom. The scrollbar stays visible while there is more to scroll.
  const content = list.length * ROW_HEIGHT + Math.max(0, list.length - 1) * ROW_GAP;
  const height = Math.min(content, MAX_ROWS * ROW_HEIGHT + (MAX_ROWS - 1) * ROW_GAP);
  return v_flex().id("stats-choose-machines").w(340).p(18).gap(12)
    .bg(t.popover).text_size(13).text_color(t.foreground)
    // Up/Down and Home/End walk or jump the rows from wherever the keyboard is in the dialog,
    // and keep the active row in sight. On macOS Fn+Left/Right arrive as Home/End.
    .on_key_down((e, cx) => {
      const m = e.modifiers ?? {};
      if (m.shift || m.control || m.alt || m.platform) return;
      const key = m.function && e.key === "left" ? "home"
        : m.function && e.key === "right" ? "end" : e.key;
      const step = key === "up" ? -1 : key === "down" ? 1 : 0;
      const jump = key === "home" ? 0 : key === "end" ? list.length - 1 : null;
      if (!step && jump === null) return;
      cx.stop_propagation();
      activate(clamp(jump ?? clamp(state.at) + step));
      cx.notify();
    })
    .child(h_flex().justify_between().items_center()
      .child(div().text_size(15).font_semibold().child("Choose machines"))
      .child(esc(t, close)))
    // While names are hidden, draw made-up machine labels (also in accessibility labels);
    // the real key stays for the preference and the row's id.
    .child(div().text_size(11.5).text_color(t.dim).child("Hide a machine to stop its stats row and polling."))
    .child(v_flex().id("stats-choose-list").flex_none().h(height).gap(ROW_GAP)
      .overflow_y_scrollbar()
      .when(list.length > MAX_ROWS, (el) => el.mode("always").pr(SCROLL_LANE))
      .when(Boolean(state.scroll), (el) => el.track_scroll(state.scroll))
      .children(list.map((k, i) =>
        row(t, {
          key: k, label: k ? labels.get(k) : "This computer",
          on: pref[k] !== false, toggle, index: i, active: i === at, handle: state.handle,
        }))));
}
