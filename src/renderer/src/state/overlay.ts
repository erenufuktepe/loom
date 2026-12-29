import { create } from 'zustand'

export type OverlayId = 'palette' | 'shortcuts'

interface OverlayState {
  /** The dialog shown over the app. */
  open: OverlayId | null
  show(id: OverlayId): void
  close(): void
}

export const useOverlay = create<OverlayState>()((set) => ({
  open: null,
  show: (id) => set({ open: id }),
  close: () => set({ open: null }),
}))
