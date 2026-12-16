// The model of a thread, beside its permission mode: Claude Code's own list,
// asked once a thread is open. A change applies from the next turn on, and the
// thread opens again on it.

import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { changeModel, loadModels } from './actions'
import { useApp } from './store'

export function ModelSelect({ id }: { id: string }): React.JSX.Element | null {
  const { model, running, loaded } = useApp(
    useShallow((s) => {
      const t = s.threads.find((x) => x.id === id)!
      return { model: t.model ?? null, running: t.runningModel, loaded: t.loaded }
    })
  )
  const models = useApp((s) => s.models)
  useEffect(() => {
    if (loaded && !models) void loadModels(id)
  }, [id, loaded, models])
  if (!models) return null
  // A model chosen earlier that the list no longer has still shows as chosen.
  const known = model === null || models.some((m) => m.value === model)
  return (
    <label className="inline-flex items-center gap-1.5">
      Model
      <select
        value={model ?? ''}
        onChange={(e) => void changeModel(id, e.target.value || null)}
        title={running ? `Running on ${running}` : undefined}
        data-testid="model-select"
        className="h-7 max-w-[220px] rounded-md border border-hair bg-card px-1.5 text-[12px] text-ink"
      >
        <option value="">From your settings{running ? ` (${running})` : ''}</option>
        {!known && <option value={model}>{model}</option>}
        {models.map((m) => (
          <option key={m.value} value={m.value} title={m.description}>
            {m.label}
          </option>
        ))}
      </select>
    </label>
  )
}
