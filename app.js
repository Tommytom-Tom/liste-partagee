import { GoogleStore, isIdentifier, listName } from "./google-drive.js";

const OWNER_EMAIL = "donneesdiversesdata@gmail.com";
const LIST_ROUTE = "#/liste/";
const SCOPES = [
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/userinfo.email",
];
const $ = (id) => document.getElementById(id);
const config = window.todoConfig;
let tokenClient;
let store;
let file;
let busy = false;
let routePending = false;

function status(message) {
  $("status").textContent = message;
}

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
}

function setBusy(value) {
  busy = value;
  $("actions").disabled = value;
  $("connect").disabled = value || !tokenClient;
}

function showFile(next, tasks = []) {
  if (file?.id !== next?.id) $("title").value = "";
  file = next;
  $("list-manager").hidden = Boolean(file);
  $("workspace").hidden = !file;
  render(tasks);
  if (!file) return;

  $("heading").textContent = listName(file);
  $("add").hidden = !file.capabilities?.canEdit;
  $("drive-link").href = `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;
}

function reset() {
  store = undefined;
  showFile(null);
  $("account").textContent = "";
  renderLists([]);
  $("actions").hidden = true;
  $("connect").hidden = false;
  $("list-name").value = "";
  $("title").value = "";
}

async function run(action) {
  if (busy) return;
  setBusy(true);
  showError("");
  try {
    await action();
  } catch (error) {
    if (error.status === 401) {
      reset();
      status("Connexion Google requise.");
    }
    showError(error.message);
  } finally {
    setBusy(false);
    if (routePending) syncRoute();
  }
}

function routeUrl(id) {
  const url = new URL(window.location.href);
  url.hash = id ? `${LIST_ROUTE}${id}` : "";
  return url;
}

async function navigate(action) {
  const hash = window.location.hash;
  await action();
  const target = routeUrl(file?.id);
  if (window.location.hash === hash && target.hash !== hash) {
    window.history.pushState(null, "", target);
  }
}

function syncRoute() {
  routePending = Boolean(store && busy);
  if (store && !busy) run(loadRoute);
}

async function loadRoute() {
  const hash = window.location.hash;
  if (!hash) {
    showFile(null);
    await openListManager();
    return;
  }

  try {
    const id = hash.slice(LIST_ROUTE.length);
    if (!hash.startsWith(LIST_ROUTE) || !isIdentifier(id)) {
      throw new Error("Ce lien de liste est invalide.");
    }
    if (file?.id !== id) await openFile(id);
  } catch (error) {
    if (error.status === 401) throw error;
    if (window.location.hash !== hash) return;
    window.history.replaceState(null, "", routeUrl());
    showFile(null);
    try {
      await openListManager();
    } catch (fallbackError) {
      if (fallbackError.status === 401) throw fallbackError;
      status("Actualisez vos listes pour réessayer.");
      throw new Error(`${error.message} ${fallbackError.message}`, { cause: fallbackError });
    }
    throw error;
  }
}

function button(text, onClick, className = "") {
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = text;
  item.className = className;
  item.addEventListener("click", onClick);
  return item;
}

function promptName(type, current) {
  const next = window.prompt(`Nouveau nom ${type} (200 caractères maximum) :`, current)?.trim();
  return next && next !== current ? next : null;
}

function renderItems(id, entries, createItem) {
  const items = document.createDocumentFragment();
  for (const entry of entries) items.append(createItem(entry));
  $(id).replaceChildren(items);
}

function render(tasks) {
  const canEdit = file?.ownedByMe && file?.capabilities?.canEdit;
  $("empty").hidden = tasks.length > 0;
  renderItems("tasks", tasks, (task) => {
    const item = document.createElement("li");
    const checkbox = document.createElement("input");
    const title = document.createElement("span");
    item.dataset.done = task.done;
    title.textContent = task.title;
    checkbox.type = "checkbox";
    checkbox.checked = task.done;
    checkbox.disabled = !canEdit;
    checkbox.setAttribute("aria-label", `Terminée : ${task.title}`);
    checkbox.addEventListener("change", () => {
      const desired = checkbox.checked;
      checkbox.checked = task.done;
      run(() => changeTask(task.id, "done", desired));
    });
    item.append(checkbox, title);
    if (canEdit) {
      item.append(
        button("Renommer", () => {
          const next = promptName("de la tâche", task.title);
          if (next) run(() => changeTask(task.id, "title", next));
        }),
        button("Supprimer", () => {
          if (window.confirm(`Supprimer la tâche « ${task.title} » ?`)) {
            run(() => changeTask(task.id, "remove"));
          }
        }, "danger"),
      );
    }
    return item;
  });
}

function renderLists(lists) {
  $("lists-empty").hidden = lists.length > 0;
  renderItems("lists", lists, (list) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = listName(list);
    item.append(name, button("Ouvrir", () => run(() => navigate(() => openFile(list.id)))));
    if (list.capabilities?.canRename) {
      item.append(button("Renommer", () => {
        const next = promptName("de la liste", listName(list));
        if (next) {
          run(async () => {
            await store.rename(list, next);
            await refreshListsAfterSave("Liste renommée.");
          });
        }
      }));
    }
    if (list.capabilities?.canTrash) {
      item.append(button("Supprimer", () => {
        if (!window.confirm(`Mettre la liste « ${listName(list)} » à la corbeille ?`)) return;
        run(async () => {
          await store.trash(list);
          await refreshListsAfterSave("Liste mise à la corbeille de Google Drive.");
        });
      }, "danger"));
    }
    return item;
  });
}

async function refreshLists() {
  renderLists(await store.lists());
}

async function openListManager() {
  await refreshLists();
  if (file) showFile(null);
  status("Choisissez une liste ou créez-en une.");
}

async function openFile(id) {
  const next = await store.open(id);
  const tasks = await store.rows(next);
  showFile(next, tasks);
  status("Liste chargée.");
}

async function refreshListsAfterSave(message) {
  status(message);
  try {
    await refreshLists();
  } catch (error) {
    throw Object.assign(
      new Error(`${message} L’affichage des listes n’a pas pu être actualisé. ${error.message}`, { cause: error }),
      { status: error.status },
    );
  }
}

async function changeTask(id, change, value) {
  render(await store.update(file, id, change, value));
  status(change === "remove" ? "Tâche supprimée." : "Tâche modifiée.");
}

$("connect").addEventListener("click", () => {
  if (busy || !tokenClient) return;
  setBusy(true);
  showError("");
  status("En attente de l’autorisation Google…");
  try {
    tokenClient.requestAccessToken({ prompt: "select_account" });
  } catch {
    setBusy(false);
    status("Connexion Google requise.");
    showError("Impossible d’ouvrir la fenêtre Google. Vérifiez que les pop-up sont autorisés.");
  }
});

$("create-list").addEventListener("submit", (event) => {
  event.preventDefault();
  run(() => navigate(async () => {
    const created = await store.create($("list-name").value);
    $("list-name").value = "";
    showFile(created);
    status("Liste créée.");
  }));
});

$("reload-lists").addEventListener("click", () => run(async () => {
  await refreshLists();
  status("Listes actualisées.");
}));

$("back-to-lists").addEventListener("click", () => run(() => navigate(openListManager)));

$("add").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const tasks = await store.add(file, $("title").value);
    $("title").value = "";
    render(tasks);
    status("Tâche ajoutée.");
  }).then(() => {
    if (file?.capabilities?.canEdit) $("title").focus();
  });
});

$("refresh").addEventListener("click", () => run(() => openFile(file.id)));

$("copy-list-link").addEventListener("click", async () => {
  const id = file?.id;
  if (!id) return;
  const link = routeUrl(id);
  link.search = "";
  try {
    await navigator.clipboard.writeText(link.href);
    if (file?.id === id) status("Lien de la liste copié.");
  } catch {
    if (file?.id === id) {
      window.prompt("Copiez ce lien pour rouvrir cette liste après connexion :", link.href);
    }
  }
});

$("disconnect").addEventListener("click", () => {
  reset();
  showError("");
  status("Vous êtes déconnecté du site.");
});

function connectionError(message) {
  setBusy(false);
  status("Connexion Google requise.");
  showError(message);
}

async function authorized(response) {
  if (response.error || !response.access_token ||
      !window.google.accounts.oauth2.hasGrantedAllScopes(response, ...SCOPES)) {
    connectionError("L’accès à Google Drive et à l’adresse du compte n’a pas été autorisé.");
    return;
  }
  setBusy(false);
  await run(async () => {
    const candidate = new GoogleStore(response.access_token);
    const account = await candidate.account();
    if (account.email?.toLowerCase() !== OWNER_EMAIL || account.email_verified !== true) {
      reset();
      status("Connexion Google requise.");
      throw new Error(`Connectez-vous avec le compte Google ${OWNER_EMAIL}.`);
    }
    store = candidate;
    $("account").textContent = `Connecté en tant que ${OWNER_EMAIL}`;
    $("actions").hidden = false;
    $("connect").hidden = true;
    status("Chargement…");
    routePending = false;
    await loadRoute();
  });
}

function initialize() {
  if (!config?.clientId) {
    status("Configuration Google manquante. Consultez le README pour activer la connexion.");
    return;
  }
  if (!window.google?.accounts?.oauth2) {
    status("Le service Google n’a pas pu être chargé. Vérifiez votre connexion ou votre bloqueur, puis rechargez la page.");
    return;
  }
  try {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: SCOPES.join(" "),
      include_granted_scopes: false,
      login_hint: OWNER_EMAIL,
      callback: authorized,
      error_callback: () => connectionError("La fenêtre Google a été fermée ou bloquée. Réessayez."),
    });
    $("connect").disabled = false;
    status(`Connectez-vous avec ${OWNER_EMAIL} pour gérer vos listes.`);
  } catch {
    status("Impossible d’initialiser la connexion Google. Vérifiez la configuration du site.");
  }
}

window.addEventListener("load", initialize, { once: true });
window.addEventListener("hashchange", syncRoute);
