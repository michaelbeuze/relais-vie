/* Relais pour la Vie : application (JavaScript sans framework) */
"use strict";

// ------------------------------------------------------------------ outils
const MOIS = ["janvier","février","mars","avril","mai","juin","juillet","août","septembre","octobre","novembre","décembre"];
const JOURS = ["L","M","M","J","V","S","D"];

/** Crée un élément DOM. Les textes sont toujours insérés comme du texte (jamais du HTML). */
function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "value") e.value = v;
    else if (k === "checked") e.checked = !!v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return e;
}
// replaceChildren : accepte les listes imbriquées et ignore les valeurs vides
// (sans cela, un tableau ou « null » s'afficherait comme du texte).
const _replaceChildren = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
  return _replaceChildren.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
};
const pad = (n) => String(n).padStart(2, "0");
const keyDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toLocalInput = (iso, dayOnly) => {
  if (!iso) return "";
  const d = new Date(iso);
  const day = keyDay(d);
  return dayOnly ? day : `${day}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fmtDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const fmtSize = (n) => !n ? "" : n < 1024 ? n + " o" : n < 1048576 ? Math.round(n / 1024) + " Ko" : (n / 1048576).toFixed(1) + " Mo";
const slug = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "fichier";

function toast(msg, err) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.className = "show" + (err ? " err" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.className = ""), err ? 4500 : 2200);
}

function modal(title, content) {
  const root = document.getElementById("modal-root");
  const close = () => { backdrop.remove(); };
  const backdrop = h("div", { class: "backdrop", onclick: (e) => { if (e.target === backdrop) close(); } },
    h("div", { class: "sheet", role: "dialog", "aria-label": title },
      h("div", { class: "head" }, h("h2", {}, title), h("button", { onclick: close, "aria-label": "Fermer" }, "×")),
      content));
  root.append(backdrop);
  return close;
}

/** Exécute une requête Supabase et affiche l'erreur éventuelle. */
async function run(promise, okMsg) {
  const { data, error } = await promise;
  if (error) {
    console.error(error);
    const denied = /row-level security|permission|policy/i.test(error.message);
    toast(denied ? "Action non autorisée." : "Erreur : " + error.message, true);
    return { error };
  }
  if (okMsg) toast(okMsg);
  return { data };
}

// ------------------------------------------------------------------ état
if (typeof supabase === "undefined") {
  document.getElementById("app").replaceChildren(
    h("p", { class: "center muted", style: "margin-top:3rem" }, "Impossible de charger l'application (pas de connexion ?). Réessaie une fois en ligne."));
  throw new Error("supabase-js indisponible");
}
const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY);
const S = {
  user: null, admin: false, cats: [], membres: new Map(),
  tuiles: {}, tab: "accueil", hubCat: "", hubTab: "evenements", year: new Date().getFullYear(), month: null,
  evFilter: "avenir", evCat: "", cFilter: "", cSearch: "", fCat: ""
};
const app = document.getElementById("app");
const me = () => (S.user && S.user.email ? S.user.email.toLowerCase() : "");
const nomDe = (email) => { const m = S.membres.get((email || "").toLowerCase()); return (m && m.nom) || email || "?"; };

// ------------------------------------------------------------------ connexion
let booting = false;
async function boot() {
  if (booting) return;
  booting = true;
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return renderLogin();
    S.user = session.user;
    const { data: ok } = await sb.rpc("est_membre");
    if (!ok) return renderRefuse();
    const { data: adm } = await sb.rpc("est_admin");
    S.admin = !!adm;
    await Promise.all([loadCats(), loadMembres()]);
    renderShell();
    go(S.tab);
  } finally { booting = false; }
}
sb.auth.onAuthStateChange((evt) => { if (evt === "SIGNED_IN" || evt === "SIGNED_OUT") boot(); });

function renderLogin() {
  const email = h("input", { type: "email", placeholder: "ton.adresse@mail.com", autocomplete: "username", required: true });
  const pass = h("input", { type: "password", placeholder: "Mot de passe", autocomplete: "current-password" });
  const msg = h("p", { class: "muted small", role: "status" });
  const login = h("button", { class: "btn", style: "width:100%;margin-top:.8rem", onclick: async () => {
    if (!email.value.trim() || !pass.value) { msg.textContent = "Saisis ton e-mail et ton mot de passe."; return; }
    login.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
    login.disabled = false;
    if (error) msg.textContent = /invalid/i.test(error.message) ? "E-mail ou mot de passe incorrect." : "Erreur : " + error.message;
  } }, "Se connecter");
  pass.addEventListener("keydown", (e) => { if (e.key === "Enter") login.click(); });
  const magic = h("button", { class: "btn secondary", style: "width:100%;margin-top:.8rem", onclick: async () => {
    if (!email.value.trim()) { msg.textContent = "Saisis d'abord ton e-mail."; return; }
    magic.disabled = true;
    const { error } = await sb.auth.signInWithOtp({
      email: email.value.trim(),
      options: { emailRedirectTo: location.origin + location.pathname }
    });
    magic.disabled = false;
    msg.textContent = error ? "Erreur : " + error.message : "E-mail envoyé : clique sur le lien reçu.";
  } }, "Recevoir un lien par e-mail à la place");
  app.replaceChildren(h("div", { class: "login card" },
    h("img", { class: "logo", src: "icons/icon-192.png", alt: "" }),
    h("h2", { class: "center" }, "Relais pour la Vie"),
    h("p", { class: "center muted" }, "Connexion réservée aux membres de l'équipe."),
    h("label", {}, "Adresse e-mail"), email,
    h("label", {}, "Mot de passe"), pass, login, magic, msg));
}

function renderRefuse() {
  app.replaceChildren(h("div", { class: "login card center" },
    h("h2", {}, "Accès non autorisé"),
    h("p", { class: "muted" }, `${me()} ne figure pas dans la liste des membres. Demande à l'administrateur de l'ajouter.`),
    h("button", { class: "btn", onclick: () => sb.auth.signOut() }, "Changer de compte")));
}

async function loadCats() {
  const { data } = await sb.from("categories").select("nom,ordre").order("ordre").order("nom");
  S.cats = (data || []).map((c) => c.nom);
  // noms et couleurs personnalisés des tuiles (table "tuiles" : voir la mise à jour SQL)
  const { data: tu, error } = await sb.from("tuiles").select("*");
  S.tuiles = error ? {} : Object.fromEntries((tu || []).map((r) => [r.cle, r]));
}
async function loadMembres() {
  let data = null;
  for (const cols of ["email,nom,is_admin,resp_sponsors,resp_evenements", "email,nom,is_admin,resp_sponsors", "email,nom,is_admin"]) {
    const r = await sb.from("membres").select(cols).order("nom");
    if (!r.error) { data = r.data; break; }
  }
  S.membres = new Map((data || []).map((m) => [m.email.toLowerCase(), m]));
}

// ------------------------------------------------------------------ structure
function renderShell() {
  app.replaceChildren(
    h("header", { class: "top" },
      h("div", { class: "row" },
        h("button", { id: "back", class: "hidden", "aria-label": "Retour", onclick: () => go(S.parent || "accueil") }, "‹ Retour"),
        h("h1", {}, "Relais pour la Vie")),
      h("div", { class: "row" },
        h("span", { class: "small" }, nomDe(me())),
        h("button", { onclick: () => sb.auth.signOut() }, "Quitter"))),
    h("main", { id: "view" }));
}
async function go(tab) {
  S.tab = tab;
  document.getElementById("back").classList.toggle("hidden", tab === "accueil");
  if (tab === "accueil" || tab === "agenda") S.parent = "accueil";
  document.body.classList.toggle("home-bg", tab === "accueil" || tab === "agenda");
  const view = document.getElementById("view");
  view.replaceChildren(h("p", { class: "muted center" }, "Chargement…"));
  window.scrollTo(0, 0);
  const fn = { accueil: viewAccueil, agenda: viewAgenda, categorie: viewCategorie, calendrier: viewCalendrier, evenements: viewEvenements,
               sondages: viewSondages, contacts: viewContacts, fichiers: viewFichiers, admin: viewAdmin }[tab];
  try { await fn(view); } catch (e) { console.error(e); view.replaceChildren(h("p", { class: "empty" }, "Erreur de chargement.")); }
}
const refresh = () => go(S.tab);

function catSelect(value, withAll, label) {
  const sel = h("select", {}, withAll ? h("option", { value: "" }, label || "Toutes les catégories") : h("option", { value: "" }, "— aucune —"),
    S.cats.map((c) => h("option", { value: c }, c)));
  sel.value = value || "";
  return sel;
}

function accountForm() {
  const p1 = h("input", { type: "password", autocomplete: "new-password", placeholder: "Nouveau mot de passe (8 caractères minimum)" });
  const p2 = h("input", { type: "password", autocomplete: "new-password", placeholder: "Répète le mot de passe" });
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    if (p1.value.length < 8) { toast("8 caractères minimum.", true); return; }
    if (p1.value !== p2.value) { toast("Les deux mots de passe sont différents.", true); return; }
    save.disabled = true;
    const { error } = await sb.auth.updateUser({ password: p1.value });
    save.disabled = false;
    if (error) { toast("Erreur : " + error.message, true); return; }
    toast("Mot de passe modifié");
    close();
  } }, "Changer le mot de passe");
  const close = modal("Mon compte", h("div", {},
    h("p", {}, "Connecté en tant que ", h("strong", {}, me())),
    h("label", {}, "Nouveau mot de passe"), p1, h("label", {}, "Confirmation"), p2, save));
}

// ------------------------------------------------------------------ accueil
const inHub = () => S.tab === "categorie";
const TILE_KEY = "relais_tuiles_v1";
const PALETTE = [["Bleu clair", "#00bfff"], ["Vert", "#6fcf2f"], ["Orange", "#ff8a1a"], ["Rose", "#ff4fa3"], ["Jaune", "#ffd60a"], ["Violet", "#a259ff"], ["Rouge", "#ff4d4d"], ["Blanc", "#ffffff"]];
const tileName = (key, def) => (S.tuiles[key] && S.tuiles[key].nom) || def;

function openGlobal(tab) { S.evCat = ""; S.cFilter = ""; S.fCat = ""; S.parent = "accueil"; go(tab); }
function openFromAgenda(tab) {
  S.evCat = ""; S.cFilter = ""; S.fCat = "";
  if (tab === "evenements") S.evFilter = "avenir";
  if (tab === "calendrier") S.month = null;
  S.parent = "agenda";
  go(tab);
}
const CATS_CONTACTS = ["Comité", "Battants", "Équipes", "Sponsors", "Bénévoles"];
function openCat(c) { S.parent = "accueil"; S.hubCat = c; S.equipe = null; S.groupe = null; S.hubTab = c === "Sponsors" ? "pistes" : CATS_CONTACTS.includes(c) ? "contacts" : "evenements"; S.evCat = c; S.cFilter = c; S.fCat = c; go("categorie"); }

function tileDefs() {
  const base = [
    { key: "calendrier", label: tileName("calendrier", "Calendrier"), go: () => openGlobal("agenda") }
  ];
  const cats = S.cats
    .map((c) => ({ key: "cat:" + c, label: c, go: () => openCat(c) }));
  return base.concat(cats).map((d, i) => ({ ...d, color: "c" + (i % 3) }));
}
function orderedTiles() {
  let saved = [];
  try { saved = JSON.parse(localStorage.getItem(TILE_KEY) || "[]"); } catch (e) { saved = []; }
  const defs = tileDefs();
  const rank = (d) => { const i = saved.indexOf(d.key); return i === -1 ? 1000 + defs.indexOf(d) : i; };
  return defs.slice().sort((a, b) => rank(a) - rank(b));
}

/** Appui long (0,45 s) sur une tuile, puis glisser pour la déplacer. */
/** Menu d'une tuile (administrateur) : renommer, choisir la couleur, supprimer. */
function tileMenu(key) {
  const d = tileDefs().find((x) => x.key === key);
  if (!d) return;
  const isCat = key.startsWith("cat:"), cur = isCat ? key.slice(4) : d.label;
  const nom = h("input", { type: "text", value: d.label });
  let col = (S.tuiles[key] && S.tuiles[key].couleur) || null;
  const swatches = PALETTE.map(([n, hex]) => {
    const b = h("button", { type: "button", class: "swatch", title: n, "aria-label": n, style: "background:" + hex });
    b.onclick = () => { col = hex; swatches.forEach((x) => x.classList.remove("sel")); b.classList.add("sel"); };
    if (col === hex) b.classList.add("sel");
    return b;
  });
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    const nouveau = nom.value.trim();
    if (!nouveau) { toast("Le nom est requis.", true); return; }
    save.disabled = true;
    let newKey = key;
    if (isCat && nouveau !== cur) {
      if (S.cats.includes(nouveau)) { toast("Ce nom existe déjà.", true); save.disabled = false; return; }
      const { error } = await run(sb.from("categories").update({ nom: nouveau }).eq("nom", cur));
      if (error) { save.disabled = false; return; }
      newKey = "cat:" + nouveau;
      try { // garde la place de la tuile
        localStorage.setItem(TILE_KEY, JSON.stringify(JSON.parse(localStorage.getItem(TILE_KEY) || "[]").map((k) => (k === key ? newKey : k))));
      } catch (e) { /* ignoré */ }
      if (S.tuiles[key]) await sb.from("tuiles").delete().eq("cle", key);
    }
    if (col || !isCat) {
      const row = { cle: newKey, couleur: col };
      if (!isCat) row.nom = nouveau;
      const { error } = await run(sb.from("tuiles").upsert(row));
      if (error) { save.disabled = false; return; }
    }
    toast("Tuile modifiée");
    close(); await loadCats(); refresh();
  } }, "Enregistrer");
  const del = isCat ? h("button", { class: "btn danger", style: "width:100%;margin-top:.6rem", onclick: async () => {
    if (!confirm(`Supprimer la tuile « ${cur} » ? Les éléments qui l'utilisent n'auront plus de catégorie.`)) return;
    const { error } = await run(sb.from("categories").delete().eq("nom", cur), "Tuile supprimée");
    if (error) return;
    await sb.from("tuiles").delete().eq("cle", key);
    close(); await loadCats(); refresh();
  } }, "Supprimer la tuile") : null;
  const close = modal("Modifier la tuile", h("div", {},
    h("label", {}, "Nom"), nom, h("label", {}, "Couleur de la ligne"), h("div", { class: "swatches" }, swatches), save, del));
}

function enableReorder(grid, onSave, onMenu) {
  let timer = null, st = null;
  const tiles = () => [...grid.querySelectorAll(".tile")];
  const place = (e) => {
    const el = st.el;
    el.style.transform = "none";
    const r = el.getBoundingClientRect();
    el.style.transform = `translate(${e.clientX - st.gx - r.left}px, ${e.clientY - st.gy - r.top}px) scale(1.05)`;
  };
  const blockScroll = (e) => { if (st && st.on) e.preventDefault(); };
  const move = (e) => {
    if (!st) return;
    if (!st.on) { if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10) end(); return; }
    e.preventDefault();
    if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 12) st.moved = true;
    const hit = document.elementsFromPoint(e.clientX, e.clientY)
      .find((n) => n.classList && n.classList.contains("tile") && n !== st.el);
    if (hit) { // échange place pour place : la tuile survolée prend l'ancienne place de celle qu'on déplace
      const a = st.el, aNext = a.nextSibling, bNext = hit.nextSibling;
      if (aNext === hit) grid.insertBefore(hit, a);
      else if (bNext === a) grid.insertBefore(a, hit);
      else { grid.insertBefore(a, bNext); grid.insertBefore(hit, aNext); }
    }
    place(e);
  };
  function end() {
    clearTimeout(timer); timer = null;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    document.removeEventListener("touchmove", blockScroll);
    if (st && st.on) {
      st.el.classList.remove("dragging");
      st.el.style.transform = "";
      grid.dataset.block = String(Date.now() + 400);   // évite d'ouvrir la tuile au relâchement
      if (st.moved || !onMenu) onSave(tiles().map((t) => t.dataset.key));
      else onMenu(st.el.dataset.key);   // relâché sans bouger : menu de la tuile
    }
    st = null;
  }
  grid.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".tile");
    if (!el || (e.pointerType === "mouse" && e.button !== 0)) return;
    const r = el.getBoundingClientRect();
    st = { el, x: e.clientX, y: e.clientY, gx: e.clientX - r.left, gy: e.clientY - r.top, on: false };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    document.addEventListener("touchmove", blockScroll, { passive: false });
    timer = setTimeout(() => {
      if (!st) return;
      st.on = true; el.classList.add("dragging");
      if (navigator.vibrate) navigator.vibrate(25);
    }, 450);
  });
  grid.addEventListener("contextmenu", (e) => e.preventDefault());
}

async function viewAccueil(view) {
  const grid = h("div", { class: "tiles" },
    orderedTiles().map((t) => h("button", { class: "tile " + t.color, "data-key": t.key, onclick: () => {
      if (Date.now() < Number(grid.dataset.block || 0)) return;
      t.go();
    } }, h("span", { class: "bar", style: S.tuiles[t.key] && S.tuiles[t.key].couleur ? "background:" + S.tuiles[t.key].couleur : "" }), h("span", { class: "lbl" }, t.label))));
  enableReorder(grid, (keys) => { try { localStorage.setItem(TILE_KEY, JSON.stringify(keys)); } catch (e) { /* ignoré */ } },
    S.admin ? tileMenu : null);
  const link = (label, tab) => h("button", { onclick: () => openGlobal(tab) }, label);
  view.replaceChildren(h("div", { class: "home" },
    h("img", { class: "logo-top", src: "logo-relais.png", alt: "", onerror: (e) => e.target.remove() }),
    h("h1", {}, (window.CONFIG && CONFIG.TITRE) || "Relais pour la Vie"),
    grid,
    h("p", { class: "muted small center", style: "margin:.8rem 0 .4rem" }, S.admin ? "Appui long sur une tuile : on la déplace en glissant, ou on la relâche sans bouger pour la modifier." : "Appui long sur une tuile pour la déplacer."),
    h("div", { class: "chips", style: "justify-content:center" },
      link("Sondages", "sondages"), link("Tous les contacts", "contacts"), link("Tous les fichiers", "fichiers"),
      h("button", { onclick: accountForm }, "Mon compte"),
      S.admin ? link("Admin", "admin") : null),
    h("img", { class: "logo-foot", src: "logo-fondation-blanc.png", alt: "", onerror: (e) => e.target.remove() })));
}

/** Tuile Calendrier : deux choix, la liste des événements à venir ou le calendrier. */
async function viewAgenda(view) {
  const choice = (label, sub, color, fn) => h("button", { class: "tile " + color, onclick: fn },
    h("span", { class: "bar" }), h("span", { class: "lbl" }, label), h("span", { class: "sub" }, sub));
  view.replaceChildren(h("div", { class: "home" },
    h("h1", {}, tileName("calendrier", "Calendrier")),
    h("div", { class: "tiles one" },
      choice("Liste des événements à venir", "Les prochains rendez-vous, du plus proche au plus lointain", "c0", () => openFromAgenda("evenements")),
      choice("Calendrier", "Vue de l'année et vue du mois", "c1", () => openFromAgenda("calendrier")))));
}

/** Page d'une catégorie : ses événements, ses contacts et ses fichiers. */
/** Ce que montre chaque tuile quand on l'ouvre (sans bandeau d'onglets). Les autres tuiles montrent leurs fichiers. */
const VUE_TUILE = { "Comité": "contacts", "Battants": "contacts", "Équipes": "contacts", "Bénévoles": "contacts",
  "Sponsors": "pistes", "Événements": "evenements", "Activités": "evenements" };
async function viewCategorie(view) {
  const box = h("div", {});
  view.replaceChildren(h("h2", {}, S.hubCat), box);
  if (DEROULES[S.hubCat]) return viewDeroules(box);
  const sub = { evenements: viewEvenements, contacts: viewContacts, pistes: viewPistes, fichiers: viewFichiers }[VUE_TUILE[S.hubCat] || "fichiers"];
  await sub(box);
}

// ------------------------------------------------------------------ calendrier
async function fetchEvents(from, to) {
  const { data } = await sb.from("evenements").select("*").gte("debut", from.toISOString()).lt("debut", to.toISOString()).order("debut");
  return data || [];
}
function indexByDay(events) {
  const map = new Map();
  for (const ev of events) {
    const start = new Date(ev.debut); start.setHours(0, 0, 0, 0);
    const end = ev.fin ? new Date(ev.fin) : new Date(ev.debut); end.setHours(0, 0, 0, 0);
    for (let d = new Date(start), n = 0; d <= end && n < 60; d.setDate(d.getDate() + 1), n++) {
      const k = keyDay(d);
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(ev);
    }
  }
  return map;
}
function monthCells(y, m) {
  const first = new Date(y, m, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  return { lead, days };
}

async function viewCalendrier(view) {
  const y = S.year;
  const events = await fetchEvents(new Date(y - 0, 0, 1), new Date(y + 1, 0, 1));
  const idx = indexByDay(events);
  const todayK = keyDay(new Date());

  if (S.month === null) {
    const grid = h("div", { class: "year-grid" });
    for (let m = 0; m < 12; m++) {
      const { lead, days } = monthCells(y, m);
      const dg = h("div", { class: "dgrid" }, JOURS.map((j) => h("div", { class: "dow" }, j)));
      for (let i = 0; i < lead; i++) dg.append(h("div", { class: "day out" }));
      for (let d = 1; d <= days; d++) {
        const k = `${y}-${pad(m + 1)}-${pad(d)}`;
        const list = idx.get(k) || [];
        dg.append(h("button", {
          class: "day" + (list.length ? " has" : "") + (list.length > 1 ? " many" : "") + (k === todayK ? " today" : ""),
          onclick: () => openDay(k, list), "aria-label": `${d} ${MOIS[m]}`
        }, d));
      }
      grid.append(h("div", { class: "mini" },
        h("h3", { onclick: () => { S.month = m; refresh(); } }, MOIS[m]), dg));
    }
    view.replaceChildren(
      h("div", { class: "cal-head" },
        h("button", { class: "btn secondary small", onclick: () => { S.year--; refresh(); } }, "‹"),
        h("h2", {}, "Année " + y),
        h("button", { class: "btn secondary small", onclick: () => { S.year++; refresh(); } }, "›")),
      grid,
      h("p", { class: "muted small center", style: "margin-top:.8rem" }, "Touche un mois pour le détail, un jour pour voir ou ajouter un événement."));
  } else {
    const m = S.month;
    const { lead, days } = monthCells(y, m);
    const dg = h("div", { class: "dgrid month-grid" }, JOURS.map((j) => h("div", { class: "dow" }, j)));
    for (let i = 0; i < lead; i++) dg.append(h("div", { class: "day out" }));
    for (let d = 1; d <= days; d++) {
      const k = `${y}-${pad(m + 1)}-${pad(d)}`;
      const list = idx.get(k) || [];
      dg.append(h("button", { class: "day" + (k === todayK ? " today" : ""), onclick: () => openDay(k, list) },
        h("span", {}, d),
        list.slice(0, 2).map((e) => h("span", { class: "ev" }, e.titre)),
        list.length > 2 ? h("span", { class: "more" }, `+${list.length - 2}`) : null));
    }
    view.replaceChildren(
      h("div", { class: "cal-head" },
        h("button", { class: "btn secondary small", onclick: () => { if (S.month === 0) { S.month = 11; S.year--; } else S.month--; refresh(); } }, "‹"),
        h("h2", { style: "text-transform:capitalize" }, `${MOIS[m]} ${y}`),
        h("button", { class: "btn secondary small", onclick: () => { if (S.month === 11) { S.month = 0; S.year++; } else S.month++; refresh(); } }, "›")),
      dg,
      h("p", { style: "margin-top:.8rem" }, h("button", { class: "btn secondary", onclick: () => { S.month = null; refresh(); } }, "← Vue année")));
  }

  function openDay(k, list) {
    const body = h("div", {},
      list.length ? list.map((e) => eventCard(e, () => { close(); })) : h("p", { class: "muted" }, "Aucun événement ce jour."),
      h("button", { class: "btn", style: "margin-top:.5rem;width:100%", onclick: () => { close(); eventForm(null, k); } }, "+ Ajouter un événement"));
    const close = modal(fmtDate(k + "T12:00:00"), body);
  }
}

// ------------------------------------------------------------------ événements
// ------------------------------------------------------------------ export vers les agendas
const utcStamp = (d) => d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + "T" +
  pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + "Z";
const dayStamp = (d) => d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());

/** Début et fin au format attendu par les agendas (heure UTC, ou date seule pour une journée entière). */
function calRange(ev) {
  const start = new Date(ev.debut);
  if (ev.journee) {
    const last = ev.fin ? new Date(ev.fin) : start;
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1); // fin exclusive
    return { allDay: true, a: dayStamp(start), b: dayStamp(end) };
  }
  const end = ev.fin ? new Date(ev.fin) : new Date(start.getTime() + 3600000);
  return { allDay: false, a: utcStamp(start), b: utcStamp(end) };
}

function googleCalUrl(ev) {
  const r = calRange(ev);
  const p = new URLSearchParams({ action: "TEMPLATE", text: ev.titre, dates: r.a + "/" + r.b });
  if (ev.lieu) p.set("location", ev.lieu);
  if (ev.description) p.set("details", ev.description);
  return "https://calendar.google.com/calendar/render?" + p.toString();
}

const icsEsc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
function icsFold(line) {
  const out = [];
  while (line.length > 60) { out.push(line.slice(0, 60)); line = " " + line.slice(60); }
  out.push(line);
  return out.join("\r\n");
}
function buildIcs(events) {
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Relais pour la Vie//FR", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", "X-WR-CALNAME:Relais pour la Vie"];
  const stamp = utcStamp(new Date());
  for (const ev of events) {
    const r = calRange(ev);
    L.push("BEGIN:VEVENT", `UID:${ev.id}@relais-vie`, `DTSTAMP:${stamp}`,
      r.allDay ? `DTSTART;VALUE=DATE:${r.a}` : `DTSTART:${r.a}`,
      r.allDay ? `DTEND;VALUE=DATE:${r.b}` : `DTEND:${r.b}`,
      `SUMMARY:${icsEsc(ev.titre)}`);
    if (ev.lieu) L.push(`LOCATION:${icsEsc(ev.lieu)}`);
    if (ev.description) L.push(`DESCRIPTION:${icsEsc(ev.description)}`);
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(icsFold).join("\r\n") + "\r\n";
}
function downloadIcs(events, filename) {
  if (!events.length) { toast("Aucun événement à exporter.", true); return; }
  const blob = new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function eventCard(ev, beforeOpen) {
  const d = new Date(ev.debut);
  return h("div", { class: "card click row", onclick: () => { if (beforeOpen) beforeOpen(); eventDetail(ev.id); } },
    h("div", { class: "ev-date" }, h("b", {}, d.getDate()), h("span", {}, MOIS[d.getMonth()].slice(0, 4))),
    h("div", { class: "grow" },
      h("strong", {}, ev.titre),
      h("div", { class: "muted small" }, ev.journee ? "Journée entière" : fmtTime(ev.debut) + (ev.fin ? " – " + fmtTime(ev.fin) : ""),
        ev.lieu ? " · " + ev.lieu : ""),
      ev.categorie ? h("span", { class: "chip" }, ev.categorie) : null));
}

async function viewEvenements(view) {
  const now = new Date(); now.setHours(0, 0, 0, 0);
  let q = sb.from("evenements").select("*");
  if (S.evFilter === "avenir") q = q.gte("debut", now.toISOString()).order("debut");
  else if (S.evFilter === "passes") q = q.lt("debut", now.toISOString()).order("debut", { ascending: false });
  else q = q.order("debut");
  if (S.evCat) q = q.eq("categorie", S.evCat);
  const { data } = await q;
  const list = data || [];
  const filt = (id, label) => h("button", { class: S.evFilter === id ? "active" : "", onclick: () => { S.evFilter = id; refresh(); } }, label);
  const sel = catSelect(S.evCat, true); sel.onchange = () => { S.evCat = sel.value; refresh(); };
  view.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:.6rem" },
      inHub() ? h("span") : h("h2", { style: "margin:0" }, "Événements"),
      h("button", { class: "btn", onclick: () => eventForm(null) }, "+ Nouveau")),
    h("div", { class: "chips" }, filt("avenir", "À venir"), filt("passes", "Passés"), filt("tous", "Tous")),
    inHub() ? null : sel,
    list.length ? h("button", { class: "btn secondary small", style: "margin-top:.6rem", onclick: () => downloadIcs(list, "evenements-relais.ics") },
      "Exporter cette liste vers mon agenda (.ics)") : null,
    h("div", { style: "margin-top:.7rem" },
      list.length ? list.map((e) => eventCard(e)) : h("p", { class: "empty" }, "Aucun événement.")));
}

function eventForm(ev, presetDay) {
  const isNew = !ev;
  const titre = h("input", { type: "text", value: ev ? ev.titre : "", required: true });
  const cat = catSelect(ev ? ev.categorie : (inHub() ? S.hubCat : ""), false);
  const journee = h("input", { type: "checkbox", checked: ev ? ev.journee : false });
  const debut = h("input", { type: "datetime-local" });
  const fin = h("input", { type: "datetime-local" });
  const lieu = h("input", { type: "text", value: ev ? ev.lieu || "" : "" });
  const desc = h("textarea", {}, ev ? ev.description || "" : "");
  const setType = () => { debut.type = fin.type = journee.checked ? "date" : "datetime-local"; };
  setType();
  if (ev) { debut.value = toLocalInput(ev.debut, ev.journee); fin.value = ev.fin ? toLocalInput(ev.fin, ev.journee) : ""; }
  else if (presetDay) { debut.value = journee.checked ? presetDay : presetDay + "T18:00"; }
  journee.onchange = () => {
    const d = debut.value ? debut.value.slice(0, 10) : "", f = fin.value ? fin.value.slice(0, 10) : "";
    setType();
    debut.value = d ? (journee.checked ? d : d + "T09:00") : "";
    fin.value = f ? (journee.checked ? f : f + "T10:00") : "";
  };
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    if (!titre.value.trim() || !debut.value) { toast("Titre et date de début requis.", true); return; }
    const toIso = (v) => v ? new Date(journee.checked ? v + "T00:00:00" : v).toISOString() : null;
    const row = {
      titre: titre.value.trim(), categorie: cat.value || null, journee: journee.checked,
      debut: toIso(debut.value), fin: toIso(fin.value), lieu: lieu.value.trim() || null, description: desc.value.trim() || null
    };
    if (row.fin && row.fin < row.debut) { toast("La fin précède le début.", true); return; }
    save.disabled = true;
    const { error } = isNew ? await run(sb.from("evenements").insert(row), "Événement ajouté")
                            : await run(sb.from("evenements").update(row).eq("id", ev.id), "Événement modifié");
    save.disabled = false;
    if (!error) { close(); refresh(); }
  } }, "Enregistrer");
  const close = modal(isNew ? "Nouvel événement" : "Modifier l'événement", h("div", {},
    h("label", {}, "Titre"), titre, h("label", {}, "Catégorie"), cat,
    h("label", { class: "inline" }, journee, "Journée entière"),
    h("label", {}, "Début"), debut, h("label", {}, "Fin (optionnel)"), fin,
    h("label", {}, "Lieu"), lieu, h("label", {}, "Description"), desc, save));
}

async function eventDetail(id) {
  const [{ data: ev }, { data: pres }, { data: polls }] = await Promise.all([
    sb.from("evenements").select("*").eq("id", id).single(),
    sb.from("presences").select("*").eq("evenement_id", id),
    sb.from("sondages").select("id,question").eq("evenement_id", id)
  ]);
  if (!ev) { toast("Événement introuvable.", true); return; }
  const mine = (pres || []).find((p) => p.email.toLowerCase() === me());
  const box = h("div", {});
  const draw = (presList) => {
    const my = presList.find((p) => p.email.toLowerCase() === me());
    const group = (r) => presList.filter((p) => p.reponse === r).map((p) => nomDe(p.email));
    const btn = (r, label) => h("button", { class: "btn secondary " + r + (my && my.reponse === r ? " on" : ""), onclick: async () => {
      const { error } = await run(sb.from("presences").upsert({ evenement_id: id, email: me(), reponse: r }, { onConflict: "evenement_id,email" }));
      if (!error) {
        const next = presList.filter((p) => p.email.toLowerCase() !== me()).concat([{ evenement_id: id, email: me(), reponse: r }]);
        draw(next);
      }
    } }, label);
    box.replaceChildren(
      h("h3", {}, "Ma présence"),
      h("div", { class: "row rsvp" }, btn("oui", "Présent"), btn("peut-etre", "Peut-être"), btn("non", "Absent")),
      [["oui", "Présents"], ["peut-etre", "Peut-être"], ["non", "Absents"]].map(([r, label]) => {
        const g = group(r);
        return g.length ? h("p", { class: "small" }, h("strong", {}, `${label} (${g.length}) : `), g.join(", ")) : null;
      }));
  };
  draw(pres || []);
  // Documents et photos de l'événement (nécessite la colonne evenement_id : voir la mise à jour SQL)
  const filesBox = h("div", {});
  const filesSection = h("div", {},
    h("h3", { style: "margin-top:1rem" }, "Documents et photos"), filesBox,
    uploadButtons({ categorie: ev.categorie, evenement_id: id }, () => loadEventFiles()));
  async function loadEventFiles() {
    const { data, error } = await sb.from("fichiers").select("*").eq("evenement_id", id).order("created_at");
    if (error) { filesSection.classList.add("hidden"); return; }
    await renderFiles(filesBox, data || [], loadEventFiles, true);
  }
  loadEventFiles();
  const todoSection = todoBlock(id);
  const body = h("div", {},
    ev.categorie ? h("span", { class: "chip" }, ev.categorie) : null,
    h("p", {}, h("strong", {}, fmtDate(ev.debut)), ev.journee ? " · journée entière" : " · " + fmtTime(ev.debut) + (ev.fin ? " – " + fmtTime(ev.fin) : "")),
    ev.lieu ? h("p", {}, "📍 ", h("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(ev.lieu), target: "_blank", rel: "noopener" }, ev.lieu)) : null,
    ev.description ? h("p", { style: "white-space:pre-wrap" }, ev.description) : null,
    box,
    (polls || []).length ? h("div", {}, h("h3", {}, "Sondages liés"), polls.map((p) => h("p", {}, "• " + p.question))) : null,
    todoSection,
    filesSection,
    h("h3", { style: "margin-top:1rem" }, "Ajouter à mon agenda"),
    h("div", { class: "row" },
      h("a", { class: "btn secondary", href: googleCalUrl(ev), target: "_blank", rel: "noopener", style: "text-decoration:none" }, "Google Agenda"),
      h("button", { class: "btn secondary", onclick: () => downloadIcs([ev], slug(ev.titre) + ".ics") }, "iPhone / Outlook (.ics)")),
    h("div", { class: "row", style: "margin-top:1rem" },
      h("button", { class: "btn secondary", onclick: () => { close(); eventForm(ev); } }, "Modifier"),
      h("button", { class: "btn secondary", onclick: () => { close(); pollForm(ev.id); } }, "+ Sondage"),
      S.admin ? h("button", { class: "btn danger", onclick: async () => {
        if (!confirm("Supprimer cet événement ?")) return;
        const { error } = await run(sb.from("evenements").delete().eq("id", id), "Événement supprimé");
        if (!error) { close(); refresh(); }
      } }, "Supprimer") : null));
  const close = modal(ev.titre, body);
}

// ------------------------------------------------------------------ notes / à faire d'un événement
/** Liste de tâches à cocher liée à un événement (table "taches" : voir la mise à jour SQL). */
function todoBlock(evId) {
  const listBox = h("div", {});
  const input = h("input", { type: "text", placeholder: "Nouvelle note ou tâche…" });
  const add = async () => {
    const texte = input.value.trim();
    if (!texte) return;
    input.value = "";
    const { error } = await run(sb.from("taches").insert({ evenement_id: evId, texte, fait: false }));
    if (!error) load();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  const section = h("div", {},
    h("h3", { style: "margin-top:1rem" }, "Notes et à faire"), listBox,
    h("div", { class: "row", style: "margin-top:.5rem" },
      h("div", { class: "grow" }, input),
      h("button", { class: "btn", onclick: add }, "Ajouter")));
  async function load() {
    const { data, error } = await sb.from("taches").select("*").eq("evenement_id", evId).order("created_at");
    if (error) { section.classList.add("hidden"); return; }
    const items = data || [];
    const faits = items.filter((t) => t.fait).length;
    listBox.replaceChildren(items.length
      ? [h("div", { class: "muted small" }, faits + " / " + items.length + " terminées"), items.map((t) => {
          const cb = h("input", { type: "checkbox" });
          cb.checked = !!t.fait;
          cb.addEventListener("change", async () => {
            const { error: e } = await run(sb.from("taches").update({ fait: cb.checked }).eq("id", t.id));
            load(); return e;
          });
          return h("div", { class: "todo" + (t.fait ? " done" : "") },
            cb,
            h("span", { class: "todo-txt", onclick: async () => {
              const v = prompt("Modifier la note :", t.texte);
              if (v === null || !v.trim() || v.trim() === t.texte) return;
              const { error: e } = await run(sb.from("taches").update({ texte: v.trim() }).eq("id", t.id));
              if (!e) load();
            } }, t.texte),
            S.admin ? h("button", { class: "btn danger small", title: "Supprimer", onclick: async () => {
              const { error: e } = await run(sb.from("taches").delete().eq("id", t.id));
              if (!e) load();
            } }, "×") : null);
        })]
      : h("p", { class: "empty" }, "Aucune note."));
  }
  load();
  return section;
}

// ------------------------------------------------------------------ sondages
async function viewSondages(view) {
  const [{ data: polls }, { data: votes }] = await Promise.all([
    sb.from("sondages").select("*, evenements(titre)").order("created_at", { ascending: false }),
    sb.from("votes").select("*")
  ]);
  const list = polls || [];
  const cards = list.map((p) => pollCard(p, (votes || []).filter((v) => v.sondage_id === p.id)));
  view.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:.6rem" },
      h("h2", { style: "margin:0" }, "Sondages"),
      h("button", { class: "btn", onclick: () => pollForm(null) }, "+ Nouveau")),
    cards.length ? cards : h("p", { class: "empty" }, "Aucun sondage."));
}

function pollCard(p, votes) {
  const opts = Array.isArray(p.options) ? p.options : [];
  const total = votes.length;
  const mine = votes.find((v) => v.email.toLowerCase() === me());
  const card = h("div", { class: "card" });
  const draw = (vs) => {
    const myVote = vs.find((v) => v.email.toLowerCase() === me());
    card.replaceChildren(
      h("div", { class: "row between" },
        h("strong", {}, p.question),
        p.clos ? h("span", { class: "chip" }, "Clos") : null),
      p.evenements ? h("div", { class: "muted small" }, "Événement : " + p.evenements.titre) : null,
      opts.map((o, i) => {
        const n = vs.filter((v) => v.choix === i).length;
        const pct = vs.length ? Math.round((n / vs.length) * 100) : 0;
        const who = vs.filter((v) => v.choix === i).map((v) => nomDe(v.email)).join(", ");
        return h("button", { class: "opt" + (myVote && myVote.choix === i ? " mine" : ""), disabled: p.clos, onclick: async () => {
          const { error } = await run(sb.from("votes").upsert({ sondage_id: p.id, email: me(), choix: i }, { onConflict: "sondage_id,email" }));
          if (!error) draw(vs.filter((v) => v.email.toLowerCase() !== me()).concat([{ sondage_id: p.id, email: me(), choix: i }]));
        } },
          h("div", { class: "row between" }, h("span", {}, o), h("span", { class: "muted small" }, `${n} · ${pct}%`)),
          h("div", { class: "bar" }, h("i", { style: `width:${pct}%` })),
          who ? h("div", { class: "muted small" }, who) : null);
      }),
      h("div", { class: "row small muted", style: "margin-top:.5rem" }, `${vs.length} vote(s)`,
        (S.admin || (p.cree_par || "").toLowerCase() === me()) ?
          h("button", { class: "btn secondary small", onclick: async () => {
            const { error } = await run(sb.from("sondages").update({ clos: !p.clos }).eq("id", p.id), p.clos ? "Sondage rouvert" : "Sondage clos");
            if (!error) refresh();
          } }, p.clos ? "Rouvrir" : "Clore") : null,
        S.admin ? h("button", { class: "btn danger small", onclick: async () => {
          if (!confirm("Supprimer ce sondage et ses votes ?")) return;
          const { error } = await run(sb.from("sondages").delete().eq("id", p.id), "Sondage supprimé");
          if (!error) refresh();
        } }, "Supprimer") : null));
  };
  draw(votes);
  return card;
}

async function pollForm(eventId) {
  const { data: evs } = await sb.from("evenements").select("id,titre,debut").order("debut", { ascending: false }).limit(60);
  const q = h("input", { type: "text", required: true });
  const opts = h("textarea", { placeholder: "Une option par ligne (2 minimum)" });
  const evSel = h("select", {}, h("option", { value: "" }, "— aucun —"),
    (evs || []).map((e) => h("option", { value: e.id }, `${new Date(e.debut).toLocaleDateString("fr-FR")} · ${e.titre}`)));
  evSel.value = eventId || "";
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    const options = opts.value.split("\n").map((s) => s.trim()).filter(Boolean);
    if (!q.value.trim() || options.length < 2) { toast("Une question et au moins 2 options.", true); return; }
    save.disabled = true;
    const { error } = await run(sb.from("sondages").insert({ question: q.value.trim(), options, evenement_id: evSel.value || null }), "Sondage créé");
    save.disabled = false;
    if (!error) { close(); go("sondages"); }
  } }, "Créer le sondage");
  const close = modal("Nouveau sondage", h("div", {}, h("label", {}, "Question"), q, h("label", {}, "Options"), opts,
    h("label", {}, "Lié à un événement (optionnel)"), evSel, save));
}

// ------------------------------------------------------------------ déroulés (cérémonies, organisation)
/** Tuiles organisées en déroulés : chaque choix a une date, un lieu et des lignes horaires (qui fait quoi). */
const DEROULES = {
  "Cérémonies": { groupes: ["Cérémonie d'ouverture", "Cérémonie des bougies", "Cérémonie de fermeture"] },
  // liste unique : chaque ligne est une proposition (artiste, groupe, animation) avec ses coordonnées
  "Événements": { groupes: ["Programme du relais"], simple: true, ajout: "Ajouter une proposition", resume: "Programme de la journée" }
};
const hhmm = (t) => String(t || "").slice(0, 5);
const dateLongue = (d) => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const isRespEvenements = () => S.admin || !!(S.membres.get(me()) && S.membres.get(me()).resp_evenements);

/** Événements : propositions classées par statut ; les propositions acceptées avec une heure forment le programme. */
async function viewPropEvt(view, cfg) {
  const g = cfg.groupes[0];
  const [{ data: lignes, error }, { data: info }] = await Promise.all([
    sb.from("deroule_lignes").select("*").eq("groupe", g),
    sb.from("deroule_groupes").select("*").eq("groupe", g)]);
  if (error) { view.replaceChildren(h("p", { class: "empty" }, "Cette rubrique n'est pas encore activée (mise à jour SQL à faire).")); return; }
  const meta = (info && info[0]) || { groupe: g };
  const list = lignes || [];
  const resp = isRespEvenements();
  const jour = h("input", { type: "date", value: meta.jour || "" });
  const lieu = h("input", { type: "text", placeholder: "Lieu", value: meta.lieu || "" });
  const saveMeta = async () => {
    const { error: e } = await run(sb.from("deroule_groupes").upsert({ groupe: g, jour: jour.value || null, lieu: lieu.value.trim() || null }), "Enregistré");
    if (!e) { meta.jour = jour.value || null; meta.lieu = lieu.value.trim() || null; }
  };
  jour.addEventListener("change", saveMeta); lieu.addEventListener("change", saveMeta);
  const statutDe = (x) => x.statut || "a_contacter";
  const programme = list.filter((x) => statutDe(x) === "accepte" && x.heure).sort((a, b) => hhmm(a.heure).localeCompare(hhmm(b.heure)));
  const carte = (x) => {
    const set = async (st) => { const { error: e } = await run(sb.from("deroule_lignes").update({ statut: st }).eq("id", x.id)); if (!e) refresh(); };
    const heure = h("input", { type: "time", step: "300", value: hhmm(x.heure) });
    heure.addEventListener("change", async () => {
      const { error: e } = await run(sb.from("deroule_lignes").update({ heure: heure.value || null }).eq("id", x.id), "Heure enregistrée");
      if (!e) refresh();
    });
    return h("div", { class: "card" },
      h("div", { class: "row between" }, h("strong", {}, x.responsable),
        x.heure ? h("span", { class: "heure", style: "font-size:1.1rem;min-width:0" }, hhmm(x.heure)) : (statutDe(x) === "accepte" ? h("span", { class: "muted small" }, "Heure à définir") : null)),
      x.description ? h("div", { style: "white-space:pre-wrap" }, x.description) : null,
      x.telephone ? h("div", {}, "Tél. ", h("a", { href: "tel:" + x.telephone.replace(/[^\d+]/g, "") }, x.telephone)) : null,
      x.email ? h("div", {}, "E-mail ", h("a", { href: "mailto:" + x.email }, x.email)) : null,
      x.reseaux ? h("div", {}, "Réseaux sociaux ", reseauLien(x.reseaux)) : null,
      h("div", { class: "muted small" }, "Proposé par " + nomDe(x.created_by)),
      resp ? h("div", { style: "margin-top:.5rem" },
        h("div", { class: "row", style: "align-items:center;gap:.5rem" }, h("span", { class: "small" }, "Heure"), heure),
        h("div", { class: "row", style: "margin-top:.5rem" },
          STATUTS.map(([k, l]) => h("button", { class: "btn secondary small" + (k === statutDe(x) ? " sel" : ""), onclick: () => set(k) }, l)),
          h("button", { class: "btn secondary small", onclick: () => ligneForm(g, x, cfg) }, "Modifier"),
          h("button", { class: "btn danger small", onclick: async () => {
            if (!confirm("Supprimer cette proposition ?")) return;
            const { error: e } = await run(sb.from("deroule_lignes").delete().eq("id", x.id), "Proposition supprimée");
            if (!e) refresh();
          } }, "Supprimer"))) : null);
  };
  const compare = (k) => (a, b) => k === "accepte"
    ? (hhmm(a.heure) || "99:99").localeCompare(hhmm(b.heure) || "99:99") || (a.responsable || "").localeCompare(b.responsable || "", "fr", { sensitivity: "base" })
    : (a.responsable || "").localeCompare(b.responsable || "", "fr", { sensitivity: "base" });
  view.replaceChildren(
    h("button", { class: "btn", style: "width:100%;margin-bottom:.8rem", onclick: () => ligneForm(g, null, cfg) }, cfg.ajout),
    h("div", { class: "row" }, h("div", { class: "grow" }, h("label", {}, "Date du relais"), jour), h("div", { class: "grow" }, h("label", {}, "Lieu"), lieu)),
    h("button", { class: "btn secondary", style: "width:100%;margin-top:.8rem", onclick: () => {
      if (!programme.length) { toast("Aucune proposition acceptée avec une heure pour le moment.", true); return; }
      resumeDeroule(g, meta, programme, cfg);
    } }, cfg.resume + " (" + programme.length + ")"),
    list.length ? STATUTS.map(([k, l]) => {
      const items = list.filter((x) => statutDe(x) === k).sort(compare(k));
      if (!items.length) return null;
      return h("div", {},
        h("div", { class: "row", style: "margin:.9rem 0 .4rem;gap:.5rem;align-items:center" },
          h("span", { class: "pill st-" + k }, l), h("span", { class: "muted small" }, String(items.length))),
        items.map(carte));
    }) : h("p", { class: "empty", style: "margin-top:1rem" }, "Aucune proposition pour le moment."));
}

async function viewDeroules(view) {
  const cfg = DEROULES[S.hubCat], groupes = cfg.groupes;
  if (cfg.simple) return viewPropEvt(view, cfg);
  if (!S.groupe) {
    const choix = (g, i) => h("button", { class: "tile c" + (i % 3), onclick: () => { S.groupe = g; refresh(); } },
      h("span", { class: "bar" }), h("span", { class: "lbl" }, g), h("span", { class: "sub" }, "Horaires et responsables"));
    view.replaceChildren(h("div", { class: "tiles one" }, groupes.map(choix)));
    return;
  }
  const g = S.groupe;
  const [{ data: lignes, error }, { data: info }] = await Promise.all([
    sb.from("deroule_lignes").select("*").eq("groupe", g),
    sb.from("deroule_groupes").select("*").eq("groupe", g)]);
  if (error) { view.replaceChildren(h("p", { class: "empty" }, "Cette rubrique n'est pas encore activée (mise à jour SQL à faire).")); return; }
  const meta = (info && info[0]) || { groupe: g };
  const list = (lignes || []).slice().sort((a, b) => hhmm(a.heure).localeCompare(hhmm(b.heure)));
  const jour = h("input", { type: "date", value: meta.jour || "" });
  const lieu = h("input", { type: "text", placeholder: "Lieu", value: meta.lieu || "" });
  const saveMeta = async () => {
    const { error: e } = await run(sb.from("deroule_groupes").upsert({ groupe: g, jour: jour.value || null, lieu: lieu.value.trim() || null }), "Enregistré");
    if (!e) { meta.jour = jour.value || null; meta.lieu = lieu.value.trim() || null; }
  };
  jour.addEventListener("change", saveMeta); lieu.addEventListener("change", saveMeta);
  view.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:.6rem" },
      cfg.simple ? h("span") : h("button", { class: "btn secondary small", onclick: () => { S.groupe = null; refresh(); } }, "‹ " + S.hubCat),
      h("button", { class: "btn", onclick: () => ligneForm(g, null, cfg) }, cfg.ajout || "+ Ajouter")),
    cfg.simple ? null : h("h3", { style: "margin:.2rem 0 .6rem" }, g),
    h("div", { class: "row" }, h("div", { class: "grow" }, h("label", {}, "Date"), jour), h("div", { class: "grow" }, h("label", {}, "Lieu"), lieu)),
    h("div", { style: "margin-top:.8rem" },
      list.length ? list.map((l) => h("div", { class: "card" },
        h("div", { class: "row", style: "gap:.8rem;align-items:flex-start" },
          h("div", { class: "heure" }, hhmm(l.heure)),
          h("div", { class: "grow" },
            h("strong", {}, cfg.simple ? l.responsable : l.description),
            cfg.simple ? (l.description ? h("div", { style: "white-space:pre-wrap" }, l.description) : null)
                       : (l.responsable ? h("div", {}, "Responsable : " + l.responsable) : null),
            l.telephone ? h("div", {}, "Tél. ", h("a", { href: "tel:" + l.telephone.replace(/[^\d+]/g, "") }, l.telephone)) : null,
            l.email ? h("div", {}, "E-mail ", h("a", { href: "mailto:" + l.email }, l.email)) : null,
            l.reseaux ? h("div", {}, "Réseaux sociaux ", reseauLien(l.reseaux)) : null)),
        h("div", { class: "row", style: "margin-top:.5rem" },
          h("button", { class: "btn secondary small", onclick: () => ligneForm(g, l, cfg) }, "Modifier"),
          S.admin ? h("button", { class: "btn danger small", onclick: async () => {
            if (!confirm("Supprimer cette ligne ?")) return;
            const { error: e } = await run(sb.from("deroule_lignes").delete().eq("id", l.id), "Ligne supprimée");
            if (!e) refresh();
          } }, "Supprimer") : null))) : h("p", { class: "empty" }, "Aucune ligne. Ajoute la première avec « + Ajouter ».")),
    list.length ? h("button", { class: "btn", style: "width:100%;margin-top:.6rem", onclick: () => resumeDeroule(g, meta, list, cfg) }, cfg.resume ? cfg.resume + " / ajouter au calendrier" : "Ajouter au calendrier") : null);
}

function ligneForm(groupe, l, cfg) {
  const simple = !!(cfg && cfg.simple);
  const f = { heure: h("input", { type: "time", step: "300", value: l ? hhmm(l.heure) : "" }),
    description: simple ? h("textarea", { placeholder: "Description" }, l ? l.description : "")
                        : h("input", { type: "text", placeholder: "Ex. Accueil des participants", value: l ? l.description : "" }),
    responsable: h("input", { type: "text", placeholder: simple ? "Nom du groupe ou de la personne" : "Prénom Nom", value: l ? l.responsable || "" : "" }),
    telephone: h("input", { type: "tel", value: l ? l.telephone || "" : "" }), email: h("input", { type: "email", value: l ? l.email || "" : "" }),
    reseaux: h("input", { type: "text", placeholder: "Lien Facebook / Instagram ou nom du compte", value: l ? l.reseaux || "" : "" }) };
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    if (!simple && !f.heure.value) { toast("L'heure est requise.", true); return; }
    if (simple && !f.responsable.value.trim()) { toast("Le nom est requis.", true); return; }
    if (!simple && !f.description.value.trim()) { toast("La description est requise.", true); return; }
    const row = { groupe, heure: f.heure.value || null };
    if (simple && !l) row.statut = "a_contacter";
    for (const k of ["description", "responsable", "telephone", "email"]) row[k] = f[k].value.trim() || null;
    if (simple && !row.description) row.description = "";
    if (f.reseaux.value.trim() || (l && "reseaux" in l)) row.reseaux = f.reseaux.value.trim() || null;
    save.disabled = true;
    const { error } = l ? await run(sb.from("deroule_lignes").update(row).eq("id", l.id), "Ligne modifiée")
                        : await run(sb.from("deroule_lignes").insert(row), simple ? "Proposition ajoutée" : "Ligne ajoutée");
    save.disabled = false;
    if (!error) { close(); refresh(); }
  } }, "Enregistrer");
  const close = modal(simple ? (l ? "Modifier la proposition" : "Nouvelle proposition") : (l ? "Modifier la ligne" : "Nouvelle ligne"),
    simple ? h("div", {},
      h("label", {}, "Heure (facultative)"), f.heure, h("label", {}, "Nom"), f.responsable, h("label", {}, "Description"), f.description,
      h("label", {}, "Téléphone"), f.telephone, h("label", {}, "E-mail"), f.email, h("label", {}, "Réseaux sociaux"), f.reseaux, save)
    : h("div", {},
      h("label", {}, "Heure"), f.heure, h("label", {}, "Description"), f.description,
      h("label", {}, "Responsable (nom)"), f.responsable, h("label", {}, "Téléphone"), f.telephone, h("label", {}, "E-mail"), f.email, save));
}

/** Résumé chronologique du déroulé, avec ajout à l'agenda personnel. */
function resumeDeroule(groupe, meta, list, cfg) {
  const simple = !!(cfg && cfg.simple);
  const titre = simple ? S.hubCat : groupe;
  const libelle = (l) => simple ? (l.responsable || "") + (l.description ? " – " + l.description : "") : l.description;
  const qui = (l) => simple ? "" : (l.responsable ? l.responsable + (l.telephone ? " · " + l.telephone : "") : "");
  const texte = [titre + (meta.jour ? " – " + dateLongue(meta.jour) : "") + (meta.lieu ? " – " + meta.lieu : ""), ""]
    .concat(list.map((l) => hhmm(l.heure) + "  " + libelle(l) + (!simple && l.responsable ? " (" + l.responsable + (l.telephone ? ", " + l.telephone : "") + ")" : ""))).join("\n");
  let agenda = null;
  if (meta.jour) {
    const debut = new Date(meta.jour + "T" + hhmm(list[0].heure) + ":00");
    const fin = new Date(new Date(meta.jour + "T" + hhmm(list[list.length - 1].heure) + ":00").getTime() + 30 * 60000);
    agenda = { id: "deroule-" + slug(titre) + "-" + meta.jour, titre, debut: debut.toISOString(), fin: fin.toISOString(), lieu: meta.lieu || "", description: texte, journee: false };
  }
  const body = h("div", {},
    meta.jour ? h("p", {}, h("strong", {}, dateLongue(meta.jour)), meta.lieu ? " · " + meta.lieu : "") : h("p", { class: "muted" }, "Indique la date pour pouvoir l'ajouter à ton agenda."),
    h("div", { class: "tl" }, list.map((l) => h("div", { class: "tl-item" },
      h("div", { class: "tl-h" }, hhmm(l.heure)),
      h("div", { class: "tl-b" }, h("strong", {}, simple ? l.responsable : l.description),
        simple ? (l.description ? h("div", { class: "muted small" }, l.description) : null) : (qui(l) ? h("div", { class: "muted small" }, qui(l)) : null))))),
    h("h3", { style: "margin-top:1rem" }, "Ajouter à mon agenda"),
    agenda ? h("div", { class: "row" },
      h("a", { class: "btn secondary", href: googleCalUrl(agenda), target: "_blank", rel: "noopener", style: "text-decoration:none" }, "Google Agenda"),
      h("button", { class: "btn secondary", onclick: () => downloadIcs([agenda], slug(titre) + ".ics") }, "iPhone / Outlook (.ics)")) : null,
    h("button", { class: "btn secondary", style: "margin-top:.6rem", onclick: async () => {
      try { await navigator.clipboard.writeText(texte); toast("Résumé copié"); } catch (e) { toast("Copie impossible.", true); }
    } }, "Copier le résumé"));
  modal(titre, body);
}

// ------------------------------------------------------------------ propositions de sponsoring
const STATUTS = [["accepte", "Accepté"], ["a_contacter", "À contacter"], ["refuse", "Refusé"]]; // ordre d'affichage
const isRespSponsors = () => S.admin || !!(S.membres.get(me()) && S.membres.get(me()).resp_sponsors);
const byNom = (a, b) => (a.nom || "").localeCompare(b.nom || "", "fr", { sensitivity: "base" });

async function viewPistes(view) {
  const { data, error } = await sb.from("pistes").select("*");
  if (error) { view.replaceChildren(h("p", { class: "empty" }, "Les propositions ne sont pas encore activées (mise à jour SQL à faire).")); return; }
  const list = data || [];
  const resp = isRespSponsors();
  view.replaceChildren(
    h("button", { class: "btn", style: "width:100%;margin-bottom:.8rem", onclick: () => pisteForm() }, "Ajouter une proposition"),
    list.length ? STATUTS.map(([k, l]) => {
      const items = list.filter((x) => (x.statut || "a_contacter") === k).sort(byNom);
      if (!items.length) return null;
      return h("div", {},
        h("div", { class: "row", style: "margin:.9rem 0 .4rem;gap:.5rem;align-items:center" },
          h("span", { class: "pill st-" + k }, l), h("span", { class: "muted small" }, String(items.length))),
        items.map((x) => pisteCard(x, resp)));
    }) : h("p", { class: "empty" }, "Aucune proposition pour le moment."));
}

function reseauLien(v) {
  const t = v.trim();
  return /^https?:\/\//i.test(t) ? h("a", { href: t, target: "_blank", rel: "noopener" }, t) : t;
}

function pisteCard(x, resp) {
  const statut = x.statut || "a_contacter";
  const set = async (st) => { const { error } = await run(sb.from("pistes").update({ statut: st }).eq("id", x.id)); if (!error) refresh(); };
  return h("div", { class: "card" },
    h("strong", {}, x.nom),
    x.telephone ? h("div", {}, "Tél. ", h("a", { href: "tel:" + x.telephone.replace(/[^\d+]/g, "") }, x.telephone)) : null,
    x.email ? h("div", {}, "E-mail ", h("a", { href: "mailto:" + x.email }, x.email)) : null,
    x.reseaux ? h("div", {}, "Réseaux sociaux ", reseauLien(x.reseaux)) : null,
    h("div", { class: "muted small" }, "Proposé par " + nomDe(x.created_by)),
    resp ? h("div", { class: "row", style: "margin-top:.5rem" },
      STATUTS.map(([k, l]) => h("button", { class: "btn secondary small" + (k === statut ? " sel" : ""), onclick: () => set(k) }, l)),
      h("button", { class: "btn danger small", onclick: async () => {
        if (!confirm("Supprimer cette proposition ?")) return;
        const { error } = await run(sb.from("pistes").delete().eq("id", x.id), "Proposition supprimée");
        if (!error) refresh();
      } }, "Supprimer")) : null);
}

function pisteForm() {
  const f = { nom: h("input", { type: "text", placeholder: "Entreprise ou personne" }),
    telephone: h("input", { type: "tel" }), email: h("input", { type: "email" }),
    reseaux: h("input", { type: "text", placeholder: "Lien Facebook / Instagram ou nom du compte" }) };
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    if (!f.nom.value.trim()) { toast("Le nom est requis.", true); return; }
    const row = { nom: f.nom.value.trim(), statut: "a_contacter" };
    for (const k of ["telephone", "email", "reseaux"]) if (f[k].value.trim()) row[k] = f[k].value.trim();
    save.disabled = true;
    const { error } = await run(sb.from("pistes").insert(row), "Proposition ajoutée");
    save.disabled = false;
    if (!error) { close(); refresh(); }
  } }, "Enregistrer");
  const close = modal("Ajouter une proposition", h("div", {},
    h("label", {}, "Nom"), f.nom, h("label", {}, "Téléphone"), f.telephone, h("label", {}, "E-mail"), f.email,
    h("label", {}, "Réseaux sociaux"), f.reseaux, save));
}

// ------------------------------------------------------------------ contacts
/** Liste des fonctions du comité (table "fonctions" : voir la mise à jour SQL). */
async function loadFonctions() {
  const { data, error } = await sb.from("fonctions").select("*").order("nom");
  return error ? null : (data || []);
}
function fonctionsModal(onClose) {
  const box = h("div", {});
  const input = h("input", { type: "text", placeholder: "Nouvelle fonction (ex. Trésorier)" });
  const add = async () => {
    const nom = input.value.trim();
    if (!nom) return;
    const { error } = await run(sb.from("fonctions").insert({ nom }));
    if (!error) { input.value = ""; load(); }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
  async function load() {
    const list = (await loadFonctions()) || [];
    box.replaceChildren(list.length ? list.map((f) => h("div", { class: "todo" },
      h("span", { class: "todo-txt" }, f.nom),
      S.admin ? h("button", { class: "btn danger small", onclick: async () => {
        const { error } = await run(sb.from("fonctions").delete().eq("id", f.id));
        if (!error) load();
      } }, "×") : null)) : h("p", { class: "empty" }, "Aucune fonction."));
  }
  load();
  const close = modal("Fonctions du comité", h("div", {}, box,
    h("div", { class: "row", style: "margin-top:.6rem" }, h("div", { class: "grow" }, input), h("button", { class: "btn", onclick: add }, "Ajouter"))));
  return close;
}

async function viewContacts(view) {
  const { data } = await sb.from("contacts").select("*").order("nom");
  let list = data || [];
  if (S.cFilter) list = list.filter((c) => c.categorie === S.cFilter);
  const s = S.cSearch.toLowerCase();
  if (s) list = list.filter((c) => [c.nom, c.organisation, c.email, c.telephone, c.adresse, c.notes, c.equipe, c.reseaux, c.fonction].some((v) => (v || "").toLowerCase().includes(s)));
  const sel = catSelect(S.cFilter, true); sel.onchange = () => { S.cFilter = sel.value; refresh(); };
  const search = h("input", { type: "search", placeholder: "Rechercher…", value: S.cSearch });
  search.addEventListener("change", () => { S.cSearch = search.value; refresh(); });
  const equipes = inHub() && S.hubCat === "Équipes";
  // Équipes : liste des équipes, puis fiche avec les capitaines
  if (equipes && !s) {
    if (S.equipe) {
      const caps = list.filter((c) => (c.equipe || "") === S.equipe);
      return view.replaceChildren(
        h("div", { class: "row between", style: "margin-bottom:.6rem" },
          h("button", { class: "btn secondary small", onclick: () => { S.equipe = null; refresh(); } }, "‹ Équipes"),
          h("button", { class: "btn", onclick: () => contactForm(null, { equipe: S.equipe }) }, "+ Capitaine")),
        h("h3", { style: "margin:.2rem 0 .6rem" }, S.equipe),
        caps.length ? caps.map(contactCard) : h("p", { class: "empty" }, "Aucun capitaine."));
    }
    const noms = [...new Set(list.map((c) => c.equipe || "Sans équipe"))].sort((a, b) => a.localeCompare(b, "fr"));
    return view.replaceChildren(
      h("div", { class: "row between", style: "margin-bottom:.6rem" },
        h("span"), h("button", { class: "btn", onclick: () => contactForm(null, { equipe: "" }) }, "+ Nouvelle équipe")),
      h("div", { class: "row" }, h("div", { class: "grow" }, search)),
      h("div", { style: "margin-top:.7rem" },
        noms.length ? noms.map((n) => {
          const nb = list.filter((c) => (c.equipe || "Sans équipe") === n).length;
          return h("div", { class: "card clickable", onclick: () => { S.equipe = n === "Sans équipe" ? "" : n; refresh(); } },
            h("div", { class: "row between" }, h("strong", {}, n), h("span", { class: "muted small" }, nb + (nb > 1 ? " capitaines" : " capitaine") + "  ›")));
        }) : h("p", { class: "empty" }, "Aucune équipe.")));
  }
  view.replaceChildren(
    h("div", { class: "row between", style: "margin-bottom:.6rem" },
      inHub() ? h("span") : h("h2", { style: "margin:0" }, "Contacts"),
      h("div", { class: "row" },
        inHub() && S.hubCat === "Comité" ? h("button", { class: "btn secondary", onclick: () => fonctionsModal() }, "Fonctions") : null,
        h("button", { class: "btn", onclick: () => contactForm(null) }, "+ Nouveau"))),
    h("div", { class: "row" }, h("div", { class: "grow" }, search), inHub() ? null : h("div", { class: "grow" }, sel)),
    h("div", { style: "margin-top:.7rem" },
      list.length ? list.map(contactCard) : h("p", { class: "empty" }, "Aucun contact.")));
}

function reseauLink(v) {
  const t = v.trim();
  return /^https?:\/\//i.test(t) ? h("a", { href: t, target: "_blank", rel: "noopener" }, t) : t;
}

function contactCard(c) {
  return h("div", { class: "card" },
    h("div", { class: "row between" },
      h("strong", {}, c.nom), c.categorie && !inHub() ? h("span", { class: "chip" }, c.categorie) : null),
    c.fonction ? h("div", { class: "muted small" }, c.fonction) : null,
    c.categorie === "Comité" && c.email && (S.membres.get(c.email.toLowerCase()) || {}).resp_sponsors ? h("div", { class: "muted small" }, "Responsable sponsors") : null,
    c.categorie === "Comité" && c.email && (S.membres.get(c.email.toLowerCase()) || {}).resp_evenements ? h("div", { class: "muted small" }, "Responsable événements") : null,
    c.equipe && !(inHub() && S.hubCat === "Équipes") ? h("div", { class: "muted small" }, "Équipe : " + c.equipe) : null,
    c.organisation ? h("div", { class: "muted small" }, c.organisation) : null,
    c.telephone ? h("div", {}, "Tél. ", h("a", { href: "tel:" + c.telephone.replace(/[^\d+]/g, "") }, c.telephone)) : null,
    c.email ? h("div", {}, "E-mail ", h("a", { href: "mailto:" + c.email }, c.email)) : null,
    c.reseaux ? h("div", {}, "Facebook / Instagram ", reseauLink(c.reseaux)) : null,
    c.adresse ? h("div", {}, h("a", { href: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(c.adresse), target: "_blank", rel: "noopener" }, c.adresse)) : null,
    c.notes ? h("div", { class: "muted small", style: "white-space:pre-wrap" }, c.notes) : null,
    h("div", { class: "row", style: "margin-top:.5rem" },
      h("button", { class: "btn secondary small", onclick: () => contactForm(c) }, "Modifier"),
      S.admin ? h("button", { class: "btn danger small", onclick: async () => {
        if (!confirm("Supprimer ce contact ?")) return;
        const { error } = await run(sb.from("contacts").delete().eq("id", c.id), "Contact supprimé");
        if (!error) refresh();
      } }, "Supprimer") : null));
}

async function contactForm(c, pre) {
  pre = pre || {};
  const f = {
    nom: h("input", { type: "text", value: c ? c.nom : "" }), organisation: h("input", { type: "text", value: c ? c.organisation || "" : "" }),
    categorie: catSelect(c ? c.categorie : (inHub() ? S.hubCat : ""), false),
    telephone: h("input", { type: "tel", value: c ? c.telephone || "" : "" }), email: h("input", { type: "email", value: c ? c.email || "" : "" }),
    adresse: h("input", { type: "text", value: c ? c.adresse || "" : "" }),
    equipe: h("input", { type: "text", value: c ? c.equipe || "" : pre.equipe || "" }),
    reseaux: h("input", { type: "text", placeholder: "Lien ou nom du compte", value: c ? c.reseaux || "" : "" }), notes: h("textarea", {}, c ? c.notes || "" : "")
  };
  const fonctions = await loadFonctions();
  f.fonction = h("select", {}, h("option", { value: "" }, "— aucune —"),
    (fonctions || []).map((x) => h("option", { value: x.nom }, x.nom)));
  if (c && c.fonction && !(fonctions || []).some((x) => x.nom === c.fonction)) f.fonction.append(h("option", { value: c.fonction }, c.fonction));
  f.fonction.value = c ? c.fonction || "" : "";
  const save = h("button", { class: "btn", style: "width:100%;margin-top:1rem", onclick: async () => {
    if (!f.nom.value.trim()) { toast("Le nom est requis.", true); return; }
    const row = {};
    for (const [k, el] of Object.entries(f)) {
      const v = el.value.trim() || null;
      // colonnes ajoutées plus tard : on ne les envoie que si elles servent
      if ((k === "equipe" || k === "reseaux" || k === "fonction") && !v && !(c && k in c)) continue;
      row[k] = v;
    }
    if (f.categorie.value !== "Équipes" && "equipe" in row) row.equipe = null;
    if (f.categorie.value !== "Comité" && "fonction" in row) row.fonction = null;
    row.nom = f.nom.value.trim();
    save.disabled = true;
    const { error } = c ? await run(sb.from("contacts").update(row).eq("id", c.id), "Contact modifié")
                        : await run(sb.from("contacts").insert(row), "Contact ajouté");
    save.disabled = false;
    if (!error && S.admin && f.categorie.value === "Comité" && respChk) {
      const m = S.membres.get((f.email.value || "").trim().toLowerCase());
      const veut = { resp_sponsors: respChk.checked, resp_evenements: respEvt.checked };
      if (m) {
        const patch = {};
        for (const k of Object.keys(veut)) if (!!m[k] !== veut[k]) patch[k] = veut[k];
        if (Object.keys(patch).length) {
          const { error: e2 } = await run(sb.from("membres").update(patch).eq("email", m.email));
          if (!e2) await loadMembres();
        }
      } else if (veut.resp_sponsors || veut.resp_evenements) toast("Cette adresse n'est pas celle d'un membre : ajoute-la d'abord dans Admin > Membres.", true);
    }
    if (!error) { close(); refresh(); }
  } }, "Enregistrer");
  const mem0 = c && c.email ? S.membres.get(c.email.toLowerCase()) : null;
  const respChk = S.admin ? h("input", { type: "checkbox" }) : null;
  if (respChk) respChk.checked = !!(mem0 && mem0.resp_sponsors);
  const respEvt = S.admin ? h("input", { type: "checkbox" }) : null;
  if (respEvt) respEvt.checked = !!(mem0 && mem0.resp_evenements);
  const respBox = respChk ? h("div", {},
    h("label", { class: "row", style: "gap:.5rem;align-items:center;margin-top:.6rem" }, respChk, "Responsable sponsors"),
    h("label", { class: "row", style: "gap:.5rem;align-items:center;margin-top:.4rem" }, respEvt, "Responsable événements"),
    h("div", { class: "muted small" }, "L'e-mail doit être celui d'un membre.")) : null;
  f.fonction.addEventListener("change", () => { if (respEvt && f.fonction.value === "Président") respEvt.checked = true; });
  const eqBox = h("div", {}, h("label", {}, "Équipe"), f.equipe);
  const foBox = h("div", {}, h("label", {}, "Fonction"), f.fonction);
  const majEq = () => { eqBox.style.display = f.categorie.value === "Équipes" ? "" : "none"; foBox.style.display = f.categorie.value === "Comité" ? "" : "none"; if (respBox) respBox.style.display = f.categorie.value === "Comité" ? "" : "none"; };
  f.categorie.addEventListener("change", majEq); majEq();
  const close = modal(c ? "Modifier le contact" : "Nouveau contact", h("div", {},
    h("label", {}, "Nom et prénom"), f.nom, h("label", {}, "Catégorie"), f.categorie, eqBox, foBox, respBox, h("label", {}, "Organisation"), f.organisation,
    h("label", {}, "Téléphone"), f.telephone, h("label", {}, "E-mail"), f.email,
    h("label", {}, "Facebook / Instagram"), f.reseaux, h("label", {}, "Adresse postale"), f.adresse, h("label", {}, "Notes"), f.notes, save));
}

// ------------------------------------------------------------------ fichiers et photos
/** Réduit les grosses photos (1920 px, JPEG) avant l'envoi pour économiser l'espace. */
async function prepareFile(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2 * 1024 * 1024) return file;
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch (e) { return file; }
}

/** Envoie des fichiers vers le stockage et les enregistre. target = { categorie, evenement_id? } */
async function uploadFiles(files, target) {
  let ok = 0;
  for (const original of files) {
    if (original.size > 50 * 1024 * 1024) { toast(`${original.name} dépasse 50 Mo.`, true); continue; }
    const file = await prepareFile(original);
    const folder = target.evenement_id ? "evenements/" + target.evenement_id : slug(target.categorie || "divers");
    const path = `${folder}/${Date.now()}-${slug(file.name)}`;
    const r1 = await sb.storage.from("fichiers").upload(path, file, { upsert: false, contentType: file.type || undefined });
    if (r1.error) { toast("Envoi impossible : " + r1.error.message, true); continue; }
    const row = { categorie: target.categorie || null, nom: file.name, chemin: path, taille: file.size, type_mime: file.type || null };
    if (target.evenement_id) row.evenement_id = target.evenement_id;
    const r2 = await run(sb.from("fichiers").insert(row));
    if (!r2.error) ok++;
  }
  return ok;
}

/** Boutons « Ajouter des fichiers » et « Prendre une photo ». target peut être une fonction (renvoie null pour annuler). */
function uploadButtons(target, onDone) {
  const pick = h("input", { type: "file", multiple: true, class: "hidden" });
  const cam = h("input", { type: "file", accept: "image/*", capture: "environment", class: "hidden" });
  const status = h("span", { class: "muted small" });
  const b1 = h("button", { class: "btn secondary", onclick: () => pick.click() }, "Ajouter des fichiers");
  const b2 = h("button", { class: "btn secondary", onclick: () => cam.click() }, "Prendre une photo");
  const send = async (input) => {
    const picked = [...input.files];
    input.value = "";
    if (!picked.length) return;
    const t = typeof target === "function" ? target() : target;
    if (!t) return;
    b1.disabled = b2.disabled = true; status.textContent = "Envoi en cours…";
    const n = await uploadFiles(picked, t);
    b1.disabled = b2.disabled = false; status.textContent = "";
    if (n) { toast(`${n} fichier(s) ajouté(s)`); onDone(); }
  };
  pick.addEventListener("change", () => send(pick));
  cam.addEventListener("change", () => send(cam));
  return h("div", { class: "row", style: "margin-top:.6rem" }, b1, b2, status, pick, cam);
}

/** Ouvre ou télécharge un fichier (lien signé valable 2 minutes). */
async function openFile(f) {
  const win = window.open("", "_blank");
  const { data, error } = await sb.storage.from("fichiers").createSignedUrl(f.chemin, 120, { download: f.nom });
  if (error || !data) { if (win) win.close(); toast("Ouverture impossible.", true); return; }
  if (win) { win.opener = null; win.location.href = data.signedUrl; } else location.href = data.signedUrl;
}
function openImage(f, url) {
  modal(f.nom, h("div", {},
    h("img", { src: url, alt: f.nom, style: "width:100%;border-radius:12px" }),
    h("div", { class: "row", style: "margin-top:.6rem" }, h("button", { class: "btn secondary", onclick: () => openFile(f) }, "Télécharger"))));
}

/** Affiche une liste de fichiers, avec vignettes pour les photos. */
async function renderFiles(container, files, afterChange, compact) {
  const urls = {};
  const imgs = files.filter((f) => (f.type_mime || "").startsWith("image/"));
  if (imgs.length) {
    const { data } = await sb.storage.from("fichiers").createSignedUrls(imgs.map((f) => f.chemin), 3600);
    (data || []).forEach((d) => { if (d.signedUrl) urls[d.path] = d.signedUrl; });
  }
  const ext = (n) => (String(n).split(".").pop() || "").slice(0, 4);
  container.replaceChildren(files.length ? files.map((f) => {
    const thumb = urls[f.chemin];
    const meta = [compact ? null : f.categorie, fmtSize(f.taille), nomDe(f.depose_par), new Date(f.created_at).toLocaleDateString("fr-FR")].filter(Boolean).join(" · ");
    return h("div", { class: "card row filerow" },
      thumb ? h("img", { class: "thumb", src: thumb, alt: "", loading: "lazy", onclick: () => openImage(f, thumb) })
            : h("div", { class: "thumb doc" }, ext(f.nom)),
      h("div", { class: "grow", style: "min-width:0" },
        h("strong", { style: "overflow-wrap:anywhere" }, f.nom), h("div", { class: "muted small" }, meta)),
      h("div", { class: "row" },
        h("button", { class: "btn secondary small", onclick: () => (thumb ? openImage(f, thumb) : openFile(f)) }, thumb ? "Voir" : "Ouvrir"),
        S.admin ? h("button", { class: "btn danger small", onclick: async () => {
          if (!confirm(`Supprimer « ${f.nom} » ?`)) return;
          const r1 = await sb.storage.from("fichiers").remove([f.chemin]);
          if (r1.error) { toast("Suppression impossible.", true); return; }
          const { error } = await run(sb.from("fichiers").delete().eq("id", f.id), "Fichier supprimé");
          if (!error) afterChange();
        } }, "Supprimer") : null));
  }) : h("p", { class: "empty" }, "Aucun document pour l'instant."));
}

async function viewFichiers(view) {
  let q = sb.from("fichiers").select("*").order("created_at", { ascending: false });
  if (S.fCat) q = q.eq("categorie", S.fCat);
  const { data } = await q;
  const chip = (id, label) => h("button", { class: S.fCat === id ? "active" : "", onclick: () => { S.fCat = id; refresh(); } }, label);
  const cat = catSelect(S.fCat, false);
  const listBox = h("div", {});
  view.replaceChildren(
    inHub() ? null : h("h2", {}, "Fichiers et photos"),
    inHub() ? null : h("div", { class: "chips" }, chip("", "Tous"), S.cats.map((c) => chip(c, c))),
    h("div", { class: "card" }, h("strong", {}, "Ajouter des documents ou des photos"),
      h("label", {}, "Catégorie"), cat,
      uploadButtons(() => { if (!cat.value) { toast("Choisis d'abord une catégorie.", true); return null; } return { categorie: cat.value }; }, refresh),
      h("p", { class: "muted small" }, "Un fichier déposé ne peut pas être écrasé. Seul l'administrateur peut supprimer.")),
    listBox);
  await renderFiles(listBox, data || [], refresh, false);
}

// ------------------------------------------------------------------ admin
async function viewAdmin(view) {
  if (!S.admin) { view.replaceChildren(h("p", { class: "empty" }, "Réservé à l'administrateur.")); return; }
  await loadMembres();
  const { data: hist } = await sb.from("historique").select("*").order("le", { ascending: false }).limit(60);

  // membres
  const email = h("input", { type: "email", placeholder: "adresse e-mail" });
  const nom = h("input", { type: "text", placeholder: "Prénom Nom" });
  const adm = h("input", { type: "checkbox" });
  const membersTable = h("table", { class: "t" },
    h("tr", {}, h("th", {}, "Nom"), h("th", {}, "E-mail"), h("th", {}, "Admin"), h("th", {}, "")),
    [...S.membres.values()].map((m) => h("tr", {},
      h("td", {}, m.nom || ""), h("td", {}, m.email), h("td", {}, m.is_admin ? "oui" : ""),
      h("td", {}, m.email.toLowerCase() === me() ? "" : h("button", { class: "btn danger small", onclick: async () => {
        if (!confirm(`Retirer ${m.email} ?`)) return;
        const { error } = await run(sb.from("membres").delete().eq("email", m.email), "Membre retiré");
        if (!error) refresh();
      } }, "Retirer")))));

  // catégories
  const newCat = h("input", { type: "text", placeholder: "Nom de la nouvelle tuile" });

  view.replaceChildren(
    h("h2", {}, "Administration"),
    h("div", { class: "card" }, h("h3", {}, `Membres (${S.membres.size})`), membersTable,
      h("label", {}, "Ajouter un membre"), email, nom,
      h("label", { class: "inline" }, adm, "Administrateur"),
      h("button", { class: "btn", style: "width:100%", onclick: async () => {
        if (!email.value.trim()) return;
        const { error } = await run(sb.from("membres").upsert({ email: email.value.trim().toLowerCase(), nom: nom.value.trim() || null, is_admin: adm.checked }), "Membre enregistré");
        if (!error) refresh();
      } }, "Ajouter / mettre à jour")),
    h("div", { class: "card" }, h("h3", {}, "Tuiles de l'accueil (catégories)"),
      h("p", { class: "muted small" }, "Chaque catégorie est une tuile de l'accueil. Crée une nouvelle tuile ci-dessous, ou clique sur un nom pour le renommer."),
      h("div", { class: "chips" }, S.cats.map((c) => h("span", { class: "chip" },
        h("button", { style: "border:0;background:none;cursor:pointer;font:inherit;color:inherit;padding:0", "aria-label": "Renommer " + c, onclick: async () => {
          const nv = prompt("Nouveau nom de la tuile :", c);
          if (nv === null || !nv.trim() || nv.trim() === c) return;
          const nom = nv.trim();
          if (S.cats.includes(nom)) { toast("Ce nom existe déjà.", true); return; }
          const { error } = await run(sb.from("categories").update({ nom }).eq("nom", c), "Tuile renommée");
          if (error) return;
          try { // garde la place de la tuile sur l'accueil
            const saved = JSON.parse(localStorage.getItem(TILE_KEY) || "[]").map((k) => (k === "cat:" + c ? "cat:" + nom : k));
            localStorage.setItem(TILE_KEY, JSON.stringify(saved));
          } catch (e) { /* ignoré */ }
          await loadCats(); refresh();
        } }, c),
        h("button", { style: "border:0;background:none;margin-left:.3rem;cursor:pointer", "aria-label": "Supprimer " + c, onclick: async () => {
          if (!confirm(`Supprimer la catégorie « ${c} » ? Les éléments qui l'utilisent n'auront plus de catégorie.`)) return;
          const { error } = await run(sb.from("categories").delete().eq("nom", c), "Catégorie supprimée");
          if (!error) { await loadCats(); refresh(); }
        } }, "×")))),
      newCat,
      h("button", { class: "btn", style: "width:100%;margin-top:.5rem", onclick: async () => {
        if (!newCat.value.trim()) return;
        const { error } = await run(sb.from("categories").insert({ nom: newCat.value.trim(), ordre: S.cats.length }), "Tuile ajoutée");
        if (!error) { await loadCats(); refresh(); }
      } }, "Créer la tuile")),
    h("div", { class: "card" }, h("h3", {}, "Historique (60 dernières actions)"),
      (hist || []).length ? (hist || []).map((x) => {
        const canRestore = x.action === "DELETE" && ["evenements", "contacts", "sondages"].includes(x.table_nom);
        const label = { INSERT: "Ajout", UPDATE: "Modification", DELETE: "Suppression" }[x.action];
        const data = x.apres || x.avant || {};
        const title = data.titre || data.nom || data.question || x.ligne_id;
        return h("div", { style: "border-bottom:1px solid var(--line);padding:.4rem 0" },
          h("div", { class: "row between" },
            h("span", {}, h("strong", {}, label), ` · ${x.table_nom} · ${title}`),
            canRestore ? h("button", { class: "btn secondary small", onclick: async () => {
              const { error } = await run(sb.from(x.table_nom).insert(x.avant), "Élément restauré");
              if (!error) refresh();
            } }, "Restaurer") : null),
          h("div", { class: "muted small" }, `${nomDe(x.par)} · ${new Date(x.le).toLocaleString("fr-FR")}`),
          x.action === "UPDATE" ? h("details", {}, h("summary", { class: "small" }, "Voir l'ancienne version"),
            h("pre", { class: "json" }, JSON.stringify(x.avant, null, 1))) : null);
      }) : h("p", { class: "muted" }, "Rien pour l'instant.")));
}

// ------------------------------------------------------------------ démarrage
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
boot();
