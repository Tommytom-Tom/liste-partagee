import { GoogleStore, listName } from "./google-drive.js";

const OWNER_EMAIL = "donneesdiversesdata@gmail.com";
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

function showFile(next) {
  file = next;
  $("list-manager").hidden = Boolean(file);
  $("workspace").hidden = !file;
  render([]);
  if (!file) return;

  $("heading").textContent = listName(file);
  $("add").hidden = !file.capabilities?.canEdit;
  $("drive-link").href = `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`;
}

function reset() {
  store = undefined;
  file = undefined;
  showFile(null);
  $("account").textContent = "";
  $("lists").replaceChildren();
  $("lists-empty").hidden = false;
  $("actions").hidden = true;
  $("connect").hidden = false;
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

function render(tasks) {
  const canEdit = file?.ownedByMe && file?.capabilities?.canEdit;
  $("empty").hidden = tasks.length > 0;
  $("tasks").replaceChildren(...tasks.map((task) => {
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
          const next = window.prompt("Nouveau nom de la tâche (200 caractères maximum) :", task.title)?.trim();
          if (!next || next === task.title) return;
          if (next.length > 200) return showError("Le nom ne doit pas dépasser 200 caractères.");
          run(() => changeTask(task.id, "title", next));
        }),
        button("Supprimer", () => {
          if (window.confirm(`Supprimer la tâche « ${task.title} » ?`)) {
            run(() => changeTask(task.id, "remove"));
          }
        }, "danger"),
      );
    }
    return item;
  }));
}

function renderLists(lists) {
  $("lists-empty").hidden = lists.length > 0;
  $("lists").replaceChildren(...lists.map((list) => {
    const item = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = listName(list);
    item.append(
      name,
      button("Ouvrir", () => run(() => openFile(list))),
      button("Renommer", () => {
        const currentName = listName(list);
        const next = window.prompt("Nouveau nom de la liste (200 caractères maximum) :", currentName)?.trim();
        if (!next || next === currentName) return;
        if (next.length > 200) return showError("Le nom ne doit pas dépasser 200 caractères.");
        run(async () => {
          await store.rename(list, next);
          await refreshLists();
          status("Liste renommée.");
        });
      }),
      button("Supprimer", () => {
        if (!window.confirm(`Mettre la liste « ${listName(list)} » à la corbeille ?`)) return;
        run(async () => {
          await store.trash(list);
          await refreshLists();
          status("Liste mise à la corbeille de Google Drive.");
        });
      }, "danger"),
    );
    return item;
  }));
}

async function refreshLists() {
  const lists = await store.lists();
  renderLists(lists.filter((list) => list.ownedByMe));
}

async function refresh(message) {
  render(await store.rows(file));
  status(message ?? "Liste chargée.");
}

async function openFile(candidate) {
  const next = await store.open(candidate);
  const tasks = await store.rows(next);
  file = next;
  showFile(next);
  render(tasks);
  status("Liste chargée.");
}

async function refreshAfterSave(message) {
  status(`${message} Actualisation…`);
  try {
    await refresh(message);
  } catch (error) {
    throw Object.assign(new Error(`${message} L’affichage n’a pas pu être actualisé. ${error.message}`), {
      status: error.status,
    });
  }
}

async function changeTask(id, change, value) {
  await store.update(file, id, change, value);
  await refreshAfterSave(change === "remove" ? "Tâche supprimée." : "Tâche modifiée.");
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
  const name = $("list-name").value.trim();
  if (!name) return showError("Saisissez le nom de la liste.");
  if (name.length > 200) return showError("Le nom ne doit pas dépasser 200 caractères.");
  run(async () => {
    const created = await store.create(name);
    $("list-name").value = "";
    await refreshLists();
    await openFile(created);
    status("Liste créée.");
  });
});

$("reload-lists").addEventListener("click", () => run(async () => {
  await refreshLists();
  status("Listes actualisées.");
}));

$("back-to-lists").addEventListener("click", () => run(async () => {
  showFile(null);
  await refreshLists();
  status("Choisissez une liste ou créez-en une.");
}));

$("add").addEventListener("submit", (event) => {
  event.preventDefault();
  const title = $("title").value.trim();
  if (!title) return showError("Saisissez le nom de la tâche.");
  run(async () => {
    await store.add(file, title);
    $("title").value = "";
    await refreshAfterSave("Tâche ajoutée.");
  }).then(() => $("title").focus());
});

$("refresh").addEventListener("click", () => run(() => openFile(file)));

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
      throw new Error(`Connectez-vous avec le compte Google ${OWNER_EMAIL}.`);
    }
    store = candidate;
    $("account").textContent = `Connecté en tant que ${OWNER_EMAIL}`;
    $("actions").hidden = false;
    $("connect").hidden = true;
    await refreshLists();
    status("Choisissez une liste ou créez-en une.");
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
