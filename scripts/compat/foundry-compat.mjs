import {
  getFoundryGeneration,
  isV10Plus,
  isV11Plus,
  isV12Plus,
  isV13Plus,
  isV14Plus
} from "./version.mjs";

function getFoundryUtils() {
  return globalThis.foundry?.utils || {};
}

export {
  getFoundryGeneration,
  isV10Plus,
  isV11Plus,
  isV12Plus,
  isV13Plus,
  isV14Plus
};

export async function fromUuidCompat(uuid, relative = null) {
  const rawUuid = String(uuid ?? "").trim();
  if (!rawUuid) return null;

  if (typeof globalThis.fromUuid === "function") {
    try {
      return await globalThis.fromUuid(rawUuid, relative ?? undefined);
    } catch (_error) {
      // Fallback below.
    }
    try {
      return await globalThis.fromUuid(rawUuid);
    } catch (_error) {
      // Fallback below.
    }
  }

  if (typeof globalThis.fromUuidSync === "function") {
    try {
      return globalThis.fromUuidSync(rawUuid, relative ?? undefined);
    } catch (_error) {
      return null;
    }
  }

  return null;
}

export function getDocumentClassCompat(documentName) {
  const name = String(documentName ?? "").trim();
  if (!name) return null;

  if (typeof globalThis.getDocumentClass === "function") {
    try {
      return globalThis.getDocumentClass(name);
    } catch (_error) {
      // Fallback below.
    }
  }

  return globalThis.CONFIG?.[name]?.documentClass ?? null;
}

export function getDocumentSystemDataCompat(document) {
  if (!document) return {};
  if (document.system && typeof document.system === "object") return document.system;
  if (document.data?.data && typeof document.data.data === "object") return document.data.data;
  return {};
}

export function buildSystemDataUpdateCompat(systemPatch = {}) {
  const patch = (systemPatch && typeof systemPatch === "object") ? systemPatch : {};
  return isV10Plus() ? { system: patch } : { data: patch };
}

export async function updateDocumentCompat(document, updateData = {}, updateOptions = {}) {
  if (!document || typeof document.update !== "function") return null;
  return document.update(updateData, updateOptions);
}

export function emitSocketCompat(socketName, payload) {
  const name = String(socketName ?? "").trim();
  if (!name) return false;
  const socket = globalThis.game?.socket;
  if (!socket || typeof socket.emit !== "function") return false;
  try {
    socket.emit(name, payload);
    return true;
  } catch (_error) {
    return false;
  }
}

export function onSocketCompat(socketName, handler) {
  const name = String(socketName ?? "").trim();
  if (!name || typeof handler !== "function") return false;
  const socket = globalThis.game?.socket;
  if (!socket || typeof socket.on !== "function") return false;
  socket.on(name, handler);
  return true;
}

export function offSocketCompat(socketName, handler) {
  const name = String(socketName ?? "").trim();
  if (!name || typeof handler !== "function") return false;
  const socket = globalThis.game?.socket;
  if (!socket || typeof socket.off !== "function") return false;
  try {
    socket.off(name, handler);
    return true;
  } catch (_error) {
    return false;
  }
}

export async function enrichHtmlCompat(content, options = {}) {
  const htmlContent = String(content ?? "");
  const editor = globalThis.foundry?.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  if (editor && typeof editor.enrichHTML === "function") {
    return editor.enrichHTML(htmlContent, options);
  }
  if (editor && typeof editor.enrichHtml === "function") {
    return editor.enrichHtml(htmlContent, options);
  }
  return htmlContent;
}

export function getPropertyCompat(object, path, defaultValue = undefined) {
  const utils = getFoundryUtils();
  if (typeof utils.getProperty === "function") {
    const value = utils.getProperty(object, path);
    return value === undefined ? defaultValue : value;
  }
  return defaultValue;
}

export function setPropertyCompat(object, path, value) {
  const utils = getFoundryUtils();
  if (typeof utils.setProperty === "function") {
    utils.setProperty(object, path, value);
    return object;
  }
  return object;
}

export async function dispatchManageFilesCompat(payload) {
  const dispatch = globalThis.foundry?.helpers?.SocketInterface?.dispatch;
  if (typeof dispatch !== "function") return false;
  try {
    return await dispatch("manageFiles", payload);
  } catch (_error) {
    return false;
  }
}
