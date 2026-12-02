/** Placeholder rows while data loads (announced once via aria-busy on the container). */
export default function Skeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div className="ui-skeleton" role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="ui-skeleton-row" aria-hidden="true">
          <span style={{ width: '34%' }} />
          <span style={{ width: '16%' }} />
          <span style={{ width: '12%' }} />
          <span style={{ width: '8%', marginLeft: 'auto' }} />
        </div>
      ))}
    </div>
  )
}
