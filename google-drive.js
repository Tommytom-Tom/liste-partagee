const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
export const JSON_MIME = "application/json";
const FIELDS = "id,name,mimeType,appProperties,trashed,ownedByMe,capabilities(canEdit)";
const LIST_VERSION = 1;
export const isIdentifier = (value) => typeof value === "string" && /^[\w-]{1,200}$/.test(value);

function url(base, path = "", params = {}) {
  const result = new URL(base + path);
  result.search = new URLSearchParams(params);
  return result;
}

function assertAppList(file) {
  if (!file?.ownedByMe || file.appProperties?.sharedTodo !== "v1" || file.mimeType !== JSON_MIME) {
    throw new Error("Seul le propriétaire peut utiliser cette liste dans l’application.");
  }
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
  return `${name.trim().replace(/\.json$/i, "")}.json`;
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
      response = await fetch(endpoint, { method, headers, body });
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
        q: `mimeType='${JSON_MIME}' and trashed=false and appProperties has { key='sharedTodo' and value='v1' }`,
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
    const trimmed = name.trim();
    const normalized = trimmed.replace(/\.json$/i, "");
    if (!normalized || normalized.length > 200) {
      throw new Error("Le nom de la liste doit contenir entre 1 et 200 caractères.");
    }
    const metadata = {
      name: fileName(trimmed),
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
    if (!isIdentifier(created.id)) throw new Error("Google a créé la liste sans fournir son identifiant.");
    return this.open(created);
  }

  async open(file) {
    const found = await this.request(url(DRIVE, `/files/${file.id}`, { fields: FIELDS }), { file });
    if (found.trashed || found.appProperties?.sharedTodo !== "v1") {
      throw new Error("Cette liste n’existe plus ou n’appartient pas à l’application.");
    }
    assertAppList(found);
    return found;
  }

  rename(file, name) {
    assertAppList(file);
    const trimmed = name.trim();
    const normalized = trimmed.replace(/\.json$/i, "");
    if (!normalized || normalized.length > 200) {
      throw new Error("Le nom de la liste doit contenir entre 1 et 200 caractères.");
    }
    return this.request(url(DRIVE, `/files/${file.id}`, { fields: FIELDS }), {
      method: "PATCH", data: { name: fileName(trimmed) },
    });
  }

  trash(file) {
    assertAppList(file);
    return this.request(url(DRIVE, `/files/${file.id}`, { fields: "id,trashed" }), {
      method: "PATCH", data: { trashed: true },
    });
  }

  async rows(file) {
    assertAppList(file);
    const data = validateList(await this.request(url(DRIVE, `/files/${file.id}`, { alt: "media" })));
    return data.tasks.map((task) => ({ ...task }));
  }

  async add(file, title) {
    assertAppList(file);
    if (typeof title !== "string" || !title.trim() || title.length > 200) {
      throw new Error("Le nom de la tâche doit contenir entre 1 et 200 caractères.");
    }
    const data = validateList(await this.request(url(DRIVE, `/files/${file.id}`, { alt: "media" })));
    data.tasks.push({ id: crypto.randomUUID(), title: title.trim(), done: false });
    return this.save(file, data);
  }

  async update(file, id, change, value) {
    assertAppList(file);
    const data = validateList(await this.request(url(DRIVE, `/files/${file.id}`, { alt: "media" })));
    const task = data.tasks.find((candidate) => candidate.id === id);
    if (!task) throw new Error("Cette tâche a déjà été supprimée. Actualisez la liste.");
    if (change === "title" && typeof value === "string" && value.trim() && value.length <= 200) {
      task.title = value.trim();
    }
    else if (change === "done" && typeof value === "boolean") task.done = value;
    else if (change === "remove") data.tasks = data.tasks.filter((candidate) => candidate.id !== id);
    else throw new Error("Modification de tâche invalide.");
    return this.save(file, data);
  }

  save(file, data) {
    assertAppList(file);
    validateList(data);
    return this.request(url(UPLOAD, `/files/${file.id}`, { uploadType: "media" }), {
      method: "PATCH",
      contentType: JSON_MIME,
      body: JSON.stringify(data, null, 2),
    });
  }
}
