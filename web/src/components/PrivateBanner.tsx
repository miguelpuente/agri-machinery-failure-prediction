import { LAB_CLIENT, LAB_EDITION } from '../lib/edition'

export function PrivateBanner() {
  if (LAB_EDITION !== 'private') return null

  return (
    <div className="border-b border-sion/30 bg-sion/10 px-4 py-2 text-center text-xs font-medium text-sion">
      Edición privada{LAB_CLIENT ? ` · ${LAB_CLIENT}` : ''} · Piloto
    </div>
  )
}
