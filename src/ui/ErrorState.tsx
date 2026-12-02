import Button from './Button'

interface ErrorStateProps {
  title: string
  description?: string
  retryLabel?: string
  onRetry?: () => void
}

export default function ErrorState({ title, description, retryLabel, onRetry }: ErrorStateProps) {
  return (
    <div className="ui-error-state" role="alert">
      <span className="ui-error-state-icon" aria-hidden="true">!</span>
      <p className="ui-error-state-title">{title}</p>
      {description && <p className="ui-error-state-description">{description}</p>}
      {onRetry && retryLabel && (
        <Button size="sm" onClick={onRetry}>
          ↻ {retryLabel}
        </Button>
      )}
    </div>
  )
}
