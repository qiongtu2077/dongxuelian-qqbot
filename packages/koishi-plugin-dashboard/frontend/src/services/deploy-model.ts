import { asArray, asRecord, readNumber, readString } from '../types'

export interface PreviewItem {
  key: string
  label: string
  action: string
  path: string
  reason: string
  size?: number
  version?: string
  message: string
  paths?: Array<{ path?: string; size?: number }>
}

export interface DeletePreview {
  files?: PreviewItem[]
  protected?: PreviewItem[]
}

export interface UninstallPreview {
  deleteItems?: PreviewItem[]
  userDataItems?: PreviewItem[]
  keepItems?: PreviewItem[]
  warnings?: PreviewItem[]
}

// Narrows an unknown API object at the boundary.
export function dataRecord<T extends object>(value: unknown): T {
  return asRecord(value) as T
}

// Normalizes one deployment preview row into the stable component model.
function normalizePreviewItem(value: unknown): PreviewItem {
  const raw = asRecord(value)
  return {
    key: readString(raw.key, readString(raw.path) || readString(raw.label)),
    label: readString(raw.label),
    action: readString(raw.action),
    path: readString(raw.path),
    reason: readString(raw.reason),
    size: raw.size === undefined ? undefined : readNumber(raw.size),
    version: readString(raw.version) || undefined,
    message: readString(raw.message),
    paths: asArray<Record<string, unknown>>(raw.paths).map(item => ({ path: readString(item.path), size: item.size === undefined ? undefined : readNumber(item.size) })),
  }
}

// Normalizes the local-config deletion preview returned by the backend.
export function normalizeDeletePreview(value: unknown): DeletePreview {
  const raw = asRecord(value)
  return {
    files: asArray<unknown>(raw.files).map(normalizePreviewItem),
    protected: asArray<unknown>(raw.protected).map(normalizePreviewItem),
  }
}

// Normalizes the uninstall preview returned by the backend.
export function normalizeUninstallPreview(value: unknown): UninstallPreview {
  const raw = asRecord(value)
  return {
    deleteItems: asArray<unknown>(raw.deleteItems).map(normalizePreviewItem),
    userDataItems: asArray<unknown>(raw.userDataItems).map(normalizePreviewItem),
    keepItems: asArray<unknown>(raw.keepItems).map(normalizePreviewItem),
    warnings: asArray<unknown>(raw.warnings).map(normalizePreviewItem),
  }
}
