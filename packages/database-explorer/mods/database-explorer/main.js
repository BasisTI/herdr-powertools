import { rootPage, fill, listItems } from "./tree.js";
import { randomUUID } from "crypto";
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState } from "gpui-base";
import {
  checking,
  props,
  focused,
  home,
  layout,
  nextCommand,
  openOverlay,
  panes,
  pickFiles,
  run,
  shared,
  setShared,
  settings,
  spaces,
  theme,
} from "herdr";
import { cancel, discover, request } from "./client.js";
import * as fieldKeys from "./fieldkeys.js";
import { ENGINE, ENVIRONMENTS, LOCAL, connection, describe, environment, localHost, panelPath,
  publishedHere, readOnly, secretOf, shownTable, spaceFolders, unclaimed } from "./model.js";
import { Confirm, Launch, Menu, menuHeight } from "./overlays.js";
import { CHROME, ICON, button, empty, field, finder, heading, icon, segmented, working } from "./ui.js";
import { alias, privateConnection } from "./privacy.js";
import { Viewer } from "./viewer.js";

const MOD = "database-explorer";
// A row of the list, as the Git panel's.
const ROW = 26;
// The server form: its fields, each under its name, and the engines as they are called.
const FIELDS = ["Database", "User", "Port", "Password", "Host", "Connection name (optional)"];
// These are keyring entry IDs only. Older versions used "Secret" for the ID
// and timestamped new saves. Their age cannot establish completion.
const NOTES = "keyring:new";
function cleanupNotes() {
  return JSON.parse(localStorage.getItem(NOTES) || "[]").map((n) => ({
    space: n.space,
    entry: n.entry ?? n.Secret,
    pending: n.pending === true || n.at != null,
  }));
}
const ENGINES = ["mysql", "mariadb", "postgres"].map((e) => [e, ENGINE[e]]);

// A connection in a few words, for its menu and the question before forgetting it.
function label(c) {
  const d = describe(c);
  return [d.name, d.engine, d.where].filter(Boolean).join(" · ");
}

export default class Explorer extends View {
  init(_props, cx) {
    // Opened by itself: a connection's menu (a popup), the question before forgetting (a
    // dialog), or by the command palette's Databases entry, to show the panel and go.
    const p = props();
    const Other = p?.menu ? Menu : p?.confirm ? Confirm : p?.overlay && !p.tab ? Launch : null;
    if (Other) return void (this.other = new Other(p, cx));
    if (p?.tab) this.viewer = new Viewer(p, cx);
    // A layout may say outright that the panel has no frame of its own (render()).
    this.bare = p?.bare === true;
    // Keyring entries of `keyring:new` being deleted (sweep()), and those deleted, whose
    // notes the next render drops: after an await, localStorage may answer for another copy.
    this.deleting = new Set();
    this.cleared = new Set();
    this.settled = new Set();
    this.search = InputState.new({ placeholder: "Filter tables and views" });
    this.search.on("change", (_, cx) => this.refilter(cx));
    this.fields = FIELDS.map((name) => InputState.new({ placeholder: name === "Password" ? "Optional" : "" }));
    this.fields[3].set_masked(true);
    this.fields[4].on("change", (_, cx) => {
      if (!this.form) return;
      const host = this.fields[4].value().trim().toLowerCase();
      // A new target needs its own environment choice and write opt-in.
      this.form.Host = host;
      this.form.Environment = localHost(host) ? "local" : undefined;
      this.form.ReadOnly = !localHost(host);
      this.form.TLS = !localHost(host);
      cx.notify();
    });
    // Enter in a field of the server form is its Connect or Save button.
    for (const f of this.fields)
      f.on("submit", (_, cx) => {
        if (this.form) this.submit(this.form, this.editing, cx);
        cx.notify();
      });
    if (!this.viewer || checking()) return;
    // The Run key in the SQL's own text (keys.json, `mod:database-explorer > Input`): the
    // text takes Cmd+Enter for a new line and passes nothing on, so the key is bound as deep
    // as the text (fieldkeys.js) and comes back as a command.
    fieldKeys.bind(MOD, cx);
    cx.spawn(async (cx) => {
      for (;;) if ((await nextCommand()) === "run") this.viewer.run(cx);
    });
  }

  // The pane is going, or the app: what is open is written for the next time. A write goes
  // to the disk in the background. A closed pane's lands. A quitting app's does not, flush()
  // or not (0.1.21, seen in a sandbox): that is why the tabs are written as they change.
  close() {
    this.stop();
    if (!this.viewer) return;
    this.viewer.save();
    this.viewer.unshow();
    return localStorage.flush();
  }

  // The helper filters, over every table: ask for the first page again once typing pauses.
  refilter(cx) {
    const typing = (this.typing = {});
    cx.notify();
    cx.spawn(async (cx) => {
      await cx.sleep(250);
      const live = this.typing === typing && this.active && focused()?.space === this.space;
      if (live && this.search.value().trim() !== this.wanted) this.connect(this.active, cx);
      cx.notify();
    });
  }

  load(space, cx) {
    this.space = space.id;
    this.key = "connections:" + space.id;
    this.saved = JSON.parse(localStorage.getItem(this.key) || "[]");
    this.found = [];
    this.fields[3].set_value("");
    this.shut();
    this.error = this.form = this.editing = null;
    this.search.set_value("");
    this.discovery = {};
    this.sweep(cx);
    this.find(space, cx);
  }

  // Looks for the databases of the project the space is in now: where its terminals are,
  // not the folder it was made in. Asked again when a terminal moves (render()).
  find(space, cx) {
    const folders = spaceFolders(space, panes());
    this.at = folders.join("\n");
    const current = this.discovery;
    const looking = (this.looking = {});
    cx.spawn(async (cx) => {
      const found = await discover(folders, home()).catch(() => []);
      if (current !== this.discovery || looking !== this.looking) return;
      // The open connection stays the same object, so it stays open.
      const kept = (c) => this.found.find((x) => JSON.stringify(x) === JSON.stringify(c)) ?? c;
      this.found = found.filter((c) => !this.saved.some((s) => publishedHere(s, c))).map(kept);
      // A found connection that is gone with its project is no longer open.
      if (this.active && !this.saved.includes(this.active) && !this.found.includes(this.active)) this.shut();
      cx.notify();
    });
  }

  // `conn`: the connection an error belongs to, drawn under its row. None: at the top.
  work(cx, fn, conn = null) {
    const ticket = this.discovery;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await fn(() => ticket === this.discovery && focused()?.space === this.space, cx);
      } catch (e) {
        if (ticket === this.discovery) this.error = { text: e.message, conn };
      }
      cx.notify();
    });
  }

  // `old`: the saved connection the form edited, replaced in place. The list is written by
  // the next render: after an await, localStorage may answer for another copy.
  save(c, old) {
    const i = this.saved.indexOf(old);
    if (i < 0) this.saved.push(c);
    else this.saved[i] = c;
    this.queueSave(old);
    this.found = this.found.filter((x) => !publishedHere(c, x));
    if (old && this.active === old) this.shut();
    this.form = this.editing = null;
  }

  edit(c = { Engine: "mysql", Source: "Host", Port: 3306 }, saved = null) {
    if (shared("names.hidden")) return;
    this.form = { Host: LOCAL, Environment: "local", ...c };
    this.editing = saved;
    this.error = null;
    this.fields.forEach((f, i) => f.set_value(String([c.Database, c.User, c.Port, "", c.Host ?? LOCAL, c.Name][i] ?? "")));
  }

  // Record retired entries before replacing the stored list, in render's own scope.
  // A shared entry is kept as long as another saved connection owns it.
  queueSave(old) {
    const retired = this.store?.retired ?? [];
    const entry = secretOf(old);
    if (entry && !this.saved.some((c) => c.Secret === entry)) retired.push({ space: this.space, entry });
    this.store = { key: this.key, text: JSON.stringify(this.saved), retired };
  }

  persist(cx) {
    const { key, text, retired } = this.store;
    if (retired.length) {
      const notes = cleanupNotes();
      localStorage.setItem(NOTES, JSON.stringify([...notes, ...retired]));
    }
    localStorage.setItem(key, text);
    this.store = null;
    if (retired.length) this.sweep(cx);
  }

  // Retry unclaimed entries on load and after removing or replacing a password.
  sweep(cx) {
    const notes = cleanupNotes();
    if (!notes.length) return;
    const savedOf = (space) =>
      space === this.space ? this.saved : JSON.parse(localStorage.getItem("connections:" + space) || "[]");
    // A note a saved connection owns goes now. The others stay until their delete succeeds
    // (render() drops them then), so a failed or cut-off delete is tried again next time.
    const left = unclaimed(notes, savedOf);
    localStorage.setItem(NOTES, JSON.stringify(left));
    const todo = left.filter((n) => n.entry !== this.saving && !this.deleting.has(n.entry));
    if (!todo.length) return;
    for (const n of todo) this.deleting.add(n.entry);
    this.work(cx, async (_, cx) => {
      // persist() runs during render. Wait for the updated list and cleanup notes
      // to reach disk before deleting any password the old list referenced.
      await cx.sleep(0);
      try {
        await localStorage.flush();
      } catch (error) {
        for (const n of todo) this.deleting.delete(n.entry);
        throw error;
      }
      let failed = null;
      for (const { entry, pending } of todo) {
        try {
          const result = await request({ Action: "forget", Conn: { Secret: entry } });
          // A Keychain prompt can outlive the helper. Missing is inconclusive
          // until a save has returned or we have actually deleted its entry.
          if (!pending || result.Deleted === true) this.cleared.add(entry);
        } catch (e) {
          failed = e;
        } finally {
          this.deleting.delete(entry);
        }
      }
      if (failed)
        throw Error("An unused password is still in the system keyring. Cleanup will retry on reload. " + failed.message);
    });
  }

  // The form's connection, saved and opened. A typed password goes to the keyring first.
  // One at a time: until it settles the form's buttons and Enter do nothing, since the
  // keyring's answer cannot be called back.
  submit(c, old, cx) {
    if (this.submitting || shared("names.hidden")) return;
    this.submitting = true;
    this.work(cx, async (live, cx) => {
      try {
        const values = this.fields.map((f) => f.value());
        const conn = connection(c, values, randomUUID, old ?? c);
        const current = () => live() && this.form === c && (!old || this.saved.includes(old)) && !shared("names.hidden");
        // A new entry is noted before it is written, here before the first await, in this
        // copy's store. One the panel does not save is deleted below or by the next sweep().
        const fresh = values[3] ? conn.Secret : "";
        if (fresh) {
          this.saving = fresh;
          const notes = cleanupNotes();
          localStorage.setItem(NOTES, JSON.stringify([...notes, { space: this.space, entry: fresh, pending: true }]));
          await localStorage.flush();
          if (!current()) return void this.cleared.add(fresh);
          const task = {};
          try {
            await request({ Action: "save", Conn: conn, SQL: values[3] }, task);
          } finally {
            // A normal reply or a failure before dispatch rules out a late write.
            if (!task.inFlight) this.settled.add(fresh);
          }
        }
        // The save has settled, so a delete now finds what it wrote. One that fails is not
        // reported, since the panel shows something else now: its note stays for sweep().
        if (!current()) {
          if (fresh) await request({ Action: "forget", Conn: conn }).then(() => this.cleared.add(fresh), () => {});
          return;
        }
        this.fields[3].set_value("");
        this.save(conn, old);
        if (fresh) this.cleared.add(fresh);
        this.connect(conn, cx);
      } finally {
        this.saving = null;
        this.submitting = false;
      }
    });
  }

  // Stops waiting for tables. What is listed stays.
  stop() {
    cancel(this.task);
    this.task = null;
    this.wanted = this.listing?.filter ?? null;
  }

  // Folds the open connection. Not called close(): that name is Herdr's, for a copy that goes.
  shut() {
    this.stop();
    this.active = this.tree = this.listing = null;
    this.wanted = null;
  }

  connect(c, cx) {
    if (!c.Database) return this.edit(c);
    if (this.active !== c) this.shut();
    this.active = c;
    this.stop();
    const filter = this.search.value().trim();
    if (!filter && this.tree) {
      this.error = null;
      this.wanted = "";
      this.listing = this.tree;
      return;
    }
    this.fetchPage(rootPage(filter), 0, cx);
  }

  // Keep the last good page on screen until the selected branch or search is ready.
  fetchPage(node, page, cx) {
    const c = this.active;
    if (this.search.value().trim() !== (node.filter ?? "")) return this.connect(c, cx);
    this.stop();
    this.wanted = node.filter ?? "";
    const task = this.task = {};
    const payload = { Action: node.action, Conn: c, Page: page, Schema: node.schema, Filter: node.filter };
    this.work(cx, async (live) => {
      try {
        const r = await request(payload, task);
        if (!live() || this.task !== task) return;
        fill(node, page, r);
        if (node.action === "schemas") this.tree = node;
        if (node.label) node.open = true;
        else this.listing = node;
      } catch (e) {
        if (this.task === task && !task.cancelled) throw e;
      } finally {
        if (this.task === task) this.task = null;
      }
    }, c);
  }

  toggleBranch(node, cx) {
    if (this.task || !node.count) return;
    if (node.action && !node.rows) this.fetchPage(node, 0, cx);
    else node.open = !node.open;
  }

  open(table) {
    const { tab, space } = focused();
    if (space !== this.space) return;
    const existing = panes().find((p) => p.tab === tab && p.mod === "database-explorer");
    // In this order: a pane's localStorage is found by its props as text. Herdr gives a new
    // pane the props as written here, and after a restart with their names in alphabetical
    // order. Written any other way, a restart would leave the pane's kept tabs behind.
    const props = { space, tab };
    setShared("database.open", {
      ...props,
      Conn: this.active,
      Schema: table?.[0],
      Table: table?.[1],
      time: Date.now(),
    });
    if (existing) run("pane.focus", { pane: existing.pane });
    else run("pane.split", { direction: "right", mod: "database-explorer", props });
  }

  menu(c) {
    if (shared("names.hidden")) return;
    const menu = { space: this.space, conn: c, label: label(c) };
    openOverlay({ mod: "database-explorer", kind: "popup", width: 220, height: menuHeight(menu), props: { menu } });
  }

  // What the menu or its dialog asked for, on the saved connection it was opened on.
  act({ op, conn }) {
    if (shared("names.hidden")) return;
    const c = this.saved.find((s) => JSON.stringify(s) === JSON.stringify(conn));
    if (!c) return;
    if (op === "edit") return this.edit(c, c);
    if (op !== "forget") return;
    this.saved = this.saved.filter((x) => x !== c);
    this.queueSave(c);
    if (this.active === c) this.shut();
    if (this.editing === c) this.form = this.editing = null;
    if (this.error?.conn === c) this.error = null;
  }

  // Opens a SQLite file the person picks, saved and connected.
  pick(cx) {
    if (shared("names.hidden")) return;
    this.work(cx, async (live, cx) => {
      const paths = await pickFiles({ prompt: "Open database", multiple: false });
      if (paths?.length && live() && !shared("names.hidden")) {
        const c = { Engine: "sqlite", Database: paths[0], Source: "File" };
        this.save(c);
        this.connect(c, cx);
      }
    });
  }

  // The panel's top row, as the Files, Search and Git panels': 32 px in the sheet, 42 px
  // with a line under it in a frame of its own. `tools`: its buttons, when there is a space.
  head(t, bare, tools = []) {
    return h_flex()
      .id("db-head")
      .h(bare ? 32 : 42)
      .flex_none()
      .pl(14)
      .pr(8)
      .gap(2)
      .items_center()
      .when(!bare, (el) => el.border_b(1).border_color(t.border))
      .child((bare ? div().font_medium() : div().font_semibold()).child("Databases"))
      .child(div().flex_1())
      .children(tools);
  }

  // The server form: the engine, each field under its name, and Connect or Save at the end.
  server(t, c, old) {
    // Each field under its name: a placeholder is gone once something is typed.
    const named = (i) =>
      v_flex()
        .min_w(0)
        .gap(3)
        .child(div().text_size(11).text_color(t.muted).child(FIELDS[i]))
        .child(field(this.fields[i]));
    const remote = !localHost(c.Host);
    const environments = remote ? ENVIRONMENTS.slice(1) : ENVIRONMENTS;
    return v_flex()
      .id("server")
      .flex_1()
      .min_h(0)
      .overflow_y_scrollbar()
      .px(12)
      .pb(10)
      .gap(8)
      .child(heading(old ? "Edit server" : "New server").px(0))
      .child(
        h_flex().child(
          segmented("engine", ENGINES, c.Engine, (e) => {
            c.Engine = e;
            this.fields[2].set_value(e === "postgres" ? "5432" : "3306");
          }),
        ),
      )
      .child(named(5))
      .child(h_flex().gap(6).child(named(4).flex_1()).child(named(2).flex_none().w(84)))
      .child(div().text_size(11).text_color(t.muted).child("Environment"))
      .child(h_flex().child(segmented("environment", environments, c.Environment, (env) => {
        c.Environment = env;
        c.ReadOnly = env !== "local";
      })))
      .child(h_flex().child(segmented("access", [[true, "Read only"], [false, "Allow writes"]],
        readOnly(c), (value) => { c.ReadOnly = value; })))
      .child(h_flex().child(segmented("tls", [[false, "TLS off"], [true, "Verify TLS"]],
        c.TLS ?? remote, (value) => { c.TLS = value; })))
      .when(remote && c.TLS === false, (el) => el.child(
        div().text_size(11.5).text_color(t.blocked).child("TLS off. Queries and results are not encrypted."),
      ))
      .child(named(0))
      .child(named(1))
      .child(named(3))
      .child(
        div()
          .text_size(11.5)
          .text_color(t.dim)
          .child(
            old && secretOf(old)
              ? "Leave blank to keep it at the same address. Reopen tabs after edits."
              : "Passwords are saved in the system keyring.",
          ),
      )
      .child(
        h_flex()
          .pt(2)
          .gap(6)
          .justify_end()
          .child(
            button(
              "cancel",
              "Cancel",
              () => {
                this.form = this.editing = null;
                this.fields[3].set_value("");
              },
              { off: this.submitting },
            ),
          )
          .child(
            button("save-server", old ? "Save" : "Connect", (cx) => this.submit(c, old, cx), {
              kind: "primary",
              off: this.submitting,
            }),
          ),
      );
  }

  // One connection: whether it is open, the database glyph, its name, then its engine and
  // port in a dimmer hand, all of it in the tooltip. A saved one has its menu on a button
  // too, for who never right-clicks.
  row(t, c, i) {
    const d = this.hidden ? privateConnection(c) : describe(c);
    const active = this.active === c;
    const env = this.hidden ? null : environment(c, settings().dark);
    const el = h_flex()
      .id("conn" + i)
      .h(ROW)
      .flex_none()
      .w_full()
      .min_w(0)
      .pl(8)
      .pr(8)
      .gap(6)
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .active((s) => s.bg(t.selected))
      .tooltip(d.full)
      .on_click((_, cx) => {
        if (active) this.shut();
        else this.connect(c, cx);
        cx.notify();
      })
      .child(svg(CHROME(active ? "chevron-down" : "chevron-right")).size(11).flex_none().text_color(t.dim))
      .child(svg(ICON("database")).size(12).flex_none().text_color(env?.color ?? t.dim))
      .when(Boolean(env), (el) => el.child(div().flex_none().text_size(11).text_color(env.color).child(env.label)))
      .child(div().flex_shrink(1).min_w(0).truncate().when(active, (e) => e.font_medium()).child(d.name))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(11)
          .text_color(t.dim)
          .child([d.engine, d.where, d.from].filter(Boolean).join(" · ")),
      );
    if (this.hidden || !this.saved.includes(c)) return el;
    const tip = c.Engine === "sqlite" ? "Forget this connection…" : "Edit or forget this connection…";
    return el
      .pr(2)
      .on_mouse_down("right", () => this.menu(c))
      .child(icon("more" + i, ICON("more"), tip, () => this.menu(c), { size: 22, color: t.dim }));
  }

  // What an open connection holds: a new query, then its tables, the one the pane shows
  // marked. While tables are asked for, what is listed stays, dimmed, and the spinner turns
  // beside New SQL query.
  inside(t, c) {
    const out = [];
    const tools = h_flex()
      .id("query")
      .h(ROW)
      .flex_none()
      .pl(19)
      .pr(2)
      .gap(4)
      .items_center()
      .child(
        button("new-query", "New SQL query", () => this.open(), {
          off: this.hidden,
          icon: CHROME("terminal"),
          tip: "Write SQL on this connection, beside the terminals",
        }),
      )
      .child(div().flex_1());
    if (this.task) tools.child(working("", () => this.stop()).id("loading").tooltip("Loading tables…"));
    out.push(tools);
    // The table that is the shown tab of the Database pane in this Herdr tab.
    const at = focused();
    const pane = panes().some((p) => p.tab === at?.tab && p.mod === MOD);
    const shown = shownTable(shared("database.shown"), { space: this.space, tab: at?.tab, conn: c, pane });
    const tables = v_flex().opacity(this.task ? 0.5 : 1);
    if (!this.listing) {
      if (!this.task) out.push(button("retry", "Retry", (cx) => this.connect(c, cx)));
      return out;
    }
    const pg = c.Engine === "postgres";
    for (const item of listItems(this.listing, pg)) {
      const { table, branch, indent } = item;
      if (branch) {
        const label = branch.label ?? (this.hidden ? alias("schema", branch.schema) : branch.schema);
        const symbol = branch.label ? ICON(branch.action === "only-views" ? "view" : "table") : CHROME("folder");
        const enabled = branch.count && !this.task;
        tables.child(h_flex().id(branch.id).h(25).flex_none().pl(indent).pr(9).gap(6).items_center().rounded(6)
          .tooltip(label)
          .when(Boolean(enabled), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover))
            .on_click((_, cx) => { this.toggleBranch(branch, cx); cx.notify(); }))
          .child(svg(CHROME(branch.open ? "chevron-down" : "chevron-right")).size(11).flex_none()
            .text_color(t.dim).opacity(branch.count ? 1 : 0))
          .child(svg(symbol).size(13).flex_none().text_color(branch.open ? t.accent : t.muted))
          .child(div().flex_1().min_w(0).truncate().text_color(branch.count ? t.foreground : t.dim).child(label))
          .child(div().text_size(11).text_color(t.dim).child(String(branch.count))));
        continue;
      }
      if (item.note) {
        tables.child(div().pl(indent).py(5).text_color(t.dim).child(item.note));
        continue;
      }
      if (item.node) {
        const id = (item.node.id ?? "root") + "-page-" + item.page;
        tables.child(h_flex().pl(indent).flex_none().child(button(id, item.label,
          (cx) => this.fetchPage(item.node, item.page, cx), { still: Boolean(this.task) })));
        continue;
      }
      const view = table[2].toLowerCase() === "view";
      const schema = this.hidden ? alias("schema", table[0] ?? "") : table[0];
      const name = this.hidden ? alias("table", table[1]) : table[1];
      const title = (pg ? schema + "." : "") + name;
      const on = Boolean(shown) && shown[0] === (table[0] ?? "") && shown[1] === table[1];
      tables.child(
        h_flex()
          .id(item.id)
          .h(24)
          .flex_none()
          .w_full()
          .min_w(0)
          .pl(indent)
          .pr(8)
          .gap(7)
          .items_center()
          .rounded(6)
          .cursor_pointer()
          .when(on, (e) => e.bg(t.selected))
          .hover((s) => s.bg(t.hover))
          .active((s) => s.bg(t.selected))
          .tooltip(title + (view ? " · view" : "") + (on ? " · shown in the pane" : ""))
          .on_click((_, cx) => {
            this.open(table);
            cx.notify();
          })
          .child(svg(ICON(view ? "view" : "table")).size(12).flex_none().text_color(on ? t.accent : t.dim))
          .child(div().flex_1().min_w(0).truncate().when(on, (e) => e.font_medium()).child(this.listing.filter ? title : name)),
      );
    }
    out.push(tables);
    return out;
  }

  render(cx) {
    if (this.other) return this.other.render();
    if (this.store) this.persist(cx);
    if (this.cleared.size || this.settled.size) {
      const notes = cleanupNotes().filter((n) => !this.cleared.has(n.entry));
      for (const n of notes) if (this.settled.has(n.entry)) n.pending = false;
      localStorage.setItem(NOTES, JSON.stringify(notes));
      this.cleared.clear();
      this.settled.clear();
    }
    const t = theme();
    const off = shared("powertools.features")?.database_explorer === false;
    const space = spaces().find((s) => s.id === focused()?.space);
    // Nothing to browse here: said the same way in the panel (at the start) and in the pane.
    const start = !this.viewer;
    const none = off
      ? empty("Database Explorer is off", "Turn it on in Power Tools Settings → Features.", { start })
      : !space || space.machine
        ? empty("Local spaces only", "Databases are browsed on this computer. Select a space that lives here.", {
            start,
          })
        : null;
    if (this.viewer) {
      // The pane's open tabs, written here and not where they change (viewer.js, save()).
      if (this.viewer.dirty) this.viewer.save();
      // The Run key again, when keys.json changed: Herdr then dropped it with every binding.
      if (!checking()) fieldKeys.watch(MOD, cx);
      const pane = v_flex().size_full().min_h(0).overflow_hidden().bg(t.background);
      pane.text_size(12.5).text_color(t.foreground);
      return none ? pane.child(none) : this.viewer.draw(pane, cx);
    }
    // Bare in the sheet, as the panels beside: no frame of its own, a 32 px header with no
    // line. Found in the layout, not by a prop: a mod's localStorage is keyed by its props.
    const bare = this.bare || Boolean(panelPath(layout())?.some((node) => node.id === "sheet"));
    const root = v_flex().id("databases").size_full().min_h(0).overflow_hidden();
    root.text_size(12.5).text_color(t.foreground);
    if (!bare) root.rounded(10).bg(t.background).border_1().border_color(t.border);
    if (none) return root.child(this.head(t, bare)).child(none);
    const say = (text) => div().px(14).py(8).text_size(12).text_color(t.dim).child(text);
    if (space.id !== this.space && !checking()) {
      if (this.loading !== space.id) {
        this.loading = space.id;
        cx.spawn(async (cx) => {
          await cx.sleep(0);
          if (focused()?.space === space.id) this.load(space, cx);
          this.loading = null;
          cx.notify();
        });
      }
      return root.child(this.head(t, bare)).child(say("Looking for databases…"));
    }
    // A terminal of the space moved to another folder: the project may be another one.
    if (!checking() && spaceFolders(space, panes()).join("\n") !== this.at && !this.moving) {
      this.moving = true;
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        this.moving = false;
        if (focused()?.space === this.space) this.find(space, cx);
      });
    }
    const ask = shared("database.connection");
    if (ask && ask.time !== this.asked) {
      this.asked = ask.time;
      cx.spawn(async (cx) => {
        await cx.sleep(0);
        if (shared("database.connection")?.time !== ask.time) return;
        setShared("database.connection", null);
        if (Date.now() - ask.time < 10000 && ask.space === this.space) this.act(ask);
        cx.notify();
      });
    }
    this.hidden = Boolean(shared("names.hidden"));
    root.child(
      this.head(
        t,
        bare,
        this.hidden
          ? []
          : [
              icon("reload", ICON("refresh"), "Look for this space's databases again", (cx) => this.load(space, cx)),
              icon("host", ICON("add-server"), "Add a server…", () => this.edit()),
              icon("file", ICON("add-file"), "Open a SQLite file…", (cx) => this.pick(cx)),
            ],
      ),
    );
    const saved = this.saved || [];
    const found = this.found || [];
    const all = [...saved, ...found];
    if (this.error && (this.form || !all.includes(this.error.conn)))
      root.child(
        div()
          .px(14)
          .py(5)
          .text_size(11.5)
          .text_color(t.blocked)
          .child(this.hidden ? "Database request failed" : this.error.text),
      );
    if (this.hidden) root.child(say("Names hidden · Browse only"));
    if (this.form && !this.hidden) return root.child(this.server(t, this.form, this.editing));
    if (!all.length && this.hidden) return root.child(say("No databases yet"));
    if (!all.length)
      return root.child(
        empty(
          "No databases yet",
          [
            "Browse local or remote databases and run SQL in a pane beside the terminals.",
            "A running DDEV or Docker Compose database of this folder shows up here by itself.",
          ],
          {
            start: true,
            actions: [
              button("add-host", "Add a server…", () => this.edit(), { icon: ICON("add-server") }),
              button("add-file", "Open a SQLite file…", (cx) => this.pick(cx), { icon: ICON("add-file") }),
            ],
          },
        ),
      );
    const list = v_flex().id(this.listing?.filter ? "matches" : "connections").flex_1().min_h(0).px(5).pb(5).overflow_y_scrollbar();
    // Saved by the person, then found running: each part under its own small heading.
    const part = (name, tip, items, from) => {
      if (!items.length) return;
      list.child(heading(name, tip));
      items.forEach((c, n) => {
        list.child(this.row(t, c, from + n));
        if (this.error?.conn === c)
          list.child(
            div()
              .pl(27)
              .pr(8)
              .pb(4)
              .text_size(11.5)
              .text_color(t.blocked)
              .child(this.hidden ? "Database request failed" : this.error.text),
          );
        if (this.active === c) list.children(this.inside(t, c));
      });
    };
    part("Saved", "Connections you added in this space", saved, 0);
    part("Found", "Running DDEV and Docker Compose databases of this space's folder", found, saved.length);
    if (!this.hidden) root.child(h_flex().flex_none().px(12).pb(6).child(finder("find", this.search)));
    return root.child(list);
  }
}
