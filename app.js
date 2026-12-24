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
let copyTimer;

function status(message, confirmed = false) {
  $("status").textContent = message;
  $("status-check").toggleAttribute("hidden", !confirmed);
}

function updateSignInHint() {
  const directLink = window.location.hash.startsWith(LIST_ROUTE);
  $("sign-in-hint").textContent = directLink
    ? "Connectez-vous avec le compte propriétaire pour ouvrir cette liste."
    : "Connectez-vous avec le compte propriétaire.";
}

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = !message;
}

function setBusy(value) {
  busy = value;
  $("actions").disabled = value;
  $("connect").disabled = value || !tokenClient;
  $("actions").toggleAttribute("data-busy", value);
}

function showFile(next, tasks = []) {
  if (file?.id !== next?.id) {
    $("title").value = "";
    $("completed-group").open = false;
    resetCopyFeedback();
  }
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
  renderLists([]);
  $("actions").hidden = true;
  $("sign-in").hidden = false;
  updateSignInHint();
  $("list-name").value = "";
  $("title").value = "";
}

async function run(action, pendingMessage) {
  if (busy) return;
  const previousFocus = document.activeElement;
  setBusy(true);
  showError("");
  if (pendingMessage) status(pendingMessage);
  let nextFocus;
  try {
    nextFocus = await action();
  } catch (error) {
    if (error.status === 401) {
      reset();
      status("Connexion Google requise.");
      nextFocus = $("connect");
    } else if (pendingMessage) {
      status("");
    }
    showError(error.message);
  } finally {
    setBusy(false);
    if (routePending) syncRoute();
    else if (nextFocus) nextFocus.focus();
    else if (document.activeElement === document.body && previousFocus?.isConnected) previousFocus.focus();
  }
}

function routeUrl(id) {
  const url = new URL(window.location.href);
  url.hash = id ? `${LIST_ROUTE}${id}` : "";
  return url;
}

async function navigate(action) {
  const hash = window.location.hash;
  const nextFocus = await action();
  const target = routeUrl(file?.id);
  if (window.location.hash === hash && target.hash !== hash) {
    window.history.pushState(null, "", target);
  }
  return nextFocus;
}

function syncRoute() {
  updateSignInHint();
  routePending = Boolean(store && busy);
  if (store && !busy) run(loadRoute);
}

async function loadRoute() {
  const hash = window.location.hash;
  if (!hash) {
    showFile(null);
    return openListManager();
  }

  try {
    const id = hash.slice(LIST_ROUTE.length);
    if (!hash.startsWith(LIST_ROUTE) || !isIdentifier(id)) {
      throw new Error("Ce lien de liste est invalide.");
    }
    if (file?.id !== id) return await openFile(id);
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

function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  const use = document.createElementNS(namespace, "use");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", `#icon-${name}`);
  svg.append(use);
  return svg;
}

function button(text, onClick, className = "", iconName) {
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = text;
  item.className = className;
  item.addEventListener("click", onClick);
  if (iconName) item.prepend(icon(iconName));
  return item;
}

function actionMenu(name, actions) {
  const menu = document.createElement("details");
  const trigger = document.createElement("summary");
  const panel = document.createElement("div");
  menu.className = "action-menu";
  trigger.className = "icon-button";
  trigger.setAttribute("aria-label", `Actions : ${name}`);
  trigger.append(icon("more"));
  trigger.addEventListener("click", (event) => {
    if (busy) event.preventDefault();
  });
  panel.className = "action-menu-panel";
  for (const [label, iconName, action, className] of actions) {
    panel.append(button(label, () => {
      menu.open = false;
      trigger.focus();
      action();
    }, className, iconName));
  }
  menu.append(trigger, panel);
  return menu;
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
  const pending = tasks.filter((task) => !task.done);
  const completed = tasks.filter((task) => task.done);
  $("todo-count").textContent = `${pending.length} à faire`;
  $("empty").hidden = pending.length > 0;
  $("empty").textContent = tasks.length ? "Tout est terminé !" : "Aucune tâche.";
  $("completed-group").hidden = !completed.length;
  if (!completed.length) $("completed-group").open = false;
  $("completed-count").textContent = `Terminées (${completed.length})`;

  function taskItem(task) {
    const item = document.createElement("li");
    const checkbox = document.createElement("input");
    const label = document.createElement("label");
    const title = document.createElement("span");
    const feedback = document.createElement("span");
    item.className = "task-row";
    item.dataset.done = task.done;
    title.className = "task-title";
    title.textContent = task.title;
    label.className = "task-label";
    feedback.className = "task-feedback";
    feedback.setAttribute("role", "status");
    checkbox.id = `task-${task.id}`;
    checkbox.type = "checkbox";
    checkbox.checked = task.done;
    checkbox.disabled = !canEdit;
    checkbox.addEventListener("change", () => {
      if (busy) {
        checkbox.checked = task.done;
        return;
      }
      const done = checkbox.checked;
      run(async () => {
        status("");
        feedback.textContent = "Enregistrement…";
        try {
          await changeTask(task.id, "done", done);
          const current = $(`task-${task.id}`);
          if (!current) return $("heading");
          return done && !$("completed-group").open ? $("completed-summary") : current;
        } catch (error) {
          checkbox.checked = task.done;
          feedback.textContent = "Non enregistré";
          feedback.classList.add("failed");
          throw error;
        }
      });
    });
    label.append(checkbox, title);
    item.append(label);
    if (canEdit) {
      item.append(actionMenu(task.title, [
        ["Renommer", "edit", () => {
          const next = promptName("de la tâche", task.title);
          if (next) run(async () => {
            await changeTask(task.id, "title", next);
            return $(`task-${task.id}`);
          }, "Enregistrement…");
        }],
        ["Supprimer", "trash", () => {
          if (window.confirm(`Supprimer la tâche « ${task.title} » ?`)) {
            run(async () => {
              await changeTask(task.id, "remove");
              return $("title");
            }, "Suppression…");
          }
        }, "danger"],
      ]));
    }
    item.append(feedback);
    return item;
  }
  renderItems("tasks", pending, taskItem);
  renderItems("completed-tasks", completed, taskItem);
}

function renderLists(lists) {
  $("lists-empty").hidden = lists.length > 0;
  renderItems("lists", lists, (list) => {
    const item = document.createElement("li");
    const name = listName(list);
    const open = button(name, () => run(() => navigate(() => openFile(list.id)), "Ouverture…"), "list-open");
    open.append(icon("chevron"));
    item.append(open);
    const actions = [];
    if (list.capabilities?.canRename) {
      actions.push(["Renommer", "edit", () => {
        const next = promptName("de la liste", name);
        if (next) {
          run(async () => {
            await store.rename(list, next);
            await refreshListsAfterSave("Liste renommée.");
            return $("lists-heading");
          }, "Enregistrement…");
        }
      }]);
    }
    if (list.capabilities?.canTrash) {
      actions.push(["Mettre à la corbeille", "trash", () => {
        if (!window.confirm(`Mettre la liste « ${name} » à la corbeille ?`)) return;
        run(async () => {
          await store.trash(list);
          await refreshListsAfterSave("Liste mise à la corbeille de Google Drive.");
          return $("lists-heading");
        }, "Suppression…");
      }, "danger"]);
    }
    if (actions.length) item.append(actionMenu(name, actions));
    return item;
  });
}

async function refreshLists() {
  renderLists(await store.lists());
}

async function openListManager() {
  await refreshLists();
  if (file) showFile(null);
  status("");
  return $("lists-heading");
}

async function openFile(id) {
  const changed = file?.id !== id;
  const next = await store.open(id);
  const tasks = await store.rows(next);
  showFile(next, tasks);
  status("");
  if (changed) return $("heading");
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
  const message = change === "remove" ? "Tâche supprimée."
    : change === "done" ? (value ? "Tâche terminée." : "Tâche remise à faire.")
    : "Tâche renommée.";
  status(message, true);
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
    status("Liste créée.", true);
    return $("heading");
  }), "Création…");
});

$("reload-lists").addEventListener("click", () => run(async () => {
  await refreshLists();
  status("Listes actualisées.");
}, "Actualisation…"));

$("back-to-lists").addEventListener("click", () => run(() => navigate(openListManager), "Chargement…"));

$("add").addEventListener("submit", (event) => {
  event.preventDefault();
  run(async () => {
    const tasks = await store.add(file, $("title").value);
    $("title").value = "";
    render(tasks);
    status("Tâche ajoutée.", true);
    return $("title");
  }, "Enregistrement…").then(() => {
    if (!busy && file?.capabilities?.canEdit && document.activeElement === document.body) $("title").focus();
  });
});

$("refresh").addEventListener("click", () => run(async () => {
  await openFile(file.id);
  status("Liste actualisée.");
}, "Actualisation…"));

function resetCopyFeedback() {
  clearTimeout(copyTimer);
  $("copy-link-text").textContent = "Copier le lien";
  $("copy-link-icon").setAttribute("href", "#icon-link");
  $("copy-list-link").classList.remove("copied");
}

$("copy-list-link").addEventListener("click", async () => {
  const id = file?.id;
  if (!id) return;
  const link = routeUrl(id);
  link.search = "";
  try {
    await navigator.clipboard.writeText(link.href);
    if (file?.id === id) {
      clearTimeout(copyTimer);
      $("copy-link-text").textContent = "Copié";
      $("copy-link-icon").setAttribute("href", "#icon-check");
      $("copy-list-link").classList.add("copied");
      status("Lien copié.");
      copyTimer = setTimeout(resetCopyFeedback, 1800);
    }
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
  $("connect").focus();
});

document.addEventListener("click", (event) => {
  const current = event.target.closest(".action-menu");
  for (const menu of document.querySelectorAll(".action-menu[open]")) {
    if (menu !== current) menu.open = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const menu = event.target.closest(".action-menu[open]");
  if (!menu) return;
  menu.open = false;
  menu.querySelector("summary").focus();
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
    $("actions").hidden = false;
    $("sign-in").hidden = true;
    routePending = false;
    return loadRoute();
  }, "Chargement…");
}

function initialize() {
  updateSignInHint();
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
    status("");
  } catch {
    status("Impossible d’initialiser la connexion Google. Vérifiez la configuration du site.");
  }
}

window.addEventListener("load", initialize, { once: true });
window.addEventListener("hashchange", syncRoute);
