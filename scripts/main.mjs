import { dispatchManageFilesCompat } from "./compat/foundry-compat.mjs";

const MODULE_ID = "bm-redimensionnement-token";
const SETTING_ENABLE_TOKEN_RESIZE = "enableTokenResize";
const TOKEN_RESIZE_OVERLAY_ID = "bjd-token-resize-overlay";
const TOKEN_RESIZE_STATE_FLAG = "tokenResizeState";
const TOKEN_RESIZE_RENDER_SIZE = 512;
const TOKEN_SCALE_MIN_ABS = 0.05;
const TOKEN_SCALE_MAX_ABS = 4;
const TOKEN_OFFSET_MIN = -2;
const TOKEN_OFFSET_MAX = 2;
const TOKEN_TEXTURE_FIT = "contain";
const TOKEN_MASK_INSET_RATIO = 0.04;
const TOKEN_RESIZE_LEGACY_EXPORT_ROOT = "modules/bloodman-modules-essentiels/images/token-resize";
const TOKEN_RESIZE_PREVIOUS_EXPORT_ROOT = `modules/${MODULE_ID}`;
const TOKEN_RESIZE_EXPORT_ROOT = "modules/bm-redimensionnement-token-resize";
const TOKEN_RESIZE_MIGRATION_EXPORT_ROOTS = Object.freeze(
  [TOKEN_RESIZE_LEGACY_EXPORT_ROOT, TOKEN_RESIZE_PREVIOUS_EXPORT_ROOT]
    .filter((value, index, array) => (
      array.findIndex(candidate => candidate.toLowerCase() === value.toLowerCase()) === index
    ))
);
const IMAGE_DISPLAY_RETRY_DELAYS = Object.freeze([0, 120, 260]);
const IMAGE_DISPLAY_CACHE_TTL_MS = 5 * 60 * 1000;
const IMAGE_DISPLAY_CACHE_MAX = 512;
const TOKEN_RESIZE_ACTOR_TYPES = new Set(["personnage", "personnage-non-joueur"]);
const DEFAULT_ACTOR_ICON_SRC = "icons/svg/mystery-man.svg";
const TOKEN_RESIZE_APPLY_WITH_PORTRAIT_FALLBACK = Object.freeze({ allowPortraitFallback: true });
const DISPLAYABLE_IMAGE_CACHE = new Map();
const TOKEN_RESIZE_PERSIST_IN_FLIGHT = new Map();
function t(key, fallback, data = null) {
  const localized = data
    ? game?.i18n?.format?.(key, data)
    : game?.i18n?.localize?.(key);
  if (localized && localized !== key) return localized;
  return fallback;
}

function escapeHtml(value) {
  const raw = String(value ?? "");
  if (foundry.utils?.escapeHTML) return foundry.utils.escapeHTML(raw);
  return raw.replace(/[&<>"']/g, chr => (
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;" }[chr] || chr)
  ));
}


function clampNumber(value, min, max) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return min;
  return Math.max(min, Math.min(max, numeric));
}

function normalizeTokenScale(value, fallback = 1) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  const sign = numeric < 0 ? -1 : 1;
  const absValue = clampNumber(Math.abs(numeric), TOKEN_SCALE_MIN_ABS, TOKEN_SCALE_MAX_ABS);
  return absValue * sign;
}

function normalizeTokenOffset(value, fallback = 0) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return clampNumber(numeric, TOKEN_OFFSET_MIN, TOKEN_OFFSET_MAX);
}

function pickFirstPositiveNumber(...values) {
  for (const value of values) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric;
  }
  return NaN;
}

function resolveGridPixelAspectRatio(options = {}) {
  const contextToken = resolveTokenDocumentLike(
    options?.tokenDoc
    || options?.token
    || options?.app?.token
    || null
  );
  const scene = options?.scene || contextToken?.parent || canvas?.scene || null;
  const sceneGrid = (scene?.grid && typeof scene.grid === "object") ? scene.grid : {};
  const canvasGrid = canvas?.grid || null;
  const gridObject = canvasGrid?.grid || canvasGrid || null;

  const gridWidth = pickFirstPositiveNumber(
    options?.gridWidth,
    options?.gridPixelWidth,
    sceneGrid?.sizeX,
    sceneGrid?.width,
    sceneGrid?.w,
    gridObject?.sizeX,
    gridObject?.width,
    gridObject?.w,
    canvasGrid?.sizeX,
    canvasGrid?.width,
    canvasGrid?.w
  );
  const gridHeight = pickFirstPositiveNumber(
    options?.gridHeight,
    options?.gridPixelHeight,
    sceneGrid?.sizeY,
    sceneGrid?.height,
    sceneGrid?.h,
    gridObject?.sizeY,
    gridObject?.height,
    gridObject?.h,
    canvasGrid?.sizeY,
    canvasGrid?.height,
    canvasGrid?.h
  );

  if (!(Number.isFinite(gridWidth) && Number.isFinite(gridHeight) && gridWidth > 0 && gridHeight > 0)) {
    return 1;
  }
  return clampNumber(gridWidth / gridHeight, 0.2, 5);
}

function buildGridCompensatedPresentationState(options = {}) {
  const aspect = resolveGridPixelAspectRatio(options);
  let scaleX = 1;
  let scaleY = 1;

  if (Number.isFinite(aspect) && aspect > 0) {
    if (aspect < 0.999) scaleY = aspect;
    else if (aspect > 1.001) scaleX = 1 / aspect;
  }

  return {
    scaleX: normalizeTokenScale(scaleX, 1),
    scaleY: normalizeTokenScale(scaleY, 1),
    offsetX: 0,
    offsetY: 0,
    fit: TOKEN_TEXTURE_FIT
  };
}

function getFilePickerImplementation() {
  const namespaced = foundry?.applications?.apps?.FilePicker?.implementation;
  if (typeof namespaced === "function") return namespaced;
  if (typeof globalThis.FilePicker === "function") return globalThis.FilePicker;
  return null;
}

function sanitizeFilenamePart(value, fallback = "item") {
  const raw = String(value || "").trim().toLowerCase();
  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-._]+|[-._]+$/g, "");
  return (normalized || fallback).slice(0, 48);
}

function remapLegacyTokenResizePath(path) {
  const normalized = String(path || "").trim();
  if (!normalized) return "";
  const match = normalized.match(/^([^?#]*)(.*)$/);
  const pathPart = String(match?.[1] || "");
  const suffixPart = String(match?.[2] || "");
  const pathLower = pathPart.toLowerCase();

  for (const legacyRoot of TOKEN_RESIZE_MIGRATION_EXPORT_ROOTS) {
    const legacyLower = legacyRoot.toLowerCase();
    if (pathLower === legacyLower) return `${TOKEN_RESIZE_EXPORT_ROOT}${suffixPart}`;
    if (pathLower.startsWith(`${legacyLower}/`)) {
      return `${TOKEN_RESIZE_EXPORT_ROOT}${pathPart.slice(legacyRoot.length)}${suffixPart}`;
    }
  }
  return normalized;
}

function normalizeFoundryFilePath(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "");
  return remapLegacyTokenResizePath(normalized);
}

function isImageFilePathLike(path) {
  const candidate = normalizeFoundryFilePath(path);
  if (!candidate) return false;
  return /\.(png|jpe?g|webp|gif|bmp|avif|svg)(?:[?#].*)?$/i.test(candidate);
}

function stripPathQueryAndHash(path) {
  const candidate = normalizeFoundryFilePath(path);
  if (!candidate) return "";
  return candidate.split(/[?#]/, 1)[0];
}

function appendCacheBuster(path) {
  const cleanPath = stripPathQueryAndHash(path);
  if (!cleanPath) return "";
  if (cleanPath.startsWith("data:")) return cleanPath;
  const sep = cleanPath.includes("?") ? "&" : "?";
  return `${cleanPath}${sep}v=${Date.now()}`;
}

async function resolveDisplayableCacheBustedSource(path, retryDelays = [0, 120]) {
  const cleanPath = stripPathQueryAndHash(path);
  if (!cleanPath) return "";
  const cacheBusted = appendCacheBuster(cleanPath);
  if (!cacheBusted || cacheBusted === cleanPath) return cleanPath;
  if (await canDisplayImageSourceWithRetry(cacheBusted, retryDelays)) return cacheBusted;
  return cleanPath;
}

async function canDisplayImageSource(src) {
  const candidate = String(src || "").trim();
  if (!candidate) return false;
  return new Promise(resolve => {
    const img = new Image();
    const done = ok => {
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = candidate;
  });
}

function pruneDisplayableImageCache(now = Date.now()) {
  for (const [src, timestamp] of DISPLAYABLE_IMAGE_CACHE.entries()) {
    if (!Number.isFinite(timestamp) || (now - timestamp) > IMAGE_DISPLAY_CACHE_TTL_MS) {
      DISPLAYABLE_IMAGE_CACHE.delete(src);
    }
  }
  if (DISPLAYABLE_IMAGE_CACHE.size <= IMAGE_DISPLAY_CACHE_MAX) return;
  const overflow = DISPLAYABLE_IMAGE_CACHE.size - IMAGE_DISPLAY_CACHE_MAX;
  const oldest = Array.from(DISPLAYABLE_IMAGE_CACHE.entries())
    .sort((a, b) => a[1] - b[1])
    .slice(0, overflow);
  for (const [src] of oldest) DISPLAYABLE_IMAGE_CACHE.delete(src);
}

function rememberDisplayableImageSource(src) {
  const candidate = String(src || "").trim();
  if (!candidate) return;
  DISPLAYABLE_IMAGE_CACHE.set(candidate, Date.now());
  if (DISPLAYABLE_IMAGE_CACHE.size > IMAGE_DISPLAY_CACHE_MAX) pruneDisplayableImageCache();
}

function isDisplayableImageSourceCached(src) {
  const candidate = String(src || "").trim();
  if (!candidate) return false;
  pruneDisplayableImageCache();
  const timestamp = DISPLAYABLE_IMAGE_CACHE.get(candidate);
  if (!Number.isFinite(timestamp)) return false;
  if ((Date.now() - timestamp) > IMAGE_DISPLAY_CACHE_TTL_MS) {
    DISPLAYABLE_IMAGE_CACHE.delete(candidate);
    return false;
  }
  return true;
}

function waitMs(delayMs) {
  const timeout = Math.max(0, Math.floor(Number(delayMs) || 0));
  return new Promise(resolve => setTimeout(resolve, timeout));
}

async function canDisplayImageSourceWithRetry(src, retryDelays = IMAGE_DISPLAY_RETRY_DELAYS) {
  const candidate = String(src || "").trim();
  if (!candidate) return false;
  if (isDisplayableImageSourceCached(candidate)) return true;
  for (const delay of retryDelays) {
    if (delay > 0) await waitMs(delay);
    if (await canDisplayImageSource(candidate)) {
      rememberDisplayableImageSource(candidate);
      return true;
    }
  }
  return false;
}

async function runMutedNotifications(task) {
  if (typeof task !== "function") return null;
  const notifications = ui?.notifications;
  if (!notifications) return task();

  const methods = ["info", "warn", "error"];
  const original = new Map();
  for (const method of methods) {
    if (typeof notifications[method] === "function") {
      original.set(method, notifications[method]);
      notifications[method] = () => null;
    }
  }

  try {
    return await task();
  } finally {
    for (const [method, fn] of original.entries()) {
      notifications[method] = fn;
    }
  }
}

async function browseDataPath(path) {
  const target = normalizeFoundryFilePath(path);
  if (!target) return null;
  const filePickerClass = getFilePickerImplementation();
  if (!filePickerClass || typeof filePickerClass.browse !== "function") return null;

  try {
    return await runMutedNotifications(async () => (
      filePickerClass.browse("data", target).catch(() => null)
    ));
  } catch (_error) {
    return null;
  }
}

async function deleteDataPath(path, options = {}) {
  const target = normalizeFoundryFilePath(path);
  if (!target) return false;
  const recursive = options?.recursive === true;
  const filePickerClass = getFilePickerImplementation();
  const legacyFilePickerClass = filePickerClass ? null : globalThis.FilePicker;

  const attempts = [];
  const pushDeleteAttempts = pickerClass => {
    if (!pickerClass || typeof pickerClass.delete !== "function") return;
    attempts.push(() => pickerClass.delete("data", target, { recursive, notify: false }));
    attempts.push(() => pickerClass.delete("data", target, { recursive }));
    attempts.push(() => pickerClass.delete("data", target));
  };
  pushDeleteAttempts(filePickerClass);
  if (legacyFilePickerClass !== filePickerClass) pushDeleteAttempts(legacyFilePickerClass);

  const socketPayloads = [
    { action: "delete", storage: "data", target, recursive },
    { action: "delete", storage: "data", path: target, recursive },
    { action: "delete", source: "data", target, recursive },
    { action: "delete", source: "data", path: target, recursive }
  ];
  for (const payload of socketPayloads) {
    attempts.push(() => dispatchManageFilesCompat(payload));
  }

  for (const attempt of attempts) {
    try {
      const result = await runMutedNotifications(async () => Promise.resolve(attempt()));
      if (result !== false) return true;
    } catch (_error) {
      // try next strategy
    }
  }
  return false;
}

function buildTokenResizeActorDirectory(actor, state = {}, options = {}) {
  const worldId = sanitizeFilenamePart(game.world?.id || "world", "world");
  const storageKey = resolveTokenResizeStorageKey(actor, state, options);
  if (!storageKey) return "";
  return `${TOKEN_RESIZE_EXPORT_ROOT}/${worldId}/${storageKey}`;
}

async function deleteTokenResizeAssetsForActor(actor, options = {}) {
  if (!actor) return false;
  const actorId = String(options?.actorId || actor?.id || "").trim();
  const actorStateRaw = actor?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  const actorState = (actorStateRaw && typeof actorStateRaw === "object") ? actorStateRaw : {};
  if (!isTokenResizeActor(actor) && !actorState?.tokenSrc && !actorState?.tokenPath) return false;

  const directory = buildTokenResizeActorDirectory(actor, actorState, { ...options, actorId });
  if (!directory) return false;

  const filePaths = new Set();
  const browseResult = await browseDataPath(directory);
  for (const filePath of browseResult?.files || []) {
    const normalized = normalizeFoundryFilePath(filePath);
    if (normalized) filePaths.add(normalized);
  }

  const flaggedPath = stripPathQueryAndHash(actorState?.tokenPath || actorState?.tokenSrc || "");
  if (flaggedPath) filePaths.add(flaggedPath);

  const expectedOutput = buildTokenResizeExportPath(
    actor,
    actorState,
    { ...options, actorId, storageKey: actorState?.storageKey || "" },
    inferTokenTextureOutputFormat(actorState?.src || actor?.img || "")
  );
  if (expectedOutput?.directory && expectedOutput?.filename) {
    filePaths.add(normalizeFoundryFilePath(`${expectedOutput.directory}/${expectedOutput.filename}`));
  }

  let removedAny = false;
  for (const filePath of filePaths) {
    if (!filePath || !isImageFilePathLike(filePath)) continue;
    if (!(filePath.startsWith(`${directory}/`) || filePath === normalizeFoundryFilePath(`${directory}/${expectedOutput?.filename || ""}`))) {
      continue;
    }
    const removed = await deleteDataPath(filePath);
    removedAny = removedAny || removed;
  }

  const removedDirectory = await deleteDataPath(directory, { recursive: true });
  return Boolean(removedAny || removedDirectory);
}

async function dataUrlToBlob(dataUrl) {
  const raw = String(dataUrl || "").trim();
  if (!raw.startsWith("data:")) return null;

  try {
    const response = await fetch(raw);
    const blob = await response.blob();
    if (blob && Number(blob.size) > 0) return blob;
  } catch (_error) {
    // fallback below
  }

  const splitIndex = raw.indexOf(",");
  if (splitIndex <= 0) return null;
  const header = raw.slice(0, splitIndex);
  const payload = raw.slice(splitIndex + 1);
  const mimeMatch = header.match(/^data:([^;]+)/i);
  const mimeType = String(mimeMatch?.[1] || "image/png").trim().toLowerCase();
  const isBase64 = /;base64/i.test(header);
  if (!isBase64) return null;

  try {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mimeType });
  } catch (_error) {
    return null;
  }
}

function inferTokenTextureOutputFormat(sourceSrc) {
  void sourceSrc;
  return { mimeType: "image/png", extension: "png", quality: 1 };
}

function resolveWorldActorStorageIdentity(actor, options = {}) {
  const actorIdCandidates = [
    options?.actorId,
    actor?.id,
    actor?.token?.actorId,
    actor?.parent?.id
  ];
  for (const candidate of actorIdCandidates) {
    const id = String(candidate || "").trim();
    if (!id) continue;
    const worldActor = game.actors?.get?.(id);
    if (worldActor?.id) return worldActor;
  }

  const actorUuid = String(options?.actorUuid || actor?.uuid || "").trim();
  if (actorUuid.startsWith("Actor.")) {
    const actorId = actorUuid.split(".")[1];
    const worldActor = game.actors?.get?.(actorId);
    if (worldActor?.id) return worldActor;
  }

  return null;
}

function resolveTokenResizeStorageKey(actor, state = {}, options = {}) {
  const providedKey = String(
    state?.storageKey
    || options?.storageKey
    || ""
  ).trim();
  if (providedKey) return sanitizeFilenamePart(providedKey, "actor");

  const worldActor = resolveWorldActorStorageIdentity(actor, options);
  if (worldActor?.id) return sanitizeFilenamePart(worldActor.id, "actor");

  const explicitActorId = String(options?.actorId || "").trim();
  if (explicitActorId) return sanitizeFilenamePart(explicitActorId, "actor");
  return "";
}

function buildTokenResizeExportPath(actor, state, options = {}, format = {}) {
  const worldId = sanitizeFilenamePart(game.world?.id || "world", "world");
  const storageKey = resolveTokenResizeStorageKey(actor, state, options);
  if (!storageKey) return null;
  const worldActor = resolveWorldActorStorageIdentity(actor, options);
  const actorName = sanitizeFilenamePart(
    worldActor?.name
    || actor?.name
    || actor?.prototypeToken?.name
    || "token",
    "token"
  );
  const extension = String(format?.extension || "png").trim().toLowerCase() || "png";
  const directory = `${TOKEN_RESIZE_EXPORT_ROOT}/${worldId}/${storageKey}`;
  const filename = `${actorName}.${extension}`;
  return { directory, filename };
}

async function ensureDirectoryPath(filePickerClass, source, directory) {
  const segments = String(directory || "").split("/").map(part => part.trim()).filter(Boolean);
  if (!segments.length) return;
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    try {
      await filePickerClass.createDirectory(source, current);
    } catch (error) {
      const message = String(error?.message || error || "").toLowerCase();
      const alreadyExists = message.includes("exists")
        || message.includes("already")
        || message.includes("eexist")
        || message.includes("deja");
      if (!alreadyExists) throw error;
    }
  }
}

function buildTokenResizePersistLockKey(actor, state, options = {}, format = {}) {
  const output = buildTokenResizeExportPath(actor, state, options, format);
  if (!output?.directory || !output?.filename) return "";
  const source = stripPathQueryAndHash(state?.src || "");
  return JSON.stringify({
    path: `${output.directory}/${output.filename}`,
    source,
    scaleX: Number(state?.scaleX ?? 1),
    scaleY: Number(state?.scaleY ?? 1),
    offsetX: Number(state?.offsetX ?? 0),
    offsetY: Number(state?.offsetY ?? 0),
    fit: String(state?.fit || TOKEN_TEXTURE_FIT),
    storageKey: String(state?.storageKey || options?.storageKey || ""),
    ext: String(format?.extension || "png").toLowerCase()
  });
}

async function persistTokenTextureDataUrlDedup(dataUrl, actor, state, options = {}, format = {}) {
  const lockKey = buildTokenResizePersistLockKey(actor, state, options, format);
  if (!lockKey) {
    return persistTokenTextureDataUrl(dataUrl, actor, state, options, format);
  }
  const existing = TOKEN_RESIZE_PERSIST_IN_FLIGHT.get(lockKey);
  if (existing) return existing;

  let tracked = null;
  tracked = Promise.resolve(persistTokenTextureDataUrl(dataUrl, actor, state, options, format))
    .finally(() => {
      if (TOKEN_RESIZE_PERSIST_IN_FLIGHT.get(lockKey) === tracked) {
        TOKEN_RESIZE_PERSIST_IN_FLIGHT.delete(lockKey);
      }
    });
  TOKEN_RESIZE_PERSIST_IN_FLIGHT.set(lockKey, tracked);
  return tracked;
}

async function persistTokenTextureDataUrl(dataUrl, actor, state, options = {}, format = {}) {
  const sourceData = String(dataUrl || "").trim();
  if (!sourceData.startsWith("data:image/")) return stripPathQueryAndHash(sourceData);

  const filePickerClass = getFilePickerImplementation();
  if (!filePickerClass || typeof filePickerClass.upload !== "function") return "";

  try {
    const blob = await dataUrlToBlob(sourceData);
    if (!(blob && Number(blob.size) > 0)) return "";

    const output = buildTokenResizeExportPath(actor, state, options, format);
    if (!output?.directory || !output?.filename) {
      return "";
    }
    await ensureDirectoryPath(filePickerClass, "data", output.directory);

    const mimeType = String(format?.mimeType || blob.type || "image/png").trim().toLowerCase();
    const file = new File([blob], output.filename, { type: mimeType });
    const uploadBody = { overwrite: true };
    let uploadResult = await runMutedNotifications(async () => (
      filePickerClass
        .upload("data", output.directory, file, uploadBody, { notify: false })
        .catch(() => null)
    ));
    if (!uploadResult) {
      uploadResult = await runMutedNotifications(async () => (
        filePickerClass.upload("data", output.directory, file, uploadBody).catch(() => null)
      ));
    }
    if (!uploadResult) {
      uploadResult = await runMutedNotifications(async () => (
        filePickerClass.upload("data", output.directory, file, {}).catch(() => null)
      ));
    }
    if (!uploadResult) {
      return "";
    }

    const uploadedPathRaw = normalizeFoundryFilePath(
      uploadResult?.path
      || uploadResult?.files?.[0]
      || uploadResult?.uploaded
      || ""
    );
    const expectedPath = normalizeFoundryFilePath(`${output.directory}/${output.filename}`);
    const uploadedPath = stripPathQueryAndHash(uploadedPathRaw);
    const candidates = [
      uploadedPath,
      isImageFilePathLike(uploadedPath) ? "" : normalizeFoundryFilePath(`${uploadedPath}/${output.filename}`),
      expectedPath
    ].filter(Boolean);
    for (const candidate of candidates) {
      if (isImageFilePathLike(candidate)) return stripPathQueryAndHash(candidate);
    }
    return expectedPath;
  } catch (error) {
    console.warn(`[${MODULE_ID}] failed to persist generated token texture`, error);
  }
  return "";
}

function isTokenResizeEnabled() {
  return Boolean(game.settings?.get?.(MODULE_ID, SETTING_ENABLE_TOKEN_RESIZE));
}

function isTokenResizeActor(actor) {
  const actorType = String(actor?.type || "").trim();
  return TOKEN_RESIZE_ACTOR_TYPES.has(actorType);
}

function getTokenResizeFlagCarrier(actor) {
  if (!actor) return null;
  if (actor.isToken && actor.token) return actor.token;
  return actor;
}

function resolveTokenDocumentFromContext(actor, options = {}) {
  const explicitToken = resolveTokenDocumentLike(
    options?.tokenDoc
    || options?.token
    || options?.app?.token
    || options?.app?.object
    || null
  );
  if (explicitToken?.documentName === "Token" && typeof explicitToken.update === "function") return explicitToken;

  const actorToken = resolveTokenDocumentLike(actor?.token || null);
  if (actorToken?.documentName === "Token" && typeof actorToken.update === "function") return actorToken;

  const actorUuid = String(options?.actorUuid || actor?.uuid || "").trim();
  const uuidMatch = actorUuid.match(/Scene\.([^.]+)\.Token\.([^.]+)/i);
  const tokenId = String(
    options?.tokenId
    || actor?.token?.id
    || actor?.parent?.id
    || uuidMatch?.[2]
    || ""
  ).trim();
  const preferredSceneId = String(
    options?.sceneId
    || actor?.token?.parent?.id
    || actor?.parent?.parent?.id
    || uuidMatch?.[1]
    || ""
  ).trim();

  if (tokenId) {
    const scenesToCheck = [];
    if (preferredSceneId) {
      const preferredScene = game.scenes?.get?.(preferredSceneId);
      if (preferredScene) scenesToCheck.push(preferredScene);
    }
    if (canvas?.scene && !scenesToCheck.includes(canvas.scene)) scenesToCheck.push(canvas.scene);

    for (const scene of scenesToCheck) {
      const byGet = resolveTokenDocumentLike(scene?.tokens?.get?.(tokenId) || null);
      if (byGet?.documentName === "Token" && typeof byGet.update === "function") return byGet;

      const byIter = getSceneTokenDocuments(scene).find(tokenDoc => (
        String(tokenDoc?.id || tokenDoc?._id || "").trim() === tokenId
      ));
      const byIterDoc = resolveTokenDocumentLike(byIter || null);
      if (byIterDoc?.documentName === "Token" && typeof byIterDoc.update === "function") return byIterDoc;
    }
  }

  const actorId = String(
    options?.actorId
    || actor?.token?.actorId
    || actor?.id
    || ""
  ).trim();
  if (!actorId || !canvas?.tokens?.placeables?.length) return null;

  const controlled = canvas.tokens.placeables.find(token => (
    token?.controlled === true
    && String(token?.document?.actorId || "").trim() === actorId
  ));
  if (controlled?.document?.documentName === "Token" && typeof controlled.document.update === "function") {
    return controlled.document;
  }

  const firstMatch = canvas.tokens.placeables.find(token => (
    String(token?.document?.actorId || "").trim() === actorId
  ));
  if (firstMatch?.document?.documentName === "Token" && typeof firstMatch.document.update === "function") {
    return firstMatch.document;
  }
  return null;
}

function sanitizeTokenResizeFlagState(rawState = {}, options = {}) {
  const fallbackSrc = String(options.fallbackSrc || "").trim() || DEFAULT_ACTOR_ICON_SRC;
  const sourceSrc = String(rawState?.src || "").trim() || fallbackSrc;
  const scaleX = normalizeTokenScale(rawState?.scaleX, 1);
  const scaleYFallback = rawState?.scaleY != null ? rawState.scaleY : scaleX;
  const scaleY = normalizeTokenScale(scaleYFallback, scaleX);
  const offsetX = normalizeTokenOffset(rawState?.offsetX, 0);
  const offsetY = normalizeTokenOffset(rawState?.offsetY, 0);
  const lockScale = rawState?.lockScale !== false;
  const storageKeyRaw = String(rawState?.storageKey || options?.storageKey || "").trim();
  const storageKey = storageKeyRaw ? sanitizeFilenamePart(storageKeyRaw, "actor") : "";

  return {
    src: sourceSrc,
    scaleX,
    scaleY,
    offsetX,
    offsetY,
    fit: TOKEN_TEXTURE_FIT,
    lockScale,
    storageKey
  };
}

function buildPrototypeTokenTextureUpdateData(tokenSrc, fit = TOKEN_TEXTURE_FIT) {
  const source = String(tokenSrc || "").trim();
  if (!source) return null;
  return {
    "prototypeToken.texture.src": source,
    "prototypeToken.texture.scaleX": 1,
    "prototypeToken.texture.scaleY": 1,
    "prototypeToken.texture.offsetX": 0,
    "prototypeToken.texture.offsetY": 0,
    "prototypeToken.texture.fit": String(fit || TOKEN_TEXTURE_FIT).trim() || TOKEN_TEXTURE_FIT
  };
}

function buildTokenTextureUpdateData(tokenSrc, fit = TOKEN_TEXTURE_FIT, flagState = null, presentationState = null) {
  const source = String(tokenSrc || "").trim();
  if (!source) return null;
  const fallbackFit = String(fit || TOKEN_TEXTURE_FIT).trim() || TOKEN_TEXTURE_FIT;
  const targetScaleX = normalizeTokenScale(presentationState?.scaleX, 1);
  const targetScaleY = normalizeTokenScale(presentationState?.scaleY, 1);
  const targetOffsetX = normalizeTokenOffset(presentationState?.offsetX, 0);
  const targetOffsetY = normalizeTokenOffset(presentationState?.offsetY, 0);
  const targetFit = String(presentationState?.fit || fallbackFit).trim() || fallbackFit;
  const updateData = {
    "texture.src": source,
    "texture.scaleX": targetScaleX,
    "texture.scaleY": targetScaleY,
    "texture.offsetX": targetOffsetX,
    "texture.offsetY": targetOffsetY,
    "texture.fit": targetFit
  };
  if (flagState && typeof flagState === "object") {
    updateData[`flags.${MODULE_ID}.${TOKEN_RESIZE_STATE_FLAG}`] = flagState;
  }
  return updateData;
}

function refreshPlacedTokenAfterTextureUpdate(tokenDoc) {
  const tokenObject = tokenDoc?.object || null;
  if (!tokenObject || tokenObject.destroyed) return;
  try {
    tokenObject.renderFlags?.set?.({ redraw: true, refresh: true });
  } catch (_error) {
    // Best-effort visual refresh only.
  }
  try {
    tokenObject.refresh?.();
  } catch (_error) {
    // Token document updates are still authoritative even if the canvas refresh fails.
  }
}

function getStoredTokenResizeState(actor, options = {}) {
  const contextToken = resolveTokenDocumentFromContext(actor, options);
  const actorId = String(
    options?.actorId
    || contextToken?.actorId
    || actor?.token?.actorId
    || actor?.id
    || ""
  ).trim();
  const worldActor = actorId ? game.actors?.get?.(actorId) : null;
  const actorFlag = worldActor?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  if (actorFlag && typeof actorFlag === "object") return actorFlag;

  const carrier = getTokenResizeFlagCarrier(actor);
  const directFlag = carrier?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  if (directFlag && typeof directFlag === "object") return directFlag;

  const contextFlag = contextToken?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  if (contextFlag && typeof contextFlag === "object") return contextFlag;
  return null;
}

function getActorTokenTextureState(actor, options = {}) {
  const contextToken = resolveTokenDocumentFromContext(actor, options);
  const tokenData = contextToken || (actor?.isToken ? (actor.token || actor) : actor);
  const texturePath = contextToken ? "texture" : (actor?.isToken ? "texture" : "prototypeToken.texture");
  const storedState = getStoredTokenResizeState(actor, options);
  const preferredSrc = String(options.preferredSrc || "").trim();
  const actorId = String(
    options?.actorId
    || contextToken?.actorId
    || actor?.token?.actorId
    || actor?.id
    || ""
  ).trim();
  const worldActor = actorId ? game.actors?.get?.(actorId) : null;
  const actorSrc = String(worldActor?.img || actor?.img || "").trim();
  const tokenSrc = String(foundry.utils.getProperty(tokenData, `${texturePath}.src`) || "").trim();
  const fallbackSrc = actorSrc || preferredSrc || DEFAULT_ACTOR_ICON_SRC;
  const resolvedStorageKey = resolveTokenResizeStorageKey(actor, storedState || {}, options);
  const normalizedStoredState = sanitizeTokenResizeFlagState(storedState || {}, {
    fallbackSrc,
    storageKey: resolvedStorageKey
  });
  const sourceSrc = actorSrc || preferredSrc || normalizedStoredState.src || tokenSrc || fallbackSrc;

  return sanitizeTokenResizeFlagState(
    {
      ...normalizedStoredState,
      src: sourceSrc
    },
    {
      fallbackSrc: sourceSrc,
      storageKey: normalizedStoredState.storageKey || resolvedStorageKey
    }
  );
}

function clearTokenResizeOverlay() {
  document.getElementById(TOKEN_RESIZE_OVERLAY_ID)?.remove();
}

function resolveTokenDocumentLike(tokenLike) {
  return tokenLike?.document || tokenLike || null;
}

function updateTokenResizePreview(rootEl, state, options = {}) {
  const root = rootEl;
  if (!root) return;
  const previewImg = root.querySelector(".bjd-token-resize-preview-image");
  if (!previewImg) return;

  const normalizedScaleX = normalizeTokenScale(state.scaleX, 1);
  const normalizedScaleY = normalizeTokenScale(state.scaleY, 1);
  const normalizedOffsetX = normalizeTokenOffset(state.offsetX, 0);
  const normalizedOffsetY = normalizeTokenOffset(state.offsetY, 0);

  state.scaleX = normalizedScaleX;
  state.scaleY = normalizedScaleY;
  state.offsetX = normalizedOffsetX;
  state.offsetY = normalizedOffsetY;

  previewImg.style.transform = `translate(calc(-50% + ${normalizedOffsetX * 50}%), calc(-50% + ${normalizedOffsetY * 50}%)) scale(${normalizedScaleX}, ${normalizedScaleY})`;

  if (options.syncInputs !== true) return;
  const fields = ["scaleX", "scaleY", "offsetX", "offsetY"];
  for (const field of fields) {
    const value = Number(state[field]);
    for (const input of root.querySelectorAll(`[data-field="${field}"]`)) {
      if (input.type === "range") {
        input.value = String(value);
      } else {
        input.value = String(Number(value.toFixed(3)));
      }
    }
  }
}

async function loadImageElement(src) {
  const source = String(src || "").trim();
  if (!source) throw new Error("Missing image source.");
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      resolve(img);
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      reject(new Error(`Unable to load image source: ${source}`));
    };
    img.src = source;
  });
}

async function buildTokenTextureSourceFromResizeState(state, options = {}) {
  const sourceSrc = String(state?.src || "").trim();
  if (!sourceSrc) return DEFAULT_ACTOR_ICON_SRC;

  let image;
  try {
    image = await loadImageElement(sourceSrc);
  } catch (_error) {
    return sourceSrc;
  }

  const imageWidth = Number(image.naturalWidth || image.width || 0);
  const imageHeight = Number(image.naturalHeight || image.height || 0);
  if (!(Number.isFinite(imageWidth) && Number.isFinite(imageHeight) && imageWidth > 0 && imageHeight > 0)) {
    return sourceSrc;
  }

  const outputSize = Math.max(256, Math.floor(Number(options.outputSize) || TOKEN_RESIZE_RENDER_SIZE));
  const canvasEl = document.createElement("canvas");
  canvasEl.width = outputSize;
  canvasEl.height = outputSize;
  const context = canvasEl.getContext("2d");
  if (!context) return sourceSrc;

  const scaleX = normalizeTokenScale(state?.scaleX, 1);
  const scaleY = normalizeTokenScale(state?.scaleY, 1);
  const offsetX = normalizeTokenOffset(state?.offsetX, 0);
  const offsetY = normalizeTokenOffset(state?.offsetY, 0);

  const ratio = imageWidth / imageHeight;
  let baseWidth = outputSize;
  let baseHeight = outputSize;
  if (ratio >= 1) {
    baseHeight = outputSize / ratio;
  } else {
    baseWidth = outputSize * ratio;
  }

  const drawWidth = baseWidth * Math.abs(scaleX);
  const drawHeight = baseHeight * Math.abs(scaleY);
  const centerX = (outputSize / 2) + (offsetX * (outputSize / 2));
  const centerY = (outputSize / 2) + (offsetY * (outputSize / 2));
  const flipX = scaleX < 0 ? -1 : 1;
  const flipY = scaleY < 0 ? -1 : 1;
  const circleRadius = outputSize * Math.max(0.1, (0.5 - TOKEN_MASK_INSET_RATIO));

  context.clearRect(0, 0, outputSize, outputSize);
  context.save();
  context.beginPath();
  context.arc(outputSize / 2, outputSize / 2, circleRadius, 0, Math.PI * 2);
  context.closePath();
  context.clip();
  context.translate(centerX, centerY);
  context.scale(flipX, flipY);
  context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();

  const requestedMime = String(options.outputMime || "image/png").trim().toLowerCase();
  const outputMime = requestedMime === "image/jpeg" ? "image/jpeg" : "image/png";
  const quality = Number.isFinite(Number(options.outputQuality))
    ? clampNumber(Number(options.outputQuality), 0.1, 1)
    : (outputMime === "image/jpeg" ? 0.92 : 1);
  try {
    return canvasEl.toDataURL(outputMime, quality);
  } catch (_error) {
    return sourceSrc;
  }
}

async function saveActorTokenTextureState(actor, state, options = {}) {
  if (!actor) return false;
  try {
    const contextToken = resolveTokenDocumentFromContext(actor, options);
    const actorId = String(
      options?.actorId
      || contextToken?.actorId
      || actor?.token?.actorId
      || actor?.id
      || ""
    ).trim();
    const worldActor = actorId ? game.actors?.get?.(actorId) : null;
    const actorUpdateTarget = worldActor?.update ? worldActor : actor;

    const portraitSrc = String(worldActor?.img || actor?.img || "").trim();
    const sourceSrc = String(state?.src || "").trim() || portraitSrc || DEFAULT_ACTOR_ICON_SRC;
    const rawStorageKey = resolveTokenResizeStorageKey(actorUpdateTarget || actor, state, {
      ...options,
      actorId
    });
    if (!rawStorageKey) return false;

    const normalizedState = sanitizeTokenResizeFlagState(
      {
        ...state,
        src: sourceSrc,
        storageKey: rawStorageKey
      },
      { fallbackSrc: sourceSrc, storageKey: rawStorageKey }
    );

    const outputFormat = inferTokenTextureOutputFormat(normalizedState.src);
    const tokenTextureData = await buildTokenTextureSourceFromResizeState(normalizedState, {
      outputMime: outputFormat.mimeType,
      outputQuality: outputFormat.quality
    });
    let tokenPath = await persistTokenTextureDataUrlDedup(
      tokenTextureData,
      actorUpdateTarget || actor,
      normalizedState,
      {
        ...options,
        storageKey: normalizedState.storageKey
      },
      outputFormat
    );
    tokenPath = stripPathQueryAndHash(tokenPath);
    if (tokenPath) {
      const isDisplayable = isImageFilePathLike(tokenPath)
        && await canDisplayImageSourceWithRetry(tokenPath, [0, 180, 420]);
      if (!isDisplayable) tokenPath = "";
    }

    const resolvedTokenPath = tokenPath || normalizedState.src;
    const tokenDisplaySrc = await resolveDisplayableCacheBustedSource(resolvedTokenPath) || resolvedTokenPath;
    const flagState = {
      src: normalizedState.src,
      tokenSrc: stripPathQueryAndHash(resolvedTokenPath),
      tokenPath: tokenPath,
      scaleX: normalizedState.scaleX,
      scaleY: normalizedState.scaleY,
      offsetX: normalizedState.offsetX,
      offsetY: normalizedState.offsetY,
      lockScale: normalizedState.lockScale,
      storageKey: normalizedState.storageKey
    };

    if (!actorUpdateTarget?.update) return false;
    const prototypeTextureUpdate = buildPrototypeTokenTextureUpdateData(tokenDisplaySrc, TOKEN_TEXTURE_FIT);
    await actorUpdateTarget.update(
      {
        ...(prototypeTextureUpdate || {}),
        [`flags.${MODULE_ID}.${TOKEN_RESIZE_STATE_FLAG}`]: flagState
      },
      {
        bloodmanSkipPrototypeImageSync: true,
        bloodmanSkipSceneTokenImageSync: true
      }
    );

    const contextTokenId = String(contextToken?.id || "").trim();
    const tokensToUpdate = new Map();
    if (contextToken?.update && contextTokenId) tokensToUpdate.set(contextTokenId, contextToken);

    for (const tokenDoc of getSceneTokenDocuments(canvas?.scene || null)) {
      const tokenDocId = String(tokenDoc?.id || tokenDoc?._id || "").trim();
      const tokenActorId = String(tokenDoc?.actorId || tokenDoc?.actor?.id || "").trim();
      if (!(actorId && tokenActorId === actorId) && !(contextTokenId && tokenDocId === contextTokenId)) continue;
      if (tokenDocId) tokensToUpdate.set(tokenDocId, tokenDoc);
    }

    for (const tokenDoc of tokensToUpdate.values()) {
      const defaultPresentation = buildGridCompensatedPresentationState({ ...options, tokenDoc });
      const tokenUpdateData = buildTokenTextureUpdateData(
        tokenDisplaySrc,
        TOKEN_TEXTURE_FIT,
        flagState,
        defaultPresentation
      );
      if (!tokenUpdateData) continue;
      const updatedTokenDoc = await tokenDoc.update(
        tokenUpdateData,
        { bloodmanSkipActorImageSync: true }
      ).catch(error => {
        console.warn(`[${MODULE_ID}] token resize update failed for scene token ${tokenDoc?.id || "unknown"}`, error);
        return null;
      });
      if (updatedTokenDoc) refreshPlacedTokenAfterTextureUpdate(tokenDoc);
    }

    refreshTokenResizeDisplays(actorUpdateTarget);
    return true;
  } catch (error) {
    console.error(`[${MODULE_ID}] failed to save token resizing`, error);
    return false;
  }
}

function openTokenResizeModal(actor, options = {}) {
  if (!actor) return;
  clearTokenResizeOverlay();

  const textureState = getActorTokenTextureState(actor, options);
  const state = {
    src: textureState.src,
    scaleX: textureState.scaleX,
    scaleY: textureState.scaleY,
    offsetX: textureState.offsetX,
    offsetY: textureState.offsetY,
    fit: textureState.fit,
    lockScale: textureState.lockScale !== false,
    storageKey: textureState.storageKey || resolveTokenResizeStorageKey(actor, textureState, options)
  };

  const actorName = String(actor.name || actor.prototypeToken?.name || "Acteur").trim() || "Acteur";
  const escapedActorName = escapeHtml(actorName);
  const escapedSrc = escapeHtml(state.src);

  const overlay = document.createElement("div");
  overlay.id = TOKEN_RESIZE_OVERLAY_ID;
  overlay.innerHTML = `
    <div class="bjd-token-resize-backdrop" data-action="close"></div>
    <section class="bjd-token-resize-dialog" role="dialog" aria-modal="true" aria-label="${t("BJD.TokenResize.Title", "Redimensionnement de token")}">
      <header class="bjd-token-resize-header">
        <div class="bjd-token-resize-title-wrap">
          <h2>${t("BJD.TokenResize.Title", "Redimensionnement de token")}</h2>
          <p>${escapedActorName}</p>
        </div>
        <div class="bjd-token-resize-header-actions">
          <button type="button" class="bjd-token-resize-close" data-action="close" aria-label="${t("BJD.TokenResize.Close", "Fermer")}">x</button>
        </div>
      </header>
      <div class="bjd-token-resize-body">
        <div class="bjd-token-resize-preview-wrap">
          <div class="bjd-token-resize-preview-mask">
            <img class="bjd-token-resize-preview-image" src="${escapedSrc}" alt="${escapedActorName}" draggable="false" />
            <div class="bjd-token-resize-preview-ring" aria-hidden="true"></div>
          </div>
          <p class="bjd-token-resize-help">${t("BJD.TokenResize.DragHint", "Glisser l'image source; le cercle indique la zone visible du token.")}</p>
        </div>
        <div class="bjd-token-resize-controls">
          <label class="bjd-token-resize-control">
            <span>${t("BJD.TokenResize.ScaleX", "Echelle X")}</span>
            <input type="range" min="-4" max="4" step="0.01" data-field="scaleX" />
            <input type="number" min="-4" max="4" step="0.01" data-field="scaleX" />
          </label>
          <label class="bjd-token-resize-control">
            <span>${t("BJD.TokenResize.ScaleY", "Echelle Y")}</span>
            <input type="range" min="-4" max="4" step="0.01" data-field="scaleY" />
            <input type="number" min="-4" max="4" step="0.01" data-field="scaleY" />
          </label>
          <label class="bjd-token-resize-control">
            <span>${t("BJD.TokenResize.OffsetX", "Decalage X")}</span>
            <input type="range" min="-2" max="2" step="0.01" data-field="offsetX" />
            <input type="number" min="-2" max="2" step="0.01" data-field="offsetX" />
          </label>
          <label class="bjd-token-resize-control">
            <span>${t("BJD.TokenResize.OffsetY", "Decalage Y")}</span>
            <input type="range" min="-2" max="2" step="0.01" data-field="offsetY" />
            <input type="number" min="-2" max="2" step="0.01" data-field="offsetY" />
          </label>
          <label class="bjd-token-resize-lock">
            <input type="checkbox" data-action="lock-scale" ${state.lockScale ? "checked" : ""} />
            <span>${t("BJD.TokenResize.LockScale", "Lier X et Y")}</span>
          </label>
        </div>
      </div>
      <footer class="bjd-token-resize-footer">
        <button type="button" class="bjd-btn" data-action="reset">${t("BJD.TokenResize.Reset", "Reinitialiser")}</button>
        <div class="bjd-token-resize-footer-right">
          <button type="button" class="bjd-btn" data-action="close">${t("BJD.TokenResize.Cancel", "Annuler")}</button>
          <button type="button" class="bjd-btn bjd-btn-primary" data-action="save">${t("BJD.TokenResize.Apply", "Appliquer")}</button>
        </div>
      </footer>
    </section>
  `;
  document.body.appendChild(overlay);

  const onClose = () => {
    if (previewFrameId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(previewFrameId);
      previewFrameId = null;
    }
    document.removeEventListener("keydown", onKeyDown);
    clearTokenResizeOverlay();
  };

  const onKeyDown = ev => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    onClose();
  };
  document.addEventListener("keydown", onKeyDown);

  overlay.querySelectorAll("[data-action='close']").forEach(button => {
    button.addEventListener("click", onClose);
  });

  let previewFrameId = null;
  let previewSyncInputsPending = false;
  let saveInFlight = false;
  const runPreviewRefresh = (syncInputs = false) => {
    updateTokenResizePreview(overlay, state, { syncInputs });
  };
  const schedulePreviewRefresh = (syncInputs = false) => {
    previewSyncInputsPending = previewSyncInputsPending || Boolean(syncInputs);
    if (previewFrameId !== null) return;
    const scheduleFrame = (typeof requestAnimationFrame === "function")
      ? requestAnimationFrame
      : (callback => window.setTimeout(callback, 16));
    previewFrameId = scheduleFrame(() => {
      previewFrameId = null;
      const shouldSyncInputs = previewSyncInputsPending;
      previewSyncInputsPending = false;
      runPreviewRefresh(shouldSyncInputs);
    });
  };
  runPreviewRefresh(true);

  const bindFieldInputs = (field, normalize, onUpdate = null) => {
    const controls = overlay.querySelectorAll(`[data-field="${field}"]`);
    controls.forEach(control => {
      control.addEventListener("input", () => {
        const value = normalize(control.value, state[field]);
        if (typeof onUpdate === "function") onUpdate(value);
        else state[field] = value;
        schedulePreviewRefresh(true);
      });
      control.addEventListener("change", () => {
        const value = normalize(control.value, state[field]);
        if (typeof onUpdate === "function") onUpdate(value);
        else state[field] = value;
        schedulePreviewRefresh(true);
      });
    });
  };

  bindFieldInputs("scaleX", normalizeTokenScale, value => {
    state.scaleX = value;
    if (state.lockScale) state.scaleY = value;
  });
  bindFieldInputs("scaleY", normalizeTokenScale, value => {
    state.scaleY = value;
    if (state.lockScale) state.scaleX = value;
  });
  bindFieldInputs("offsetX", normalizeTokenOffset);
  bindFieldInputs("offsetY", normalizeTokenOffset);

  const lockScaleInput = overlay.querySelector("[data-action='lock-scale']");
  lockScaleInput?.addEventListener("change", () => {
    state.lockScale = Boolean(lockScaleInput.checked);
    if (!state.lockScale) return;
    state.scaleY = state.scaleX;
    schedulePreviewRefresh(true);
  });

  const previewMask = overlay.querySelector(".bjd-token-resize-preview-mask");
  let dragState = null;
  previewMask?.addEventListener("pointerdown", ev => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    dragState = {
      pointerId: ev.pointerId,
      startX: ev.clientX,
      startY: ev.clientY,
      baseOffsetX: state.offsetX,
      baseOffsetY: state.offsetY
    };
    previewMask.classList.add("is-dragging");
    previewMask.setPointerCapture?.(ev.pointerId);
  });
  previewMask?.addEventListener("pointermove", ev => {
    if (!dragState || dragState.pointerId !== ev.pointerId) return;
    ev.preventDefault();
    const rect = previewMask.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const deltaX = ((ev.clientX - dragState.startX) / rect.width) * 2;
    const deltaY = ((ev.clientY - dragState.startY) / rect.height) * 2;
    state.offsetX = normalizeTokenOffset(dragState.baseOffsetX + deltaX, state.offsetX);
    state.offsetY = normalizeTokenOffset(dragState.baseOffsetY + deltaY, state.offsetY);
    schedulePreviewRefresh(true);
  });
  const stopDragging = ev => {
    if (!dragState || dragState.pointerId !== ev.pointerId) return;
    dragState = null;
    previewMask.classList.remove("is-dragging");
    if (previewMask.hasPointerCapture?.(ev.pointerId)) {
      previewMask.releasePointerCapture(ev.pointerId);
    }
  };
  previewMask?.addEventListener("pointerup", stopDragging);
  previewMask?.addEventListener("pointercancel", stopDragging);

  const resetButton = overlay.querySelector("[data-action='reset']");
  resetButton?.addEventListener("click", () => {
    state.scaleX = 1;
    state.scaleY = 1;
    state.offsetX = 0;
    state.offsetY = 0;
    schedulePreviewRefresh(true);
  });

  const saveButton = overlay.querySelector("[data-action='save']");
  saveButton?.addEventListener("click", async () => {
    if (saveInFlight) return;
    saveInFlight = true;
    saveButton.disabled = true;
    try {
      const saved = await saveActorTokenTextureState(actor, state, options);
      if (!saved) return;
      onClose();
    } finally {
      saveInFlight = false;
      if (saveButton?.isConnected) saveButton.disabled = false;
    }
  });
}

function bindTokenResizeToActorSheet(app, html) {
  const actor = app?.actor;
  if (!isTokenResizeActor(actor)) return;
  const portraitImages = findActorSheetTokenResizePortraits(html);
  if (!portraitImages.length) return;
  const contextToken = resolveTokenDocumentFromContext(actor, { app });
  const actorUuid = String(actor?.uuid || "").trim();
  const uuidMatch = actorUuid.match(/Scene\.([^.]+)\.Token\.([^.]+)/i);
  const contextTokenId = String(contextToken?.id || actor?.token?.id || actor?.parent?.id || uuidMatch?.[2] || "").trim();
  const contextSceneId = String(contextToken?.parent?.id || actor?.token?.parent?.id || actor?.parent?.parent?.id || uuidMatch?.[1] || "").trim();
  const contextActorId = String(contextToken?.actorId || actor?.token?.actorId || actor?.id || "").trim();

  for (const element of portraitImages) {
    if (!element) continue;
    const portraitHost = element.parentElement;
    if (!portraitHost) continue;
    portraitHost.classList.add("bjd-token-resize-host");
    let openButton = portraitHost.querySelector(".bjd-token-resize-open");

    if (!isTokenResizeEnabled()) {
      openButton?.remove();
      continue;
    }

    if (!openButton) {
      openButton = document.createElement("button");
      openButton.type = "button";
      openButton.className = "bjd-token-resize-open";
      openButton.textContent = t("BJD.TokenResize.OpenEditor", "Token");
      portraitHost.appendChild(openButton);
    }

    if (typeof openButton.__bjdTokenResizeClickHandler === "function") {
      openButton.removeEventListener("click", openButton.__bjdTokenResizeClickHandler);
    }

    const clickHandler = ev => {
      ev.preventDefault();
      ev.stopPropagation();
      openTokenResizeModal(actor, {
        app,
        tokenDoc: contextToken,
        actorId: contextActorId,
        tokenId: contextTokenId,
        sceneId: contextSceneId,
        actorUuid
      });
    };
    openButton.__bjdTokenResizeClickHandler = clickHandler;
    openButton.addEventListener("click", clickHandler);
  }
}

function findActorSheetTokenResizePortraits(html) {
  const selector = "img.portrait[data-edit='img']";
  const ElementCtor = globalThis.Element;
  const DocumentFragmentCtor = globalThis.DocumentFragment;
  const isQueryableRoot = value => (
    (ElementCtor && value instanceof ElementCtor)
    || (DocumentFragmentCtor && value instanceof DocumentFragmentCtor)
  );
  const jqueryResult = html?.find?.(selector);
  if (jqueryResult?.length) {
    if (typeof jqueryResult.toArray === "function") return jqueryResult.toArray();
    return Array.from(jqueryResult).filter(element => ElementCtor && element instanceof ElementCtor);
  }

  const candidates = [];
  if (isQueryableRoot(html)) candidates.push(html);
  if (isQueryableRoot(html?.[0])) candidates.push(html[0]);
  if (isQueryableRoot(html?.element)) candidates.push(html.element);

  const seen = new Set();
  const portraits = [];
  for (const root of candidates) {
    if (!root || seen.has(root)) continue;
    seen.add(root);
    if (ElementCtor && root instanceof ElementCtor && root.matches(selector)) portraits.push(root);
    portraits.push(...root.querySelectorAll(selector));
  }
  return portraits;
}

function refreshOpenActorSheetsForTokenResize() {
  for (const app of Object.values(ui.windows || {})) {
    const actor = app?.actor;
    if (!isTokenResizeActor(actor)) continue;
    app.render(false);
  }
}

function refreshTokenResizeDisplays(actor) {
  refreshOpenActorSheetsForTokenResize();
  actor?.sheet?.render?.(false);
}

async function runTokenResizeTaskPool(items, worker, concurrency = 4) {
  const queue = Array.isArray(items) ? items : [];
  if (!queue.length || typeof worker !== "function") return;

  const limit = Math.max(1, Math.floor(Number(concurrency) || 1));
  let index = 0;
  const runNext = async () => {
    while (index < queue.length) {
      const currentIndex = index;
      index += 1;
      await worker(queue[currentIndex], currentIndex);
    }
  };

  const runnerCount = Math.min(limit, queue.length);
  const runners = Array.from({ length: runnerCount }, () => runNext());
  await Promise.all(runners);
}

function getSceneTokenDocuments(scene) {
  const collection = scene?.tokens;
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection?.contents)) return collection.contents;
  try {
    return Array.from(collection);
  } catch (_error) {
    return [];
  }
}

function readTokenTextureState(tokenDocument) {
  const currentSrc = String(foundry.utils.getProperty(tokenDocument, "texture.src") || tokenDocument?.img || "").trim();
  return {
    src: currentSrc,
    srcBase: stripPathQueryAndHash(currentSrc),
    scaleX: normalizeTokenScale(foundry.utils.getProperty(tokenDocument, "texture.scaleX"), 1),
    scaleY: normalizeTokenScale(foundry.utils.getProperty(tokenDocument, "texture.scaleY"), 1),
    offsetX: normalizeTokenOffset(foundry.utils.getProperty(tokenDocument, "texture.offsetX"), 0),
    offsetY: normalizeTokenOffset(foundry.utils.getProperty(tokenDocument, "texture.offsetY"), 0),
    fit: String(foundry.utils.getProperty(tokenDocument, "texture.fit") || "").trim() || TOKEN_TEXTURE_FIT
  };
}

function hasCustomTokenTexturePresentation(state, epsilon = 0.0001) {
  if (!state || typeof state !== "object") return false;
  return Math.abs(Number(state.scaleX || 1) - 1) > epsilon
    || Math.abs(Number(state.scaleY || 1) - 1) > epsilon
    || Math.abs(Number(state.offsetX || 0)) > epsilon
    || Math.abs(Number(state.offsetY || 0)) > epsilon
    || String(state.fit || "").trim() !== TOKEN_TEXTURE_FIT;
}

async function applyStoredTokenResizeToTokenDocument(tokenDoc, options = {}) {
  const tokenDocument = resolveTokenDocumentLike(tokenDoc);
  if (!(tokenDocument?.documentName === "Token" && typeof tokenDocument.update === "function")) return false;
  if (typeof tokenDocument.canUserModify === "function" && !tokenDocument.canUserModify(game.user, "update")) {
    return false;
  }
  const existingTextureState = readTokenTextureState(tokenDocument);

  const tokenActorId = String(tokenDocument?.actorId || tokenDocument?.actor?.id || "").trim();
  const worldActor = tokenActorId ? game.actors?.get?.(tokenActorId) : null;
  const actor = worldActor || tokenDocument?.actor || null;
  const actorUpdateTarget = worldActor?.update ? worldActor : actor;

  const actorFlag = actor?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  const tokenFlag = tokenDocument?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  const hasResizeFlag = (actorFlag && typeof actorFlag === "object")
    || (tokenFlag && typeof tokenFlag === "object");
  if (!hasResizeFlag && !isTokenResizeActor(actor)) return false;

  const rawState = (actorFlag && typeof actorFlag === "object")
    ? { ...actorFlag }
    : ((tokenFlag && typeof tokenFlag === "object") ? { ...tokenFlag } : null);
  const hasStoredTokenState = Boolean(rawState?.src || rawState?.tokenSrc || rawState?.tokenPath);
  if (!hasStoredTokenState) {
    if (options?.allowPortraitFallback !== true) return false;
    const fallbackPortraitSrc = stripPathQueryAndHash(actor?.img || worldActor?.img || "");
    const isFallbackPortraitImage = Boolean(
      fallbackPortraitSrc
      && (isImageFilePathLike(fallbackPortraitSrc) || fallbackPortraitSrc.startsWith("data:image/"))
    );
    if (!isFallbackPortraitImage) return false;

    const epsilon = 0.0001;
    if (hasCustomTokenTexturePresentation(existingTextureState, epsilon)) return false;
    const needsFallbackUpdate = existingTextureState.srcBase !== fallbackPortraitSrc;
    if (!needsFallbackUpdate) return false;

    const fallbackUpdate = buildTokenTextureUpdateData(
      await resolveDisplayableCacheBustedSource(fallbackPortraitSrc) || fallbackPortraitSrc,
      TOKEN_TEXTURE_FIT,
      null,
      buildGridCompensatedPresentationState({ ...options, tokenDoc: tokenDocument })
    );
    if (!fallbackUpdate) return false;
    const updatedFallbackDoc = await tokenDocument.update(
      fallbackUpdate,
      { bloodmanSkipActorImageSync: true }
    ).catch(() => null);
    if (updatedFallbackDoc) refreshPlacedTokenAfterTextureUpdate(tokenDocument);
    return Boolean(updatedFallbackDoc);
  }

  const sourceFallback = String(rawState?.src || actor?.img || DEFAULT_ACTOR_ICON_SRC).trim() || DEFAULT_ACTOR_ICON_SRC;
  const resolvedStorageKey = resolveTokenResizeStorageKey(actor, rawState, options);
  let desiredState = sanitizeTokenResizeFlagState(
    {
      ...rawState,
      storageKey: rawState?.storageKey || resolvedStorageKey
    },
    {
      fallbackSrc: sourceFallback,
      storageKey: rawState?.storageKey || resolvedStorageKey
    }
  );
  let tokenPath = stripPathQueryAndHash(rawState?.tokenPath || rawState?.tokenSrc || "");
  if (tokenPath) {
    const tokenPathDisplayable = isImageFilePathLike(tokenPath)
      && await canDisplayImageSourceWithRetry(tokenPath, [0, 180, 420]);
    if (!tokenPathDisplayable) tokenPath = "";
  }

  if (!tokenPath && desiredState.src) {
    const outputFormat = inferTokenTextureOutputFormat(desiredState.src);
    const persistOptions = {
      ...options,
      storageKey: desiredState.storageKey
    };
    const tokenTextureData = await buildTokenTextureSourceFromResizeState(desiredState, {
      outputMime: outputFormat.mimeType,
      outputQuality: outputFormat.quality
    });
    tokenPath = await persistTokenTextureDataUrlDedup(
      tokenTextureData,
      actorUpdateTarget || actor,
      desiredState,
      persistOptions,
      outputFormat
    );
    tokenPath = stripPathQueryAndHash(tokenPath);
    if (tokenPath) {
      const tokenPathDisplayable = isImageFilePathLike(tokenPath)
        && await canDisplayImageSourceWithRetry(tokenPath, [0, 180, 420]);
      if (!tokenPathDisplayable) tokenPath = "";
    }

    const nextState = {
      ...desiredState,
      tokenSrc: tokenPath || desiredState.src,
      tokenPath: tokenPath || ""
    };
    const nextTokenDisplaySrc = await resolveDisplayableCacheBustedSource(nextState.tokenSrc) || nextState.tokenSrc;
    const prototypeTextureUpdate = buildPrototypeTokenTextureUpdateData(nextTokenDisplaySrc);

    const canUpdateActor = typeof actorUpdateTarget?.canUserModify === "function"
      ? actorUpdateTarget.canUserModify(game.user, "update")
      : Boolean(actorUpdateTarget?.update);
    if (canUpdateActor && actorUpdateTarget?.update) {
      await actorUpdateTarget.update(
        {
          ...(prototypeTextureUpdate || {}),
          [`flags.${MODULE_ID}.${TOKEN_RESIZE_STATE_FLAG}`]: nextState
        },
        {
          bloodmanSkipPrototypeImageSync: true,
          bloodmanSkipSceneTokenImageSync: true
        }
      ).catch(() => null);
    }

    desiredState = sanitizeTokenResizeFlagState(nextState, {
      fallbackSrc: sourceFallback,
      storageKey: nextState.storageKey
    });
  }

  const persistedTokenPath = stripPathQueryAndHash(tokenPath || desiredState.tokenPath || desiredState.tokenSrc || "");
  let desiredSrc = stripPathQueryAndHash(persistedTokenPath) || String(desiredState.src || sourceFallback).trim();
  if (!desiredSrc) return false;
  if (persistedTokenPath && !(await canDisplayImageSourceWithRetry(persistedTokenPath, [0, 180, 420]))) {
    const fallbackSource = String(desiredState.src || sourceFallback).trim();
    desiredSrc = (fallbackSource && await canDisplayImageSourceWithRetry(fallbackSource, [0]))
      ? fallbackSource
      : stripPathQueryAndHash(foundry.utils.getProperty(tokenDocument, "texture.src") || tokenDocument?.img || "");
  }
  if (!desiredSrc) return false;

  const current = readTokenTextureState(tokenDocument);
  const desiredSrcBase = stripPathQueryAndHash(desiredSrc);

  const epsilon = 0.0001;
  const preserveCurrentPresentation = hasCustomTokenTexturePresentation(current, epsilon);
  const defaultPresentation = buildGridCompensatedPresentationState({ ...options, tokenDoc: tokenDocument });
  const desiredScaleX = preserveCurrentPresentation ? normalizeTokenScale(current.scaleX, 1) : defaultPresentation.scaleX;
  const desiredScaleY = preserveCurrentPresentation ? normalizeTokenScale(current.scaleY, 1) : defaultPresentation.scaleY;
  const desiredOffsetX = preserveCurrentPresentation ? normalizeTokenOffset(current.offsetX, 0) : defaultPresentation.offsetX;
  const desiredOffsetY = preserveCurrentPresentation ? normalizeTokenOffset(current.offsetY, 0) : defaultPresentation.offsetY;
  const desiredFit = preserveCurrentPresentation
    ? (String(current.fit || TOKEN_TEXTURE_FIT).trim() || TOKEN_TEXTURE_FIT)
    : (String(defaultPresentation.fit || TOKEN_TEXTURE_FIT).trim() || TOKEN_TEXTURE_FIT);
  const needsUpdate = current.srcBase !== desiredSrcBase
    || Math.abs(current.scaleX - desiredScaleX) > epsilon
    || Math.abs(current.scaleY - desiredScaleY) > epsilon
    || Math.abs(current.offsetX - desiredOffsetX) > epsilon
    || Math.abs(current.offsetY - desiredOffsetY) > epsilon
    || current.fit !== desiredFit;
  if (!needsUpdate) return false;

  const nextFlagState = {
    src: desiredState.src,
    tokenSrc: persistedTokenPath || desiredState.src,
    tokenPath: persistedTokenPath || "",
    scaleX: desiredState.scaleX,
    scaleY: desiredState.scaleY,
    offsetX: desiredState.offsetX,
    offsetY: desiredState.offsetY,
    lockScale: desiredState.lockScale,
    storageKey: desiredState.storageKey
  };
  const desiredSrcLooksImage = isImageFilePathLike(desiredSrcBase) || desiredSrcBase.startsWith("data:image/");
  if (!desiredSrcLooksImage) return false;
  const updateSrc = await resolveDisplayableCacheBustedSource(desiredSrcBase) || desiredSrcBase;
  const presentationState = preserveCurrentPresentation ? current : defaultPresentation;
  const updateData = buildTokenTextureUpdateData(updateSrc, desiredFit, nextFlagState, presentationState);
  if (!updateData) return false;

  const updatedDoc = await tokenDocument.update(
    updateData,
    {
      bloodmanSkipActorImageSync: true
    }
  ).catch(() => null);
  if (updatedDoc) refreshPlacedTokenAfterTextureUpdate(tokenDocument);
  return Boolean(updatedDoc);
}


function registerModuleSettings() {
  game.settings.register(MODULE_ID, SETTING_ENABLE_TOKEN_RESIZE, {
    name: t("BJD.Settings.TokenResize.Name", "Redimensionnement de token"),
    hint: t(
      "BJD.Settings.TokenResize.Hint",
      "Le portrait conserve le Finder natif. Utilisez le bouton Token sur la fiche pour cadrer et generer le PNG de token."
    ),
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      clearTokenResizeOverlay();
      refreshOpenActorSheetsForTokenResize();
    }
  });
}

Hooks.once("init", () => {
  registerModuleSettings();

  const api = {
    openTokenResizeModal,
    applyStoredTokenResizeToTokenDocument
  };

  const module = game.modules?.get?.(MODULE_ID);
  if (module) module.api = api;
});

Hooks.on("renderActorSheet", (app, html) => {
  bindTokenResizeToActorSheet(app, html);
});

Hooks.on("renderApplicationV2", (app, element) => {
  bindTokenResizeToActorSheet(app, element);
});

Hooks.on("canvasReady", async () => {
  if (!isTokenResizeEnabled()) return;
  if (!game.user?.isGM) return;
  const tokens = canvas?.tokens?.placeables || [];
  await runTokenResizeTaskPool(tokens, async token => {
    try {
      await applyStoredTokenResizeToTokenDocument(token?.document || token, TOKEN_RESIZE_APPLY_WITH_PORTRAIT_FALLBACK);
    } catch (error) {
      console.warn(`[${MODULE_ID}] failed to apply stored token resize on canvasReady`, error);
    }
  }, 4);
});

Hooks.on("preCreateToken", (tokenDoc, _data, options, userId) => {
  if (!isTokenResizeEnabled()) return;
  const currentUserId = String(game.user?.id || "").trim();
  const creatingUserId = String(userId || "").trim();
  if (currentUserId && creatingUserId && currentUserId !== creatingUserId) return;

  const tokenDocument = resolveTokenDocumentLike(tokenDoc);
  const tokenActorId = String(tokenDocument?.actorId || tokenDocument?.actor?.id || "").trim();
  const actor = tokenActorId ? (game.actors?.get?.(tokenActorId) || tokenDocument?.actor || null) : (tokenDocument?.actor || null);
  if (!actor) return;

  const actorFlag = actor?.getFlag?.(MODULE_ID, TOKEN_RESIZE_STATE_FLAG);
  const actorHasStoredToken = Boolean(actorFlag && typeof actorFlag === "object" && (actorFlag.src || actorFlag.tokenSrc || actorFlag.tokenPath));
  const current = readTokenTextureState(tokenDocument);
  const preserveCurrentPresentation = hasCustomTokenTexturePresentation(current);
  if (preserveCurrentPresentation && !actorHasStoredToken) return;
  const desiredBaseSrc = stripPathQueryAndHash(
    actorHasStoredToken
      ? (actorFlag?.tokenPath || actorFlag?.tokenSrc || actorFlag?.src || actor?.img || "")
      : (actor?.img || actor?.prototypeToken?.texture?.src || actor?.prototypeToken?.img || "")
  );
  if (!desiredBaseSrc) return;
  const isDesiredImage = isImageFilePathLike(desiredBaseSrc) || desiredBaseSrc.startsWith("data:image/");
  if (!isDesiredImage) return;

  const desiredDisplaySrc = desiredBaseSrc;
  const preFlagState = actorHasStoredToken
    ? {
      ...sanitizeTokenResizeFlagState(actorFlag, {
        fallbackSrc: stripPathQueryAndHash(actor?.img || actorFlag?.src || DEFAULT_ACTOR_ICON_SRC),
        storageKey: resolveTokenResizeStorageKey(actor, actorFlag, { actorId: actor?.id })
      }),
      tokenSrc: desiredBaseSrc,
      tokenPath: stripPathQueryAndHash(actorFlag?.tokenPath || desiredBaseSrc)
    }
    : null;
  const targetFit = preserveCurrentPresentation
    ? (String(current.fit || TOKEN_TEXTURE_FIT).trim() || TOKEN_TEXTURE_FIT)
    : TOKEN_TEXTURE_FIT;
  const defaultPresentation = buildGridCompensatedPresentationState({ tokenDoc: tokenDocument });
  const updateData = buildTokenTextureUpdateData(
    desiredDisplaySrc,
    targetFit,
    preFlagState,
    preserveCurrentPresentation ? current : defaultPresentation
  );
  if (!updateData) return;
  if (typeof tokenDocument?.updateSource === "function") tokenDocument.updateSource(updateData);
  if (options && typeof options === "object") options.bloodmanTokenPreApplied = true;
});

Hooks.on("createToken", async (tokenDoc, _options, userId) => {
  if (!isTokenResizeEnabled()) return;
  const currentUserId = String(game.user?.id || "").trim();
  const creatingUserId = String(userId || "").trim();
  if (currentUserId && creatingUserId && currentUserId !== creatingUserId) return;
  try {
    await applyStoredTokenResizeToTokenDocument(tokenDoc, TOKEN_RESIZE_APPLY_WITH_PORTRAIT_FALLBACK);
  } catch (error) {
    console.warn(`[${MODULE_ID}] failed to apply stored token resize on createToken`, error);
  }
});

Hooks.on("deleteActor", async (actor, _options, userId) => {
  const currentUserId = String(game.user?.id || "").trim();
  const deletingUserId = String(userId || "").trim();
  if (!currentUserId || !deletingUserId || currentUserId !== deletingUserId) return;
  if (!game.user?.isGM) return;

  try {
    await deleteTokenResizeAssetsForActor(actor, { actorId: actor?.id });
  } catch (error) {
    console.warn(`[${MODULE_ID}] failed to clean token resize files on actor deletion`, error);
  }
});

export {
  openTokenResizeModal,
  applyStoredTokenResizeToTokenDocument
};
