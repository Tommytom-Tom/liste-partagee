const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const JSON_MIME = "application/json";
const FIELDS = "id,name,mimeType,appProperties,trashed,ownedByMe,capabilities(canEdit,canRename,canTrash)";
const LIST_VERSION = 1;
export const isIdentifier = (value) => typeof value === "string" && /^[\w-]{1,200}$/.test(value);

function url(base, path = "", params = {}) {
  const result = new URL(base + path);
  result.search = new URLSearchParams(params);
  return result;
}

function assertAppList(file) {
  if (!file?.ownedByMe || file.trashed || file.appProperties?.sharedTodo !== "v1" || file.mimeType !== JSON_MIME) {
    throw new Error("Seul le propriétaire peut utiliser cette liste dans l’application.");
  }
}

function filePath(id) {
  if (!isIdentifier(id)) throw new Error("Identifiant de liste Google Drive invalide.");
  return `/files/${id}`;
}

function assertCapability(file, capability) {
  assertAppList(file);
  if (!file.capabilities?.[capability]) {
    throw new Error("Vous n’avez pas les droits nécessaires pour modifier cette liste.");
  }
}

function normalizeTitle(value, label) {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title || title.length > 200) {
    throw new Error(`Le nom de ${label} doit contenir entre 1 et 200 caractères.`);
  }
  return title;
}

function validateList(data) {
  if (!data || data.version !== LIST_VERSION || !Array.isArray(data.tasks)) {
    throw new Error("Fichier JSON invalide : il doit contenir « version: 1 » et un tableau « tasks ».");
  }
  const ids = new Set();
  for (const task of data.tasks) {
    if (!task || !isIdentifier(task.id) || ids.has(task.id) ||
        typeof task.title !== "string" || !task.title.trim() || task.title.length > 200 ||
        typeof task.done !== "boolean") {
      throw new Error("Fichier JSON invalide : chaque tâche doit avoir un id unique, un titre et un état terminé.");
    }
    ids.add(task.id);
  }
  return data;
}

function fileName(name) {
  const base = typeof name === "string" ? name.trim().replace(/\.json$/i, "") : "";
  return `${normalizeTitle(base, "la liste")}.json`;
}

export function listName(file) {
  return file.name.replace(/\.json$/i, "");
}

export class GoogleStore {
  constructor(token) {
    this.token = token;
  }

  async request(endpoint, { method = "GET", data, body, contentType } = {}) {
    const headers = { Authorization: `Bearer ${this.token}` };
    if (data !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(data);
    } else if (contentType) {
      headers["Content-Type"] = contentType;
    }
    let response;
    try {
      response = await fetch(endpoint, { method, headers, body, cache: "no-store" });
    } catch (cause) {
      throw new Error("Impossible de joindre Google. Vérifiez votre connexion, puis actualisez la liste.", { cause });
    }
    if (!response.ok) {
      const message = {
        401: "Votre session Google a expiré. Reconnectez-vous pour continuer.",
        403: "Google refuse cette action. Vérifiez les droits sur le fichier et les règles de votre organisation.",
        404: "Google ne trouve pas ce fichier ou ne l’a pas autorisé pour le site.",
        429: "Google reçoit trop de requêtes. Réessayez dans quelques instants.",
      }[response.status] || `L’API Google a échoué (HTTP ${response.status}).`;
      throw Object.assign(new Error(message), { status: response.status });
    }
    return response.status === 204 ? null : response.json();
  }

  account() {
    return this.request(new URL("https://www.googleapis.com/oauth2/v3/userinfo"));
  }

  async lists() {
    const found = [];
    let pageToken;
    do {
      const params = {
        q: `'me' in owners and mimeType='${JSON_MIME}' and trashed=false and appProperties has { key='sharedTodo' and value='v1' }`,
        fields: `nextPageToken,files(${FIELDS})`,
        orderBy: "name",
        pageSize: "100",
      };
      if (pageToken) params.pageToken = pageToken;
      const page = await this.request(url(DRIVE, "/files", params));
      found.push(...(page.files ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return found;
  }

  async create(name) {
    const metadata = {
      name: fileName(name),
      mimeType: JSON_MIME,
      appProperties: { sharedTodo: "v1" },
    };
    const content = { version: LIST_VERSION, tasks: [] };
    const boundary = `todo-${crypto.randomUUID()}`;
    const multipart = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(metadata),
      `\r\n--${boundary}\r\nContent-Type: ${JSON_MIME}\r\n\r\n`,
      JSON.stringify(content, null, 2),
      `\r\n--${boundary}--`,
    ]);
    const created = await this.request(url(UPLOAD, "/files", {
      uploadType: "multipart",
      fields: FIELDS,
    }), { method: "POST", body: multipart, contentType: `multipart/related; boundary=${boundary}` });
    filePath(created?.id);
    assertAppList(created);
    return created;
  }

  async open(id) {
    const found = await this.request(url(DRIVE, filePath(id), { fields: FIELDS }));
    if (found?.trashed || found?.appProperties?.sharedTodo !== "v1") {
      throw new Error("Cette liste n’existe plus ou n’appartient pas à l’application.");
    }
    assertAppList(found);
    return found;
  }

  rename(file, name) {
    assertCapability(file, "canRename");
    return this.request(url(DRIVE, filePath(file.id), { fields: FIELDS }), {
      method: "PATCH", data: { name: fileName(name) },
    });
  }

  trash(file) {
    assertCapability(file, "canTrash");
    return this.request(url(DRIVE, filePath(file.id), { fields: "id,trashed" }), {
      method: "PATCH", data: { trashed: true },
    });
  }

  async #readList(file) {
    assertAppList(file);
    return validateList(await this.request(url(DRIVE, filePath(file.id), { alt: "media" })));
  }

  async rows(file) {
    return (await this.#readList(file)).tasks;
  }

  async add(file, title) {
    assertCapability(file, "canEdit");
    const name = normalizeTitle(title, "la tâche");
    const data = await this.#readList(file);
    data.tasks.push({ id: crypto.randomUUID(), title: name, done: false });
    return this.#save(file, data);
  }

  async update(file, id, change, value) {
    assertCapability(file, "canEdit");
    if (change === "title") value = normalizeTitle(value, "la tâche");
    else if (change !== "remove" && !(change === "done" && typeof value === "boolean")) {
      throw new Error("Modification de tâche invalide.");
    }

    const data = await this.#readList(file);
    const index = data.tasks.findIndex((task) => task.id === id);
    if (index === -1) throw new Error("Cette tâche a déjà été supprimée. Actualisez la liste.");
    if (change === "remove") data.tasks.splice(index, 1);
    else data.tasks[index][change] = value;
    return this.#save(file, data);
  }

  async #save(file, data) {
    validateList(data);
    await this.request(url(UPLOAD, filePath(file.id), { uploadType: "media", fields: "id" }), {
      method: "PATCH",
      contentType: JSON_MIME,
      body: JSON.stringify(data, null, 2),
    });
    return data.tasks;
  }
}
