import type { ReactNode, SelectHTMLAttributes } from 'react'

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  children: ReactNode
}

export default function Select({ label, id, className = '', children, ...rest }: SelectProps) {
  const field = (
    <select id={id} className={`ui-select ${className}`} {...rest}>
      {children}
    </select>
  )
  if (!label) return field
  return (
    <label className="ui-field" htmlFor={id}>
      <span className="ui-field-label">{label}</span>
      {field}
    </label>
  )
}
