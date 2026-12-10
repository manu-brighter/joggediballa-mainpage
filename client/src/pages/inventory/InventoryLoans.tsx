import { useRef, useState, type FormEvent } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  Minus,
  Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import { SearchField } from '@/components/SearchField';
import {
  normalizeSearchValue,
  SearchHighlight,
} from '@/components/SearchHighlight';
import { Button } from '@/components/ui/button';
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
import { trpc } from '@/lib/trpc';
import {
  InventoryConfirmation,
  InventoryDialog,
  InventoryFormError,
} from './dialogs';
import { numberFormat, type Inventory, type InventoryLoan } from './types';

export function CheckoutDialog({
  inventory,
  initialLocationId,
  onClose,
}: {
  inventory: Inventory;
  initialLocationId?: number;
  onClose: () => void;
}) {
  const [locationId, setLocationId] = useState(
    initialLocationId ?? inventory.locations[0]?.id ?? 0,
  );
  const [quantities, setQuantities] = useState<Record<number, number>>({});
  const [search, setSearch] = useState('');
  const requestId = useRef<string | null>(null);
  const utils = trpc.useUtils();
  const checkout = trpc.inventory.checkout.useMutation({
    onSuccess: () => {
      void utils.inventory.list.invalidate();
      toast.success('Ausleihe auf deinem Konto erfasst');
      onClose();
    },
    onError: () => void utils.inventory.list.invalidate(),
  });

  const available = new Map(
    inventory.items.map(item => [
      item.id,
      item.stock.find(stock => stock.locationId === locationId)?.available ?? 0,
    ]),
  );
  const searchText = normalizeSearchValue(search.trim());
  const visibleItems = inventory.items.filter(
    item =>
      (Boolean(available.get(item.id)) || Boolean(quantities[item.id])) &&
      normalizeSearchValue(item.name).includes(searchText),
  );
  const selection = Object.entries(quantities)
    .filter(([, quantity]) => quantity > 0)
    .map(([itemId, quantity]) => ({ itemId: Number(itemId), quantity }));
  const total = selection.reduce((sum, item) => sum + item.quantity, 0);
  const stale = selection.some(
    ({ itemId, quantity }) => quantity > (available.get(itemId) ?? 0),
  );
  const retrying = Boolean(
    requestId.current && checkout.error && !checkout.error.data,
  );
  const blocked = stale && !retrying;

  function changeQuantity(itemId: number, quantity: number) {
    const max = available.get(itemId) ?? 0;
    if (!Number.isInteger(quantity) || quantity < 0) return;
    requestId.current = null;
    checkout.reset();
    setQuantities(current => ({
      ...current,
      [itemId]: Math.min(quantity, max),
    }));
  }

  function resetSelection() {
    requestId.current = null;
    checkout.reset();
    setQuantities({});
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!total || !locationId || blocked || checkout.isPending) return;
    requestId.current ??= crypto.randomUUID();
    checkout.mutate({
      locationId,
      requestId: requestId.current,
      items: selection,
    });
  }

  return (
    <InventoryDialog
      title="Material mitnehmen"
      description="Die Ausleihe wird auf deinem Konto erfasst."
      onClose={onClose}
      pending={checkout.isPending}
      wide
    >
      <form className="space-y-4" onSubmit={submit} noValidate>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-2">
            <Label htmlFor="inventory-checkout-location">Lagerort</Label>
            <Select
              disabled={checkout.isPending}
              value={String(locationId)}
              onValueChange={value => {
                setLocationId(Number(value));
                resetSelection();
              }}
            >
              <SelectTrigger
                id="inventory-checkout-location"
                className="w-full data-[size=default]:h-10"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {inventory.locations.map(location => (
                  <SelectItem key={location.id} value={String(location.id)}>
                    {location.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="inventory-checkout-search">Suche</Label>
            <SearchField
              id="inventory-checkout-search"
              label="Gegenstand suchen"
              value={search}
              onChange={setSearch}
            />
          </div>
        </div>

        {visibleItems.length > 0 ? (
          <ul className="max-h-[42dvh] divide-y overflow-y-auto overscroll-contain rounded-xl border bg-card">
            {visibleItems.map(item => {
              const max = available.get(item.id) ?? 0;
              const quantity = quantities[item.id] ?? 0;
              return (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-3"
                >
                  <div className="min-w-0 basis-32 grow">
                    <p className="font-medium [overflow-wrap:anywhere]">
                      <SearchHighlight text={item.name} query={search} />
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {numberFormat.format(max)} verfügbar
                    </p>
                  </div>
                  <div className="flex items-center gap-1 sm:gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={`Ein Stück weniger von ${item.name}`}
                      disabled={checkout.isPending || quantity <= 0}
                      onClick={() => changeQuantity(item.id, quantity - 1)}
                    >
                      <Minus />
                    </Button>
                    <Input
                      type="number"
                      className="w-16 text-center tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      aria-label={`Anzahl ${item.name}`}
                      inputMode="numeric"
                      min={0}
                      max={max}
                      step={1}
                      value={quantity || ''}
                      placeholder="0"
                      disabled={
                        checkout.isPending || (max === 0 && quantity === 0)
                      }
                      onChange={event =>
                        changeQuantity(item.id, Number(event.target.value))
                      }
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={`Ein Stück mehr von ${item.name}`}
                      disabled={checkout.isPending || quantity >= max}
                      onClick={() => changeQuantity(item.id, quantity + 1)}
                    >
                      <Plus />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {search.trim()
              ? 'Keine verfügbaren Gegenstände passen zur Suche.'
              : 'An diesem Lagerort ist gerade kein Material verfügbar.'}
          </p>
        )}

        {total > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-primary/8 px-3 py-2 text-sm">
            <p aria-live="polite" className="font-medium tabular-nums">
              {numberFormat.format(total)} Stück ausgewählt
            </p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={checkout.isPending}
              onClick={resetSelection}
            >
              Auswahl leeren
            </Button>
          </div>
        )}
        <InventoryFormError
          message={
            retrying
              ? 'Die Bestätigung der Ausleihe fehlt. Du kannst dieselbe Auswahl erneut senden.'
              : blocked
                ? 'Der Bestand hat sich geändert. Passe die Auswahl an.'
                : checkout.error?.message
          }
        />
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={checkout.isPending}
          >
            Abbrechen
          </Button>
          <Button
            type="submit"
            disabled={checkout.isPending || !total || blocked}
          >
            <ArrowUpRight />
            {checkout.isPending ? 'Wird erfasst …' : 'Mitnehmen'}
          </Button>
        </DialogFooter>
      </form>
    </InventoryDialog>
  );
}

const shortDate = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium' });

export function InventoryLoans({
  title,
  loans,
  locations,
  own = false,
}: {
  title: string;
  loans: InventoryLoan[];
  locations: Inventory['locations'];
  own?: boolean;
}) {
  const [confirmLoan, setConfirmLoan] = useState<InventoryLoan | null>(null);
  const utils = trpc.useUtils();
  const returnLoan = trpc.inventory.returnLoan.useMutation({
    onSuccess: async () => {
      await utils.inventory.list.invalidate();
      setConfirmLoan(null);
      toast.success('Rückgabe erfasst');
    },
    onError: error => {
      if (own) toast.error(error.message);
    },
  });

  if (loans.length === 0) return null;

  const rows = (
    <ul className="divide-y">
      {loans.map(loan => {
        const location = locations.find(entry => entry.id === loan.locationId);
        const pending =
          returnLoan.isPending && returnLoan.variables?.id === loan.id;
        return (
          <li
            key={loan.id}
            className="flex flex-col items-start gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5"
          >
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold [overflow-wrap:anywhere]">
                {own ? location?.name : loan.borrowerName}
                {!own && location && (
                  <span className="ml-2 font-normal text-muted-foreground">
                    {location.name}
                  </span>
                )}
              </p>
              <p className="text-sm [overflow-wrap:anywhere]">
                {loan.items
                  .map(
                    item =>
                      `${numberFormat.format(item.quantity)} × ${item.name}`,
                  )
                  .join(', ')}
              </p>
              <p className="text-xs text-muted-foreground">
                {shortDate.format(loan.createdAt)}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              variant={own ? 'default' : 'outline'}
              disabled={returnLoan.isPending}
              onClick={() => {
                if (own) returnLoan.mutate({ id: loan.id });
                else {
                  returnLoan.reset();
                  setConfirmLoan(loan);
                }
              }}
            >
              <ArrowDownLeft />
              {pending
                ? 'Wird erfasst …'
                : own
                  ? 'Alles zurückgebracht'
                  : 'Rückgabe erfassen'}
            </Button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      {own ? (
        <section
          className="overflow-hidden rounded-xl border border-primary/20 bg-card"
          aria-label={title}
        >
          <h2 className="flex items-center gap-2 border-b border-primary/15 bg-primary/8 px-4 py-3 text-base font-semibold sm:px-5">
            <ArrowDownLeft className="size-4 text-primary" aria-hidden="true" />
            {title}
          </h2>
          {rows}
        </section>
      ) : (
        <details className="group overflow-hidden rounded-xl border bg-card">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3.5 font-semibold outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-ring sm:px-5 [&::-webkit-details-marker]:hidden">
            <span>
              {title}{' '}
              <span className="ml-1 text-sm font-normal text-muted-foreground">
                ({loans.length})
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 text-muted-foreground motion-safe:transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="border-t">{rows}</div>
        </details>
      )}
      {confirmLoan && (
        <InventoryConfirmation
          title="Rückgabe bestätigen?"
          description={`Das gesamte Material von «${confirmLoan.borrowerName}» wird am ursprünglichen Lagerort wieder verfügbar.`}
          label="Rückgabe erfassen"
          pending={returnLoan.isPending}
          error={returnLoan.error?.message}
          onClose={() => setConfirmLoan(null)}
          onConfirm={() => returnLoan.mutate({ id: confirmLoan.id })}
        />
      )}
    </>
  );
}
