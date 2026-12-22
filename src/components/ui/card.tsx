export function StatisticCards({ stats }: { stats: { label: string; value: number }[] }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {stats.map(({ label, value }) => (
        <div key={label} className="space-y-1 rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="text-2xl font-semibold tabular-nums">{value}</p>
        </div>
      ))}
    </div>
  )
}
