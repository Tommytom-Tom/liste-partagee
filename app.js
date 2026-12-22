import { GoogleStore, SHEET_MIME, driveLink, isIdentifier, parseListUrl } from "./google-drive.js";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const $ = (id) => document.getElementById(id);
const config = window.todoConfig;
const page = new URL(location.href);
const sharedId = page.searchParams.get("liste");
const sharedKey = page.searchParams.get("cle");
let shared = isIdentifier(sharedId)
  ? { id: sharedId, resourceKey: isIdentifier(sharedKey) ? sharedKey : undefined }
  : null;
let tokenClient;
let store;
let file;
let busy = false;
let chooserReady = false;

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
  $("list-url").disabled = value;
  $("connect").disabled = value || !tokenClient || !chooserReady;
}

function showShareFallback(needed = false) {
  $("shared-drive").hidden = !needed;
  $("pick").hidden = !needed;
  if (needed) $("shared-drive").href = driveLink(shared);
}

function showFile(next) {
  file = next;
  $("workspace").hidden = !file;
  showShareFallback();
  render([]);
  if (!file) return;

  const { ownedByMe, capabilities = {} } = file;
  $("heading").textContent = file.name;
  $("add").hidden = !capabilities.canEdit;
  $("trash").hidden = !(ownedByMe && capabilities.canTrash);
  $("drive-link").href = driveLink(file);
  const shareUrl = new URL(location.pathname, location.origin);
  shareUrl.searchParams.set("liste", file.id);
  if (file.resourceKey) shareUrl.searchParams.set("cle", file.resourceKey);
  $("share-url").value = shareUrl;
}

function reset() {
  store = undefined;
  showFile(null);
  $("title").value = "";
  $("actions").hidden = true;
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
  const canEdit = file?.capabilities?.canEdit;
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

async function refresh(message) {
  render(await store.rows(file));
  status(message ?? (file.capabilities?.canEdit ? "Liste chargée." : "Liste ouverte en lecture seule."));
}

async function openFile(candidate, message) {
  const next = await store.open(candidate);
  const tasks = await store.rows(next);
  showFile(next);
  render(tasks);
  status(message ?? (next.capabilities?.canEdit ? "Liste chargée." : "Liste ouverte en lecture seule."));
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

function pickFile() {
  return new Promise((resolve) => {
    const picker = window.google.picker;
    const view = new picker.DocsView(picker.ViewId.SPREADSHEETS)
      .setMimeTypes(SHEET_MIME)
      .setMode(picker.DocsViewMode.LIST)
      .setFileIds(shared.id);
    const dialog = new picker.PickerBuilder()
      .addView(view)
      .setAppId(config.projectNumber)
      .setOAuthToken(store.token)
      .setDeveloperKey(config.apiKey)
      .setOrigin(location.origin)
      .setLocale("fr")
      .setCallback((data) => {
        if (data.action === picker.Action.CANCEL) resolve(null);
        if (data.action === picker.Action.PICKED) resolve(data.docs?.[0]);
      })
      .build();
    dialog.setVisible(true);
  });
}

$("pick").addEventListener("click", () => run(async () => {
  const selected = await pickFile();
  if (!selected) return;
  if (selected.id !== shared.id) {
    throw new Error("Le fichier sélectionné ne correspond pas à la liste attendue.");
  }
  const key = isIdentifier(selected.resourceKey) ? selected.resourceKey : shared.resourceKey;
  await openFile({ id: selected.id, resourceKey: key });
}));

$("trash").addEventListener("click", () => {
  if (!window.confirm("Mettre le fichier entier à la corbeille ? Le lien ne fonctionnera plus.")) return;
  run(async () => {
    await store.trash(file);
    shared = null;
    $("list-url").value = "";
    $("title").value = "";
    if (page.searchParams.get("liste") === file.id) {
      page.searchParams.delete("liste");
      page.searchParams.delete("cle");
      history.replaceState(null, "", page);
    }
    showFile(null);
    status("Liste mise à la corbeille de Google Drive.");
  });
});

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
$("copy").addEventListener("click", () => run(async () => {
  try {
    await navigator.clipboard.writeText($("share-url").value);
    status("Lien copié.");
  } catch {
    // La sélection doit être faite après la réactivation du champ.
    setBusy(false);
    $("share-url").select();
    status("Lien sélectionné. Copiez-le avec Ctrl+C ou ⌘C.");
  }
}));

$("disconnect").addEventListener("click", () => {
  reset();
  showError("");
  status("Vous êtes déconnecté du site.");
});

$("open-list").addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy || !tokenClient || !chooserReady) return;
  let candidate;
  try {
    candidate = parseListUrl($("list-url").value);
  } catch (error) {
    showError(error.message);
    $("list-url").focus();
    return;
  }
  if (candidate.id !== shared?.id) $("title").value = "";
  shared = candidate;
  if (store) {
    run(openRequestedList);
    return;
  }
  setBusy(true);
  showError("");
  status("En attente de l’autorisation Google…");
  try {
    tokenClient.requestAccessToken({ prompt: "select_account" });
  } catch {
    connectionError("Impossible d’ouvrir la fenêtre Google. Vérifiez que les pop-up sont autorisés.");
  }
});

function connectionError(message) {
  setBusy(false);
  status("Connexion Google requise.");
  showError(message);
}

async function openRequestedList() {
  showFile(null);
  status("Ouverture de la liste…");
  try {
    await openFile(shared);
  } catch (error) {
    if (![403, 404].includes(error.status)) {
      status("La liste n’a pas pu être ouverte.");
      throw error;
    }
    showShareFallback(true);
    status("Autorisez ce fichier dans Google Drive. S’il n’apparaît pas dans le sélecteur, ouvrez d’abord le lien ci-dessous avec le même compte et vérifiez vos droits.");
  }
}

async function authorized(response) {
  if (response.error || !response.access_token ||
      !window.google.accounts.oauth2.hasGrantedAllScopes(response, SCOPE)) {
    connectionError("L’accès aux fichiers utilisés par le site n’a pas été autorisé.");
    return;
  }
  setBusy(false);
  await run(async () => {
    store = new GoogleStore(response.access_token);
    $("actions").hidden = false;
    await openRequestedList();
  });
}

function initialize() {
  if (shared) {
    $("list-url").value = driveLink(shared);
  } else if (sharedId !== null) {
    showError("Le lien de partage est invalide.");
  }
  if (!config?.clientId || !config.apiKey || !/^\d+$/.test(config.projectNumber)) {
    status("Configuration Google manquante. Consultez le README pour activer la connexion.");
    return;
  }
  if (!window.google?.accounts?.oauth2 || !window.gapi) {
    status("Les services Google n’ont pas pu être chargés. Vérifiez votre connexion ou votre bloqueur, puis rechargez la page.");
    return;
  }
  try {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: config.clientId,
      scope: SCOPE,
      include_granted_scopes: false,
      callback: authorized,
      error_callback: () => connectionError("La fenêtre Google a été fermée ou bloquée. Réessayez."),
    });
    window.gapi.load("picker", {
      callback: () => {
        chooserReady = true;
        setBusy(false);
        status(shared ? "Ouvrez la liste et connectez-vous avec Google." : "Collez le lien d’une liste Google Sheets existante.");
      },
      onerror: () => status("Le sélecteur Google Drive n’a pas pu être chargé. Rechargez la page."),
      timeout: 10000,
      ontimeout: () => status("Le sélecteur Google Drive ne répond pas. Rechargez la page."),
    });
  } catch {
    status("Impossible d’initialiser la connexion Google. Vérifiez la configuration du site.");
  }
}

window.addEventListener("load", initialize, { once: true });
