import { useRef, useState, type FormEvent } from 'react';
import { Archive, MapPin, Pencil, Plus, Tags, X } from 'lucide-react';
import { TRPCClientError } from '@trpc/client';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DialogFooter } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import {
  INVENTORY_CONDITIONS,
  INVENTORY_CONDITION_LABELS,
  type InventoryCondition,
} from '@shared/inventory';
import {
  InventoryConfirmation,
  InventoryDialog,
  InventoryFormError,
} from './dialogs';
import { ItemPhotoField, type PhotoChange } from './ItemPhotoField';
import type {
  Inventory,
  InventoryCategory,
  InventoryItem,
  InventoryLocation,
} from './types';

type StockLine = { rowId: number; locationId: number; quantity: string };

const stockColumns =
  'grid min-w-0 grid-cols-[minmax(0,1fr)_4rem_2rem] items-center gap-x-2 sm:grid-cols-[minmax(0,1fr)_6rem_2.25rem] sm:gap-x-2.5';
const destructiveIconButton =
  'text-destructive hover:bg-destructive/10 hover:text-destructive focus-visible:ring-destructive/30 dark:hover:bg-destructive/20';

class InventoryPhotoConflict extends Error {}

async function uploadPhoto(id: number, revision: number, file: File) {
  const body = new FormData();
  body.append('file', file);
  const response = await fetch(
    `/api/upload/inventory/${id}/photo?revision=${revision}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      body,
    },
  );
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const message = data?.error ?? 'Das Foto konnte nicht hochgeladen werden.';
    if (response.status === 409) throw new InventoryPhotoConflict(message);
    throw new Error(message);
  }
}

export function ItemEditor({
  inventory,
  item,
  initialLocationId,
  onClose,
}: {
  inventory: Inventory;
  item?: InventoryItem;
  initialLocationId?: number;
  onClose: () => void;
}) {
  const { locations, categories } = inventory;
  const [name, setName] = useState(item?.name ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  const [condition, setCondition] = useState<InventoryCondition | 'unset'>(
    item?.condition ?? 'unset',
  );
  const [categoryIds, setCategoryIds] = useState(item?.categoryIds ?? []);
  const [photoChange, setPhotoChange] = useState<PhotoChange>({ kind: 'keep' });
  const [photoError, setPhotoError] = useState<string>();
  const [savedItem, setSavedItem] =
    useState<Pick<InventoryItem, 'id' | 'revision'>>();
  const [photoConflict, setPhotoConflict] = useState(false);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);
  const [stock, setStock] = useState<StockLine[]>(
    () =>
      item?.stock.map(({ locationId, quantity }, rowId) => ({
        rowId,
        locationId,
        quantity: String(quantity),
      })) ?? [
        {
          rowId: 0,
          locationId: initialLocationId ?? locations[0]?.id ?? 0,
          quantity: '1',
        },
      ],
  );
  const nextRowId = useRef(stock.length);
  const utils = trpc.useUtils();
  const save = trpc.inventory.saveItem.useMutation();
  const removePhoto = trpc.inventory.removePhoto.useMutation();

  const nextLocation = locations.find(
    location => !stock.some(line => line.locationId === location.id),
  );

  function updateStock(
    rowId: number,
    changes: Partial<Omit<StockLine, 'rowId'>>,
  ) {
    setStock(lines =>
      lines.map(line =>
        line.rowId === rowId ? { ...line, ...changes } : line,
      ),
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || saving.current || photoConflict) return;

    saving.current = true;
    setPending(true);
    setPhotoError(undefined);
    let saved = savedItem;
    try {
      if (!saved) {
        saved = await save.mutateAsync({
          id: item?.id,
          revision: item?.revision,
          name: name.trim(),
          notes: notes.trim() || null,
          condition: condition === 'unset' ? null : condition,
          categoryIds,
          stock: stock.map(({ locationId, quantity }) => ({
            locationId,
            quantity: Number(quantity),
          })),
        });
      }

      if (photoChange.kind === 'replace') {
        await uploadPhoto(saved.id, saved.revision, photoChange.file);
      } else if (photoChange.kind === 'remove') {
        await removePhoto.mutateAsync(saved);
      }

      toast.success(
        savedItem
          ? photoChange.kind === 'remove'
            ? 'Foto entfernt'
            : 'Foto gespeichert'
          : item
            ? 'Gegenstand aktualisiert'
            : 'Gegenstand hinzugefügt',
      );
      onClose();
    } catch (error) {
      if (saved) {
        setSavedItem(saved);
        setPhotoConflict(
          error instanceof InventoryPhotoConflict ||
            (error instanceof TRPCClientError &&
              error.data?.code === 'CONFLICT'),
        );
        const message =
          error instanceof Error
            ? error.message
            : 'Das Foto konnte nicht gespeichert werden.';
        setPhotoError(`Gegenstand gespeichert. ${message}`);
      }
    } finally {
      if (saved) void utils.inventory.list.invalidate();
      saving.current = false;
      setPending(false);
    }
  }

  return (
    <InventoryDialog
      title={item ? 'Gegenstand bearbeiten' : 'Gegenstand hinzufügen'}
      pending={pending}
      wide
      onClose={onClose}
    >
      <form className="space-y-5" onSubmit={submit}>
        <fieldset
          disabled={pending || savedItem !== undefined}
          className="min-w-0 space-y-5"
        >
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="inventory-item-name">Name</Label>
              <Input
                id="inventory-item-name"
                required
                maxLength={120}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="inventory-item-condition">Zustand</Label>
              <Select
                value={condition}
                onValueChange={(value: InventoryCondition | 'unset') =>
                  setCondition(value)
                }
              >
                <SelectTrigger id="inventory-item-condition" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="unset">Keine Angabe</SelectItem>
                  {INVENTORY_CONDITIONS.map(value => (
                    <SelectItem key={value} value={value}>
                      {INVENTORY_CONDITION_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <fieldset className="min-w-0 rounded-xl border bg-muted/35 px-2.5 pb-3.5 sm:px-3.5">
            <legend className="px-1 text-sm font-semibold">
              Bestand pro Lagerort
            </legend>
            <div className="grid gap-2 pt-2.5">
              <div
                aria-hidden="true"
                className={cn(stockColumns, 'text-sm font-medium')}
              >
                <span>Lagerort</span>
                <span>Anzahl</span>
              </div>
              {stock.map(({ rowId, locationId, quantity }, index) => (
                <div key={rowId} className={stockColumns}>
                  <div className="min-w-0">
                    <Label
                      className="sr-only"
                      htmlFor={`inventory-stock-location-${rowId}`}
                    >
                      Lagerort
                    </Label>
                    <Select
                      value={String(locationId)}
                      onValueChange={value =>
                        updateStock(rowId, { locationId: Number(value) })
                      }
                    >
                      <SelectTrigger
                        id={`inventory-stock-location-${rowId}`}
                        className="w-full gap-1 bg-background px-2.5 sm:gap-2 sm:px-3"
                      >
                        <SelectValue placeholder="Lagerort wählen" />
                      </SelectTrigger>
                      <SelectContent>
                        {locations.map(location => (
                          <SelectItem
                            key={location.id}
                            value={String(location.id)}
                            disabled={
                              location.id !== locationId &&
                              stock.some(
                                line => line.locationId === location.id,
                              )
                            }
                          >
                            {location.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="min-w-0">
                    <Label
                      className="sr-only"
                      htmlFor={`inventory-stock-quantity-${rowId}`}
                    >
                      Anzahl
                    </Label>
                    <Input
                      id={`inventory-stock-quantity-${rowId}`}
                      className="bg-background px-2 tabular-nums sm:px-3"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={999999}
                      step={1}
                      required
                      value={quantity}
                      onChange={event =>
                        updateStock(rowId, { quantity: event.target.value })
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className={cn(destructiveIconButton, 'w-8 sm:w-9')}
                    disabled={stock.length === 1}
                    aria-label={`Bestand am Lagerort ${locations.find(location => location.id === locationId)?.name ?? index + 1} entfernen`}
                    onClick={() =>
                      setStock(lines =>
                        lines.filter(line => line.rowId !== rowId),
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
            {nextLocation && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2 text-primary"
                onClick={() => {
                  const rowId = nextRowId.current++;
                  setStock(lines => [
                    ...lines,
                    { rowId, locationId: nextLocation.id, quantity: '1' },
                  ]);
                }}
              >
                <Plus /> Weiteren Lagerort hinzufügen
              </Button>
            )}
          </fieldset>

          {categories.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Kategorien</legend>
              <div className="flex flex-wrap gap-2">
                {categories.map(category => (
                  <Label
                    key={category.id}
                    className="max-w-full cursor-pointer rounded-md border bg-card px-2.5 py-2 leading-snug"
                  >
                    <Checkbox
                      checked={categoryIds.includes(category.id)}
                      onCheckedChange={checked =>
                        setCategoryIds(ids =>
                          checked === true
                            ? [...ids, category.id]
                            : ids.filter(id => id !== category.id),
                        )
                      }
                    />
                    <span className="break-all">{category.name}</span>
                  </Label>
                ))}
              </div>
            </fieldset>
          )}

          <div className="space-y-2">
            <Label htmlFor="inventory-item-notes">Notizen</Label>
            <Textarea
              id="inventory-item-notes"
              maxLength={2000}
              value={notes}
              placeholder="z. B. Gehört Manu, Jogge di Balla darf es benutzen."
              onChange={event => setNotes(event.target.value)}
            />
          </div>
        </fieldset>

        <ItemPhotoField
          photoUrl={item?.photoUrl}
          change={photoChange}
          onChange={change => {
            setPhotoChange(change);
            setPhotoError(undefined);
          }}
          error={photoError}
          disabled={pending || photoConflict}
        />

        <InventoryFormError message={save.error?.message} />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={pending}
          >
            {savedItem ? 'Schliessen' : 'Abbrechen'}
          </Button>
          <Button
            type="submit"
            disabled={
              pending ||
              !name.trim() ||
              photoConflict ||
              (savedItem !== undefined && photoChange.kind === 'keep')
            }
          >
            {pending
              ? 'Wird gespeichert …'
              : savedItem
                ? 'Foto erneut speichern'
                : item
                  ? 'Änderungen speichern'
                  : 'Gegenstand hinzufügen'}
          </Button>
        </DialogFooter>
      </form>
    </InventoryDialog>
  );
}

type CollectionEntry =
  | { kind: 'location'; entry?: InventoryLocation }
  | { kind: 'category'; entry?: InventoryCategory };

export function InventorySettings({
  inventory,
  addLocation = false,
  onClose,
}: {
  inventory: Inventory;
  addLocation?: boolean;
  onClose: () => void;
}) {
  const [edit, setEdit] = useState<CollectionEntry | null>(
    addLocation ? { kind: 'location' } : null,
  );
  const [archive, setArchive] = useState<CollectionEntry | null>(null);
  const utils = trpc.useUtils();

  function archived() {
    void utils.inventory.list.invalidate();
    toast.success(
      archive?.kind === 'location'
        ? 'Lagerort archiviert'
        : 'Kategorie archiviert',
    );
    setArchive(null);
  }

  const archiveLocation = trpc.inventory.archiveLocation.useMutation({
    onSuccess: archived,
  });
  const archiveCategory = trpc.inventory.archiveCategory.useMutation({
    onSuccess: archived,
  });

  if (edit)
    return (
      <CollectionEditor
        selection={edit}
        onClose={() => (addLocation ? onClose() : setEdit(null))}
      />
    );

  const sections = [
    {
      kind: 'location',
      label: 'Lagerorte',
      singular: 'Lagerort',
      icon: MapPin,
      entries: inventory.locations,
    },
    {
      kind: 'category',
      label: 'Kategorien',
      singular: 'Kategorie',
      icon: Tags,
      entries: inventory.categories,
    },
  ] as const;

  return (
    <>
      <InventoryDialog title="Inventar verwalten" onClose={onClose}>
        <div className="space-y-6">
          {sections.map(({ kind, label, singular, icon: Icon, entries }) => (
            <section key={kind} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 font-semibold">
                  <Icon className="size-4 text-primary" />
                  {label}
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEdit({ kind })}
                >
                  <Plus />
                  {singular} hinzufügen
                </Button>
              </div>
              {entries.length === 0 ? (
                <p className="rounded-lg border border-dashed px-3 py-4 text-sm text-muted-foreground">
                  Noch keine {label}.
                </p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {entries.map(entry => (
                    <li
                      key={entry.id}
                      className="flex items-center gap-2 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium [overflow-wrap:anywhere]">
                          {entry.name}
                        </p>
                        {'notes' in entry && entry.notes && (
                          <p className="line-clamp-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                            {entry.notes}
                          </p>
                        )}
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`${entry.name} bearbeiten`}
                        onClick={() =>
                          setEdit(
                            kind === 'location'
                              ? { kind, entry: entry as InventoryLocation }
                              : { kind, entry },
                          )
                        }
                      >
                        <Pencil />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className={destructiveIconButton}
                        aria-label={`${entry.name} archivieren`}
                        onClick={() => {
                          archiveLocation.reset();
                          archiveCategory.reset();
                          setArchive(
                            kind === 'location'
                              ? { kind, entry: entry as InventoryLocation }
                              : { kind, entry },
                          );
                        }}
                      >
                        <Archive />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
      </InventoryDialog>
      {archive?.entry && (
        <InventoryConfirmation
          title={`«${archive.entry.name}» archivieren?`}
          description={
            archive.kind === 'location'
              ? 'Der Lagerort muss leer sein und darf keine offenen Ausleihen haben.'
              : 'Die Kategorie verschwindet aus der Auswahl und von den zugeordneten Gegenständen.'
          }
          label="Archivieren"
          destructive
          pending={archiveLocation.isPending || archiveCategory.isPending}
          error={
            archiveLocation.error?.message ?? archiveCategory.error?.message
          }
          onClose={() => setArchive(null)}
          onConfirm={() => {
            if (!archive.entry) return;
            const input = { id: archive.entry.id };
            if (archive.kind === 'location') archiveLocation.mutate(input);
            else archiveCategory.mutate(input);
          }}
        />
      )}
    </>
  );
}

function CollectionEditor({
  selection,
  onClose,
}: {
  selection: CollectionEntry;
  onClose: () => void;
}) {
  const [name, setName] = useState(selection.entry?.name ?? '');
  const [notes, setNotes] = useState(
    selection.kind === 'location' ? (selection.entry?.notes ?? '') : '',
  );
  const utils = trpc.useUtils();
  const isLocation = selection.kind === 'location';
  const label = isLocation ? 'Lagerort' : 'Kategorie';

  function saved() {
    void utils.inventory.list.invalidate();
    toast.success(
      `${label} ${selection.entry ? 'aktualisiert' : 'hinzugefügt'}`,
    );
    onClose();
  }

  const saveLocation = trpc.inventory.saveLocation.useMutation({
    onSuccess: saved,
  });
  const saveCategory = trpc.inventory.saveCategory.useMutation({
    onSuccess: saved,
  });
  const pending = saveLocation.isPending || saveCategory.isPending;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || pending) return;
    const input = { id: selection.entry?.id, name: name.trim() };
    if (isLocation)
      saveLocation.mutate({ ...input, notes: notes.trim() || null });
    else saveCategory.mutate(input);
  }

  return (
    <InventoryDialog
      title={`${label} ${selection.entry ? 'bearbeiten' : 'hinzufügen'}`}
      pending={pending}
      onClose={onClose}
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="space-y-2">
          <Label htmlFor="inventory-collection-name">Name</Label>
          <Input
            id="inventory-collection-name"
            maxLength={120}
            required
            value={name}
            onChange={event => setName(event.target.value)}
          />
        </div>
        {isLocation && (
          <div className="space-y-2">
            <Label htmlFor="inventory-location-notes">Notizen</Label>
            <Textarea
              id="inventory-location-notes"
              maxLength={2000}
              value={notes}
              onChange={event => setNotes(event.target.value)}
            />
          </div>
        )}
        <InventoryFormError
          message={saveLocation.error?.message ?? saveCategory.error?.message}
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onClose}
          >
            Abbrechen
          </Button>
          <Button type="submit" disabled={pending || !name.trim()}>
            {pending ? 'Wird gespeichert …' : 'Speichern'}
          </Button>
        </DialogFooter>
      </form>
    </InventoryDialog>
  );
}
