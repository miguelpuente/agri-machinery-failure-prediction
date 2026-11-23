export type LabEdition = 'public' | 'private'

export function resolveEdition(value: string | undefined): LabEdition {
  return value === 'private' ? 'private' : 'public'
}

export const LAB_EDITION = resolveEdition(import.meta.env.VITE_LAB_EDITION)
export const LAB_CLIENT = (import.meta.env.VITE_LAB_CLIENT ?? '').trim()
