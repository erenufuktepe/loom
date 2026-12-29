import type { ReactNode } from 'react'

/** Line icons in the style of VS Code's codicons, drawn on a 24px grid. */
function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

type Props = { size?: number }

export const FilesIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v12" />
    <path d="M9 7h7l4 4v9a1 1 0 0 1-1 1H10a1 1 0 0 1-1-1V7z" />
    <path d="M16 7v4h4" />
  </Icon>
)

export const SourceControlIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="6" cy="5" r="2" />
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="7" r="2" />
    <path d="M6 7v10" />
    <path d="M18 9c0 5-6 4-11.2 8.6" />
  </Icon>
)

export const JobsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 5h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
    <path d="M16 9h4a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-1v3l-4-3h-4a1 1 0 0 1-1-1v-1" />
  </Icon>
)

export const PanelRightIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="1.5" />
    <path d="M15 4v16" />
  </Icon>
)

export const SideBarIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="1.5" />
    <path d="M9 4v16" />
  </Icon>
)

export const RefreshIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M20 12a8 8 0 1 1-2.3-5.6" />
    <path d="M20 4v5h-5" />
  </Icon>
)

export const CloseIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Icon>
)

export const PlusIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)

export const ChevronIcon = ({ open, size = 16 }: Props & { open: boolean }) => (
  <Icon size={size}>
    <path d={open ? 'M7 10l5 5 5-5' : 'M10 7l5 5-5 5'} />
  </Icon>
)

export const ChevronLeftIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M14 7l-5 5 5 5" />
  </Icon>
)

export const ChevronRightIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M10 7l5 5-5 5" />
  </Icon>
)

export const SplitIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="1.5" />
    <path d="M12 4v16" />
  </Icon>
)

export const InlineIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="16" rx="1.5" />
    <path d="M3 12h18" />
  </Icon>
)

export const FolderOpenIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 19V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v2" />
    <path d="M3 19l3-8h16l-3 8z" />
  </Icon>
)

export const CollapseIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="4" width="16" height="16" rx="1.5" />
    <path d="M8 12h8" />
  </Icon>
)

export const CopyIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="8" y="8" width="12" height="12" rx="1.5" />
    <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" />
  </Icon>
)

export const CheckIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
)

export const MoreIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </Icon>
)

export const ExternalIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M8 16L17 7M9 7h8v8" />
  </Icon>
)

export const SaveIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 4h11l3 3v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4z" />
    <path d="M8 4v5h7V4M8 20v-6h8v6" />
  </Icon>
)

export const BranchIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="6" cy="5" r="2" />
    <circle cx="6" cy="19" r="2" />
    <circle cx="18" cy="8" r="2" />
    <path d="M6 7v10M18 10c0 4-6 4-11 7" />
  </Icon>
)

export const ArrowUpIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Icon>
)

export const ArrowDownIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Icon>
)

export const LinkFolderIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 18V6a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v3" />
    <path d="M3 18a1 1 0 0 0 1 1h6" />
    <path d="M15.5 16.5l3-3M14 15l-1 1a2 2 0 0 0 2.8 2.8l1-1M20 15l1-1a2 2 0 0 0-2.8-2.8l-1 1" />
  </Icon>
)

export const PlayIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M8 5.5v13l10-6.5z" />
  </Icon>
)

export const FolderIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 18V6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
  </Icon>
)

export const DesktopIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="12" rx="1.5" />
    <path d="M9 20h6M12 16v4" />
  </Icon>
)

export const RemoteIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 9l4-4 4 4M8 5v9" />
    <path d="M20 15l-4 4-4-4M16 19v-9" />
  </Icon>
)

export const KeyIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="M10.8 12.2 20 3" />
    <path d="M17 6l3 3" />
    <path d="M14.5 8.5l2.5 2.5" />
  </Icon>
)

export const SearchIcon = (p: Props) => (
  <Icon {...p}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="M16 16l4.5 4.5" />
  </Icon>
)

export const HomeIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />
  </Icon>
)

export const WatchIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="4" width="7" height="7" rx="1.5" />
    <rect x="13" y="4" width="7" height="7" rx="1.5" />
    <rect x="4" y="13" width="7" height="7" rx="1.5" />
    <rect x="13" y="13" width="7" height="7" rx="1.5" />
  </Icon>
)

export const BoardIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="4" y="4" width="4.5" height="16" rx="1.2" />
    <rect x="9.75" y="4" width="4.5" height="10" rx="1.2" />
    <rect x="15.5" y="4" width="4.5" height="13" rx="1.2" />
  </Icon>
)

export const ReposIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M3 18V6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
  </Icon>
)

export const ChatsIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
  </Icon>
)

export const MoreIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth={2.6} />
  </Icon>
)

export const StopIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="6" y="6" width="12" height="12" rx="1.5" />
  </Icon>
)

export const PaletteIcon = (p: Props) => (
  <Icon {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-1.2-1-1.6-1-2.6 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" />
    <path d="M7.5 11h.01M10 7h.01M15 7h.01" strokeWidth={2.4} />
  </Icon>
)

export const KeyboardIcon = (p: Props) => (
  <Icon {...p}>
    <rect x="2.5" y="6" width="19" height="12" rx="1.5" />
    <path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8" />
  </Icon>
)
