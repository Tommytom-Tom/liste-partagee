const DRIVE = "https://www.googleapis.com/drive/v3";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
export const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const FIELDS = "id,name,mimeType,appProperties,trashed,ownedByMe,resourceKey,capabilities(canEdit,canTrash)";
const TODO_HEADER = ["id", "tache", "terminee", "supprimee"];
export const isIdentifier = (value) => typeof value === "string" && /^[\w-]{1,200}$/.test(value);

function url(base, path = "", params = {}) {
  const result = new URL(base + path);
  result.search = new URLSearchParams(params);
  return result;
}

export function driveLink({ id, resourceKey }) {
  return url("https://docs.google.com/spreadsheets/d/", `${id}/edit`,
    resourceKey ? { resourcekey: resourceKey } : {});
}

export function parseListUrl(value) {
  const invalid = () => new Error("Collez un lien HTTPS valide vers un fichier Google Sheets ou Google Drive.");
  let link;
  try {
    link = new URL(value.trim());
  } catch {
    throw invalid();
  }
  if (link.protocol !== "https:" || link.username || link.password || link.port) throw invalid();
  let id;
  if (link.hostname === "docs.google.com") {
    id = link.pathname.match(/^\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?:\/(?:edit|view|preview))?\/?$/)?.[1];
  } else if (link.hostname === "drive.google.com") {
    id = link.pathname.match(/^\/file\/d\/([\w-]+)(?:\/(?:view|edit|preview))?\/?$/)?.[1];
    if (link.pathname === "/open") id = link.searchParams.get("id");
  }
  const resourceKey = link.searchParams.get("resourcekey") ?? undefined;
  if (!isIdentifier(id) || (resourceKey !== undefined && !isIdentifier(resourceKey))) throw invalid();
  return { id, resourceKey };
}

function valuesPath(file, range) {
  return `/${file.id}/values/${encodeURIComponent(file.legacy ? range : `TODO!${range}`)}`;
}

export class GoogleStore {
  constructor(token) {
    this.token = token;
  }

  async request(endpoint, { method = "GET", data, file } = {}) {
    const headers = { Authorization: `Bearer ${this.token}` };
    if (data !== undefined) headers["Content-Type"] = "application/json";
    if (file?.resourceKey) {
      headers["X-Goog-Drive-Resource-Keys"] = `${file.id}/${file.resourceKey}`;
    }
    let response;
    try {
      response = await fetch(endpoint, { method, headers, body: JSON.stringify(data) });
    } catch (cause) {
      throw new Error("Impossible de joindre Google. Vérifiez votre connexion, puis actualisez la liste.", { cause });
    }
    if (!response.ok) {
      const message = {
        401: "Votre session Google a expiré. Reconnectez-vous pour continuer.",
        403: "Google refuse cette action. Vérifiez les droits sur le fichier et les règles de votre organisation.",
        404: "Google ne trouve pas ce fichier ou ne l’a pas autorisé pour le site. Essayez de le sélectionner dans Google Drive.",
        429: "Google reçoit trop de requêtes. Réessayez dans quelques instants.",
      }[response.status] || `L’API Google a échoué (HTTP ${response.status}).`;
      throw Object.assign(new Error(message), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  }

  async open(file) {
    const found = await this.request(url(DRIVE, `/files/${file.id}`, { fields: FIELDS }), { file });
    if (found.trashed || found.mimeType !== SHEET_MIME) {
      throw new Error("Le lien doit pointer vers un fichier Google Sheets qui n’est pas dans la corbeille.");
    }
    return { ...found, resourceKey: found.resourceKey || file.resourceKey, legacy: found.appProperties?.sharedTodo === "v1" };
  }

  trash(file) {
    return this.request(url(DRIVE, `/files/${file.id}`, { fields: "id,trashed" }), {
      method: "PATCH", file, data: { trashed: true },
    });
  }

  async rows(file) {
    const endpoint = url(SHEETS, valuesPath(file, "A:D"), {
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    const formatMessage = "Préparez le fichier : l’onglet TODO doit avoir les en-têtes id, tache, terminee, supprimee en A1:D1.";
    const { values = [] } = await this.request(endpoint).catch((error) => {
      if (!file.legacy && error.status === 400) throw new Error(formatMessage, { cause: error });
      throw error;
    });
    if (!file.legacy && !TODO_HEADER.every((name, index) => values[0]?.[index] === name)) {
      throw new Error(formatMessage);
    }
    const offset = file.legacy ? 0 : 1;
    return values.slice(offset).flatMap(([id, title, done, removed], index) =>
      isIdentifier(id) && typeof title === "string" && removed !== true
        ? [{ id, title, done: done === true, row: index + offset + 1 }] : []);
  }

  add(file, title) {
    return this.request(url(SHEETS, `${valuesPath(file, "A:D")}:append`, {
      valueInputOption: "RAW", insertDataOption: "INSERT_ROWS",
    }), { method: "POST", data: { values: [[crypto.randomUUID(), title, false, false]] } });
  }

  async update(file, id, change, value) {
    const task = (await this.rows(file)).find((candidate) => candidate.id === id);
    if (!task) throw new Error("Cette tâche a déjà été supprimée. Actualisez la liste.");
    // Garder l’identifiant en colonne A évite de décaler les autres lignes.
    const target = {
      title: [`B${task.row}`, [value]],
      done: [`C${task.row}`, [value]],
      remove: [`B${task.row}:D${task.row}`, ["", false, true]],
    }[change];
    return this.request(url(SHEETS, valuesPath(file, target[0]), {
      valueInputOption: "RAW",
    }), { method: "PUT", data: { values: [target[1]] } });
  }
}
