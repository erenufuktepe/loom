import { useState } from 'react'

/** Two clicks to act: the first arms it, the second confirms. Moving away disarms. */
export function ConfirmButton(props: {
  label: string
  confirmLabel: string
  title: string
  onConfirm: () => Promise<void>
  className?: string
}) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      className={armed ? 'ghost small danger' : (props.className ?? 'ghost small reveal')}
      title={props.title}
      onMouseLeave={() => setArmed(false)}
      onBlur={() => setArmed(false)}
      onClick={() => {
        if (armed) void props.onConfirm()
        setArmed(!armed)
      }}
    >
      {armed ? props.confirmLabel : props.label}
    </button>
  )
}
