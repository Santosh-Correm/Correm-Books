import { useQuery } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { useState, useId } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { inputClass } from '@/components/ui/input';
import { CheckIcon, ChevronsUpDown, CloseIcon } from '@/constants/icons';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/utils/cn';

export interface Option {
  value: string;
  label: string;
  detail?: string;
  disabled?: boolean;
}

export interface SearchableSelectProps {
  id?: string;
  value: string | null | undefined;
  /** Label of the current value (so it shows before options load). */
  selectedLabel?: string | undefined;
  onChange: (value: string | null, option: Option | null) => void;
  /** Loads options from the backend for the typed text. */
  load: (search: string, signal: AbortSignal) => Promise<Option[]>;
  queryKey: readonly unknown[];
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  'aria-invalid'?: boolean | undefined;
  'aria-describedby'?: string | undefined;
  'aria-required'?: boolean | undefined;
  'aria-label'?: string;
  className?: string;
}

/** Combobox for picking a record (customer, item, account …) from a server-side search. */
export function SearchableSelect({ id, value, selectedLabel, onChange, load, queryKey, placeholder = 'Select…', disabled, clearable = false, className, ...aria }: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const listId = `${useId()}-options`;
  const debounced = useDebouncedValue(search.trim(), 250);
  const q = useQuery({ queryKey: [...queryKey, 'options', debounced], queryFn: ({ signal }) => load(debounced, signal), enabled: open, staleTime: 60_000 });
  const label = selectedLabel ?? q.data?.find((o) => o.value === value)?.label;

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
      <div className={cn('relative', className)}>
        <PopoverTrigger asChild disabled={disabled}>
          <button
            id={id}
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-haspopup="listbox"
            {...aria}
            className={cn(inputClass, 'flex items-center justify-between gap-2 text-left', !value && 'text-muted-foreground', clearable && value && 'pr-14')}
          >
            <span className="truncate">{value ? (label ?? 'Selected') : placeholder}</span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        {clearable && value && !disabled && (
          <button type="button" aria-label="Clear selection" onClick={() => { onChange(null, null); }} className="absolute top-1/2 right-8 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground">
            <CloseIcon className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command shouldFilter={false} label={aria['aria-label'] ?? placeholder}>
          <Command.Input value={search} onValueChange={setSearch} placeholder="Type to search…" className="h-10 w-full border-b border-border bg-transparent px-3 text-sm text-foreground outline-none placeholder:text-muted-foreground" />
          <Command.List id={listId} className="max-h-64 overflow-y-auto p-1">
            {q.isFetching && !q.data && <Command.Loading><p className="px-3 py-2 text-sm text-muted-foreground">Loading…</p></Command.Loading>}
            {q.error && <p className="px-3 py-2 text-sm text-danger">Could not load options.</p>}
            {q.data?.length === 0 && <Command.Empty className="px-3 py-2 text-sm text-muted-foreground">No matches.</Command.Empty>}
            {q.data?.map((o) => (
              <Command.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                onSelect={() => { onChange(o.value, o); setOpen(false); setSearch(''); }}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm text-foreground data-[disabled=true]:opacity-50 data-[selected=true]:bg-surface-hover"
              >
                <CheckIcon className={cn('size-4 text-accent', o.value === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.detail && <span className="truncate text-xs text-muted-foreground">{o.detail}</span>}
              </Command.Item>
            ))}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
