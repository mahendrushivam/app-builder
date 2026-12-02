import { forwardRef, useId } from 'react'
import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'

interface FieldMessageProps {
  /** Validation message: marks the control aria-invalid and is announced with it. */
  error?: string
  /** Neutral help text shown when there's no error. */
  hint?: string
}

/**
 * Shared field layout. The message lives OUTSIDE the <label> (so it isn't
 * part of the control's accessible name) and is linked via
 * aria-describedby. The wrapper is always rendered, so the control is never
 * remounted (and never loses focus) when a message appears or disappears.
 */
function Field({
  label,
  controlId,
  messageId,
  error,
  hint,
  children,
}: FieldMessageProps & { label?: string; controlId: string; messageId: string; children: ReactNode }) {
  const message = error ?? hint
  return (
    <div className={label ? 'ui-field' : 'ui-field-inline'}>
      {label && (
        <label className="ui-field-label" htmlFor={controlId}>
          {label}
        </label>
      )}
      {children}
      {message && (
        <span id={messageId} className={`ui-field-message ${error ? 'ui-field-error' : ''}`}>
          {message}
        </span>
      )}
    </div>
  )
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement>, FieldMessageProps {
  label?: string
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, id, className = '', error, hint, ...rest },
  ref,
) {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const messageId = `${controlId}-message`
  return (
    <Field label={label} controlId={controlId} messageId={messageId} error={error} hint={hint}>
      <input
        ref={ref}
        id={controlId}
        className={`ui-input ${error ? 'ui-invalid' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ?? hint ? messageId : undefined}
        {...rest}
      />
    </Field>
  )
})

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, FieldMessageProps {
  label?: string
}

export function TextArea({ label, id, className = '', error, hint, ...rest }: TextAreaProps) {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const messageId = `${controlId}-message`
  return (
    <Field label={label} controlId={controlId} messageId={messageId} error={error} hint={hint}>
      <textarea
        id={controlId}
        className={`ui-textarea ${error ? 'ui-invalid' : ''} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ?? hint ? messageId : undefined}
        {...rest}
      />
    </Field>
  )
}
