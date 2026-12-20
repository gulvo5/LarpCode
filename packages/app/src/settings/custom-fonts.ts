import { createSignal } from "solid-js"

export const MAX_CUSTOM_FONT_BYTES = 16 * 1024 * 1024
export const SUPPORTED_FONT_EXTENSIONS = [".ttf", ".otf", ".woff", ".woff2"] as const

export type CustomFontRecord = {
  readonly id: string
  readonly family: string
  readonly fileName: string
  readonly sizeBytes: number
  readonly uploadedAt: number
}

type StoredFontRecord = CustomFontRecord & {
  readonly bytes: ArrayBuffer
}

export class CustomFontUploadError extends Error {
  readonly code: "unsupported_format" | "empty_file" | "file_too_large" | "invalid_font"

  constructor(code: CustomFontUploadError["code"], message: string) {
    super(message)
    this.code = code
  }
}

const DB_NAME = "larpcode-custom-fonts-v1"
const DB_VERSION = 1
const STORE_NAME = "fonts"

const [uploadedFonts, setUploadedFonts] = createSignal<readonly CustomFontRecord[]>([])
const registeredFaces = new Map<string, FontFace>()
const memoryFallback = new Map<string, StoredFontRecord>()
let loadPromise: Promise<readonly CustomFontRecord[]> | undefined

export function isSupportedFontFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase()

  return SUPPORTED_FONT_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

export function sanitizeCustomFontFamily(raw: string): string {
  return raw
    .replace(/[\0-\x1F\x7F"'\\;,]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
}

export function deriveCustomFontFamily(fileName: string): string {
  const withoutExt = fileName.trim().replace(/\.(ttf|otf|woff2?)$/i, "")
  const spaced = withoutExt.replace(/[_-]+/g, " ")
  const cleaned = sanitizeCustomFontFamily(spaced)

  return cleaned || "Custom Font"
}

export function resolveUniqueCustomFontFamily(candidate: string, existing: readonly CustomFontRecord[]): string {
  const base = sanitizeCustomFontFamily(candidate) || "Custom Font"
  const taken = new Set(existing.map((item) => item.family.toLowerCase()))

  if (!taken.has(base.toLowerCase())) return base

  for (let suffix = 2; suffix < 100; suffix++) {
    const next = `${base} (${suffix})`

    if (!taken.has(next.toLowerCase())) return next
  }

  return `${base} ${Date.now()}`
}

export function formatFontSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB"

  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`

  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

export function extractSfntFamilyName(bytes: ArrayBuffer): string | undefined {
  if (bytes.byteLength < 12) return undefined

  const view = new DataView(bytes)
  const magic = view.getUint32(0, false)
  const validMagic = magic === 0x00010000 || magic === 0x4f54544f || magic === 0x74727565

  if (!validMagic) return undefined

  const numTables = view.getUint16(4, false)

  if (numTables === 0 || 12 + numTables * 16 > view.byteLength) return undefined

  let nameTableOffset = 0
  let nameTableLength = 0

  for (let i = 0; i < numTables; i++) {
    const entryOffset = 12 + i * 16
    const tag = view.getUint32(entryOffset, false)

    // "name" tag in big-endian ASCII
    if (tag === 0x6e616d65) {
      nameTableOffset = view.getUint32(entryOffset + 8, false)
      nameTableLength = view.getUint32(entryOffset + 12, false)
      break
    }
  }

  if (nameTableOffset <= 0 || nameTableLength < 6 || nameTableOffset + nameTableLength > view.byteLength) {
    return undefined
  }

  const count = view.getUint16(nameTableOffset + 2, false)
  const stringStorageOffset = nameTableOffset + view.getUint16(nameTableOffset + 4, false)
  const recordLimit = Math.min(count, 512)

  let typographicEnglish: string | undefined
  let familyEnglish: string | undefined
  let familyFallback: string | undefined

  for (let i = 0; i < recordLimit; i++) {
    const recOffset = nameTableOffset + 6 + i * 12

    if (recOffset + 12 > view.byteLength) break

    const platformID = view.getUint16(recOffset, false)
    const encodingID = view.getUint16(recOffset + 2, false)
    const languageID = view.getUint16(recOffset + 4, false)
    const nameID = view.getUint16(recOffset + 6, false)
    const strLength = view.getUint16(recOffset + 8, false)
    const strRelOffset = view.getUint16(recOffset + 10, false)

    if (nameID !== 16 && nameID !== 1) continue

    const start = stringStorageOffset + strRelOffset
    const end = start + strLength

    if (strLength === 0 || end > nameTableOffset + nameTableLength || end > view.byteLength) continue

    const slice = new Uint8Array(bytes, start, strLength)
    const decoded =
      platformID === 3 || (platformID === 0 && strLength % 2 === 0)
        ? decodeUtf16Be(slice)
        : platformID === 1 && encodingID === 0
          ? decodeAscii(slice)
          : undefined

    const clean = decoded ? sanitizeCustomFontFamily(decoded) : ""

    if (!clean) continue

    const isEnglish = (platformID === 3 && languageID === 0x0409) || (platformID === 1 && languageID === 0)

    if (nameID === 16 && isEnglish) {
      typographicEnglish = clean
      break
    }

    if (nameID === 1 && isEnglish && !familyEnglish) familyEnglish = clean

    if (!familyFallback) familyFallback = clean
  }

  return typographicEnglish ?? familyEnglish ?? familyFallback
}

function decodeUtf16Be(bytes: Uint8Array): string {
  const chars: string[] = []

  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const code = (bytes[i] << 8) | bytes[i + 1]

    if (code > 0) chars.push(String.fromCharCode(code))
  }

  return chars.join("")
}

function decodeAscii(bytes: Uint8Array): string {
  const chars: string[] = []

  for (const byte of bytes) {
    if (byte >= 32 && byte < 127) chars.push(String.fromCharCode(byte))
  }

  return chars.join("")
}

function toMeta(record: StoredFontRecord): CustomFontRecord {
  return {
    id: record.id,
    family: record.family,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    uploadedAt: record.uploadedAt,
  }
}

function openFontDatabase(): Promise<IDBDatabase | undefined> {
  const idb = globalThis.indexedDB

  if (!idb) return Promise.resolve(undefined)

  return new Promise((resolve) => {
    const req = idb.open(DB_NAME, DB_VERSION)

    req.onupgradeneeded = () => {
      const db = req.result

      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" })
      }
    }

    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(undefined)
  })
}

async function readAllStoredFonts(): Promise<StoredFontRecord[]> {
  const db = await openFontDatabase()

  if (!db) return [...memoryFallback.values()]

  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, "readonly")
    const req = tx.objectStore(STORE_NAME).getAll()

    req.onsuccess = () => {
      db.close()
      resolve(Array.isArray(req.result) ? (req.result as StoredFontRecord[]) : [])
    }

    req.onerror = () => {
      db.close()
      resolve([])
    }
  })
}

async function putStoredFont(record: StoredFontRecord): Promise<void> {
  memoryFallback.set(record.id, record)

  const db = await openFontDatabase()

  if (!db) return

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite")
    tx.objectStore(STORE_NAME).put(record)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      reject(tx.error ?? new Error("Failed to store custom font"))
    }
  })
}

async function deleteStoredFont(id: string): Promise<void> {
  memoryFallback.delete(id)

  const db = await openFontDatabase()

  if (!db) return

  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, "readwrite")
    tx.objectStore(STORE_NAME).delete(id)
    tx.oncomplete = () => {
      db.close()
      resolve()
    }
    tx.onerror = () => {
      db.close()
      resolve()
    }
  })
}

async function registerFontFace(id: string, family: string, bytes: ArrayBuffer): Promise<boolean> {
  if (!("FontFace" in globalThis) || !("document" in globalThis) || !document.fonts) return false

  const existing = registeredFaces.get(id)

  if (existing) {
    document.fonts.delete(existing)
    registeredFaces.delete(id)
  }

  const face = new globalThis.FontFace(family, bytes.slice(0))
  const loaded = await face.load()

  document.fonts.add(loaded)
  registeredFaces.set(id, loaded)
  return true
}

export function ensureCustomFontsLoaded(): Promise<readonly CustomFontRecord[]> {
  if (loadPromise) return loadPromise

  loadPromise = (async () => {
    const records = await readAllStoredFonts()
    const sorted = [...records].sort((a, b) => b.uploadedAt - a.uploadedAt)

    await Promise.all(
      sorted.map((record) => registerFontFace(record.id, record.family, record.bytes).catch(() => false)),
    )

    const metas = sorted.map(toMeta)
    setUploadedFonts(metas)
    return metas
  })()

  return loadPromise
}

export async function uploadCustomFontFile(file: File): Promise<CustomFontRecord> {
  if (!isSupportedFontFileName(file.name)) {
    throw new CustomFontUploadError("unsupported_format", `Unsupported font file format: ${file.name}`)
  }

  if (file.size <= 0) {
    throw new CustomFontUploadError("empty_file", "Font file is empty")
  }

  if (file.size > MAX_CUSTOM_FONT_BYTES) {
    throw new CustomFontUploadError("file_too_large", "Font file exceeds 16 MB limit")
  }

  await ensureCustomFontsLoaded()

  const bytes = await file.arrayBuffer()
  const rawFamily = extractSfntFamilyName(bytes) ?? deriveCustomFontFamily(file.name)
  const existing = uploadedFonts()
  const family = resolveUniqueCustomFontFamily(rawFamily, existing)
  const id = `font-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  try {
    if ("FontFace" in globalThis && "document" in globalThis && document.fonts) {
      await registerFontFace(id, family, bytes)
    }
  } catch {
    throw new CustomFontUploadError("invalid_font", `Browser rejected font binary: ${file.name}`)
  }

  const record: StoredFontRecord = {
    id,
    family,
    fileName: file.name,
    sizeBytes: file.size,
    uploadedAt: Date.now(),
    bytes,
  }

  await putStoredFont(record)

  const meta = toMeta(record)
  setUploadedFonts((prev) => [meta, ...prev])
  return meta
}

export async function removeCustomFont(id: string): Promise<void> {
  await ensureCustomFontsLoaded()

  const face = registeredFaces.get(id)

  if (face && "document" in globalThis && document.fonts) {
    document.fonts.delete(face)
    registeredFaces.delete(id)
  }

  await deleteStoredFont(id)
  setUploadedFonts((prev) => prev.filter((item) => item.id !== id))
}

export { uploadedFonts }
