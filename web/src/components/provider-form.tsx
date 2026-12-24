import type { ProviderModelEntry } from '@/app/api'

import { Icon } from '@iconify/react'

import { Button } from '@/components/motion/button/base'
import { Tooltip } from '@/components/motion/tooltip'
import { Field } from '@/components/ui'

export interface ModelDraft {
  aliases: string
  capabilities: string
  id: string
}

export interface ProviderDraft {
  apiKey: string
  endpoint: string
  models: ModelDraft[]
}

export function fromModelDrafts(drafts: readonly ModelDraft[]): ProviderModelEntry[] {
  const splitList = (value: string) => value.split(',').map(s => s.trim()).filter(Boolean)
  return drafts
    .map(d => ({ aliases: splitList(d.aliases), capabilities: splitList(d.capabilities), id: d.id.trim() }))
    .filter(m => m.id.length > 0)
}

export function ProviderFields({
  draft,
  hasSavedKey,
  onChange,
}: {
  draft: ProviderDraft
  hasSavedKey: boolean
  onChange: (next: ProviderDraft) => void
}) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Endpoint"
          leftIcon={<Icon icon="mingcute:world-2-line" />}
          onChange={endpoint => onChange({ ...draft, endpoint })}
          placeholder="https://api.example.com/v1"
          value={draft.endpoint}
        />
        <Field
          autoComplete="off"
          hint={hasSavedKey ? 'A key is saved. Enter a new one to replace it.' : undefined}
          label="API key"
          leftIcon={<Icon icon="mingcute:key-2-line" />}
          onChange={apiKey => onChange({ ...draft, apiKey })}
          placeholder={hasSavedKey ? '••••••••••••' : 'sk-…'}
          type="password"
          value={draft.apiKey}
        />
      </div>
      <ModelTable models={draft.models} onChange={models => onChange({ ...draft, models })} />
    </div>
  )
}

export function toModelDrafts(models: readonly ProviderModelEntry[] | undefined, fallbackModel?: null | string): ModelDraft[] {
  if (models && models.length > 0) {
    return models.map(m => ({
      aliases: m.aliases.join(', '),
      capabilities: m.capabilities.join(', '),
      id: m.id,
    }))
  }
  return [{ aliases: 'default', capabilities: 'tool-call', id: fallbackModel ?? '' }]
}

const COLUMNS = 'sm:grid-cols-[minmax(0,1fr)_9rem_9rem_2rem]'

function ModelTable({ models, onChange }: { models: ModelDraft[], onChange: (next: ModelDraft[]) => void }) {
  const update = (index: number, patch: Partial<ModelDraft>) =>
    onChange(models.map((item, i) => i === index ? { ...item, ...patch } : item))

  return (
    <fieldset className="space-y-2">
      <div className="flex items-center justify-between">
        <legend className="text-xs font-medium text-muted-foreground">Models</legend>
        <Button
          onClick={() => onChange([...models, { aliases: '', capabilities: 'tool-call', id: '' }])}
          size="sm"
          type="button"
          variant="ghost"
        >
          <Icon className="size-3.5" icon="mingcute:add-line" />
          Add model
        </Button>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-background/40">
        <div className={`hidden gap-2 border-b border-border bg-foreground/[0.02] px-3 py-2 text-xs text-muted-foreground sm:grid ${COLUMNS}`}>
          <span>Model ID</span>
          <span>Aliases</span>
          <span>Capabilities</span>
          <span className="sr-only">Actions</span>
        </div>
        <ul className="divide-y divide-border">
          {models.map((item, index) => (
            <li className={`grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem] items-center gap-2 p-2 ${COLUMNS}`} key={index}>
              <div className="col-span-3 sm:col-span-1">
                <Field
                  aria-label="Model ID"
                  onChange={id => update(index, { id })}
                  placeholder="qwen/qwen4-35b-a3b"
                  value={item.id}
                />
              </div>
              <Field aria-label="Aliases" onChange={aliases => update(index, { aliases })} placeholder="default, fast" value={item.aliases} />
              <Field aria-label="Capabilities" onChange={capabilities => update(index, { capabilities })} placeholder="tool-call" value={item.capabilities} />
              <Tooltip content="Remove model" side="top">
                <Button
                  aria-label="Remove model"
                  disabled={models.length <= 1}
                  onClick={() => onChange(models.filter((_, i) => i !== index))}
                  size="icon"
                  type="button"
                  variant="ghost"
                >
                  <Icon className="size-4" icon="mingcute:delete-2-line" />
                </Button>
              </Tooltip>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-xs text-muted-foreground">Separate multiple aliases or capabilities with commas.</p>
    </fieldset>
  )
}
