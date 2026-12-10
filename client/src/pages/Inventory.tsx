import { useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  Boxes,
  CircleAlert,
  Download,
  Ellipsis,
  MapPin,
  Package,
  Pencil,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/_core/hooks/useAuth';
import { AccessState, SignInRequired } from '@/components/AccessState';
import { SearchField } from '@/components/SearchField';
import {
  normalizeSearchValue,
  SearchHighlight,
} from '@/components/SearchHighlight';
import { SEO } from '@/components/SEO';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import {
  INVENTORY_CONDITION_LABELS,
  type InventoryCondition,
} from '@shared/inventory';
import { downloadInventoryCsv } from './inventory/csv';
import { InventoryConfirmation } from './inventory/dialogs';
import { InventorySettings, ItemEditor } from './inventory/InventoryEditors';
import { CheckoutDialog, InventoryLoans } from './inventory/InventoryLoans';
import {
  numberFormat,
  type Inventory,
  type InventoryItem,
} from './inventory/types';

const conditionColors: Record<InventoryCondition, string> = {
  ready: 'border-success/30 bg-success/10 text-primary dark:text-success',
  needs_attention:
    'border-warning/35 bg-warning/12 text-warning-foreground dark:text-warning',
  damaged: 'border-destructive/25 bg-destructive/10 text-destructive',
};

type InventoryOverlay =
  | { kind: 'settings' | 'new-location' | 'new-item' | 'checkout' }
  | { kind: 'edit-item' | 'archive-item'; item: InventoryItem };

function retryInventoryQuery(
  failureCount: number,
  error: { data?: { code: string } | null },
) {
  return (
    failureCount < 2 &&
    error.data?.code !== 'FORBIDDEN' &&
    error.data?.code !== 'UNAUTHORIZED'
  );
}

export default function InventoryPage() {
  const { user, loading: authLoading } = useAuth();
  const permissions = trpc.permissions.getMyPermissions.useQuery(undefined, {
    enabled: Boolean(user),
    staleTime: 30_000,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
    retry: retryInventoryQuery,
  });
  const canManage = Boolean(
    user && permissions.data?.includes('manage_inventory'),
  );
  const query = trpc.inventory.list.useQuery(undefined, {
    enabled: canManage,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
    retry: retryInventoryQuery,
  });
  const accessErrors = [permissions.error?.data?.code, query.error?.data?.code];
  const signedOut = !user || accessErrors.includes('UNAUTHORIZED');
  const accessDenied = accessErrors.includes('FORBIDDEN');

  return (
    <div className="container">
      <SEO
        title="Vereinsinventar"
        description="Interne Materialverwaltung von Jogge di Balla"
        noIndex
      />
      {authLoading ||
      (user && permissions.isLoading) ||
      (canManage && query.isLoading) ? (
        <div
          className="space-y-5 py-8 md:py-12"
          role="status"
          aria-label="Inventar wird geladen"
        >
          <Skeleton className="h-20 max-w-sm rounded-xl" />
          <Skeleton className="h-38 rounded-xl" />
          <Skeleton className="h-52 rounded-xl" />
        </div>
      ) : signedOut ? (
        <SignInRequired description="Melde dich an, um das Vereinsinventar zu öffnen." />
      ) : permissions.isError && !permissions.data && !accessDenied ? (
        <AccessState
          icon={ShieldAlert}
          title="Berechtigung nicht verfügbar"
          description="Die Inventarberechtigung konnte nicht geprüft werden."
        >
          <Button variant="outline" onClick={() => void permissions.refetch()}>
            Erneut versuchen
          </Button>
        </AccessState>
      ) : accessDenied || !canManage ? (
        <AccessState
          icon={ShieldAlert}
          title="Keine Berechtigung"
          description="Deine Rolle hat keinen Zugriff auf das Vereinsinventar."
        />
      ) : query.data ? (
        <InventoryWorkspace
          inventory={query.data}
          userId={user.id}
          key={user.id}
        />
      ) : (
        <AccessState
          icon={CircleAlert}
          title="Inventar konnte nicht geladen werden"
          description={query.error?.message ?? 'Bitte versuche es erneut.'}
        >
          <Button variant="outline" onClick={() => void query.refetch()}>
            Erneut versuchen
          </Button>
        </AccessState>
      )}
    </div>
  );
}

function InventoryWorkspace({
  inventory,
  userId,
}: {
  inventory: Inventory;
  userId: number;
}) {
  const [locationFilter, setLocationFilter] = useState<number>();
  const [categoryFilter, setCategoryFilter] = useState<number>();
  const [search, setSearch] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [overlay, setOverlay] = useState<InventoryOverlay | null>(null);
  const utils = trpc.useUtils();
  const archiveItem = trpc.inventory.archiveItem.useMutation({
    onSuccess: () => {
      void utils.inventory.list.invalidate();
      toast.success('Gegenstand archiviert');
      setOverlay(null);
    },
  });

  const { locations, categories, items, loans } = inventory;
  const locationNames = new Map(
    locations.map(location => [location.id, location.name]),
  );
  const categoryNames = new Map(
    categories.map(category => [category.id, category.name]),
  );
  const selectedLocation = locations.find(
    location => location.id === locationFilter,
  );
  const selectedCategory = categories.find(
    category => category.id === categoryFilter,
  );
  const availableByLocation = new Map<number, number>();
  const totalByLocation = new Map<number, number>();
  let totalStock = 0;
  let totalAvailable = 0;
  for (const item of items) {
    for (const stock of item.stock) {
      availableByLocation.set(
        stock.locationId,
        (availableByLocation.get(stock.locationId) ?? 0) + stock.available,
      );
      totalByLocation.set(
        stock.locationId,
        (totalByLocation.get(stock.locationId) ?? 0) + stock.quantity,
      );
      totalStock += stock.quantity;
      totalAvailable += stock.available;
    }
  }
  const searchText = normalizeSearchValue(search.trim());
  const ownLoans = loans.filter(loan => loan.borrowerId === userId);
  const otherLoans = loans.filter(loan => loan.borrowerId !== userId);
  const visibleItems = items.filter(
    item =>
      (!selectedLocation ||
        item.stock.some(stock => stock.locationId === selectedLocation.id)) &&
      (!selectedCategory || item.categoryIds.includes(selectedCategory.id)) &&
      (!searchText ||
        [item.name, item.notes].some(
          field => field && normalizeSearchValue(field).includes(searchText),
        )),
  );

  function closeOverlay() {
    setOverlay(null);
  }

  function resetFilters() {
    setSearch('');
    setLocationFilter(undefined);
    setCategoryFilter(undefined);
  }

  function toggleMobileSearch() {
    setMobileSearchOpen(!mobileSearchOpen);
    if (mobileSearchOpen) setSearch('');
    else
      requestAnimationFrame(() =>
        document.getElementById('inventory-search')?.focus(),
      );
  }

  return (
    <div className="space-y-7 py-8 md:space-y-8 md:py-12">
      <header className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-end">
        <div className="flex items-center gap-3.5 sm:gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary sm:size-14">
            <Boxes
              className="size-6 sm:size-7"
              aria-hidden="true"
              strokeWidth={1.75}
            />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
              Vereinsinventar
            </h1>
            <p className="mt-1 text-sm text-muted-foreground sm:text-base">
              Wo unser Material liegt und wer es gerade ausgeliehen hat.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => downloadInventoryCsv(inventory)}
            disabled={items.length === 0}
          >
            <Download /> CSV exportieren
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setOverlay({ kind: 'settings' })}
          >
            <Settings2 /> Verwalten
          </Button>
        </div>
      </header>

      <InventoryLoans
        title="Meine Ausleihen"
        loans={ownLoans}
        locations={locations}
        own
      />

      <section
        className="space-y-3"
        aria-labelledby="inventory-locations-title"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="inventory-locations-title"
            className="text-lg font-semibold tracking-tight"
          >
            Lagerorte
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-primary"
            onClick={() => setOverlay({ kind: 'new-location' })}
          >
            <Plus /> Lagerort hinzufügen
          </Button>
        </div>
        {locations.length === 0 ? (
          <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-5 text-sm text-muted-foreground">
            Lege einen Lagerort an, um den ersten Gegenstand zu erfassen.
          </p>
        ) : (
          <fieldset
            className="grid grid-cols-2 gap-2.5 lg:grid-cols-3 xl:grid-cols-4"
            aria-label="Nach Lagerort filtern"
          >
            <LocationCard
              name="Alle Lagerorte"
              selected={!selectedLocation}
              available={totalAvailable}
              quantity={totalStock}
              all
              onClick={() => setLocationFilter(undefined)}
            />
            {locations.map(location => (
              <LocationCard
                key={location.id}
                name={location.name}
                selected={selectedLocation?.id === location.id}
                available={availableByLocation.get(location.id) ?? 0}
                quantity={totalByLocation.get(location.id) ?? 0}
                onClick={() => setLocationFilter(location.id)}
              />
            ))}
          </fieldset>
        )}
      </section>

      <section className="space-y-3" aria-labelledby="inventory-items-title">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div className="min-w-0">
            <h2
              className="text-lg font-semibold tracking-tight"
              id="inventory-items-title"
            >
              Gegenstände
            </h2>
            {selectedLocation?.notes && (
              <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {selectedLocation.notes}
              </p>
            )}
          </div>
          {locations.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {items.length > 0 && (
                <Button
                  type="button"
                  variant={mobileSearchOpen ? 'secondary' : 'outline'}
                  size="icon"
                  className="sm:hidden"
                  aria-label={
                    mobileSearchOpen ? 'Suche schliessen' : 'Suche öffnen'
                  }
                  aria-expanded={mobileSearchOpen}
                  aria-controls="inventory-search-panel"
                  onClick={toggleMobileSearch}
                >
                  {mobileSearchOpen ? <X /> : <Search />}
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="max-sm:size-9 max-sm:p-0"
                aria-label="Gegenstand hinzufügen"
                onClick={() => setOverlay({ kind: 'new-item' })}
              >
                <Plus />{' '}
                <span className="hidden sm:inline">Gegenstand hinzufügen</span>
              </Button>
              <Button
                type="button"
                disabled={
                  (selectedLocation
                    ? (availableByLocation.get(selectedLocation.id) ?? 0)
                    : totalAvailable) === 0
                }
                onClick={() => setOverlay({ kind: 'checkout' })}
              >
                <ArrowUpRight /> Mitnehmen
              </Button>
            </div>
          )}
        </div>

        {items.length > 0 && (
          <div
            className={cn(
              'gap-2.5',
              mobileSearchOpen || categories.length > 0
                ? 'grid'
                : 'hidden sm:grid',
              categories.length > 0 &&
                'sm:grid-cols-[minmax(0,1fr)_minmax(12rem,16rem)]',
            )}
          >
            <div
              id="inventory-search-panel"
              className={cn(!mobileSearchOpen && 'hidden sm:block')}
            >
              <SearchField
                id="inventory-search"
                label="Inventar durchsuchen"
                placeholder="Gegenstand suchen"
                value={search}
                onChange={setSearch}
              />
            </div>
            {categories.length > 0 && (
              <Select
                value={selectedCategory ? String(selectedCategory.id) : 'all'}
                onValueChange={value =>
                  setCategoryFilter(value === 'all' ? undefined : Number(value))
                }
              >
                <SelectTrigger
                  className="w-full data-[size=default]:h-10"
                  aria-label="Kategorie filtern"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Alle Kategorien</SelectItem>
                  {categories.map(category => (
                    <SelectItem key={category.id} value={String(category.id)}>
                      {category.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        )}

        {visibleItems.length === 0 ? (
          <div className="grid justify-items-center gap-2 rounded-xl border bg-card px-4 py-9 text-center shadow-sm">
            <Package
              className="mb-1 size-6 text-primary"
              aria-hidden="true"
              strokeWidth={1.75}
            />
            <p className="font-semibold">
              {items.length > 0
                ? 'Keine Gegenstände gefunden'
                : 'Hier ist noch Platz fürs Vereinsmaterial.'}
            </p>
            {items.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetFilters}
              >
                Filter zurücksetzen
              </Button>
            ) : (
              locations.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setOverlay({ kind: 'new-item' })}
                >
                  Ersten Gegenstand hinzufügen
                </Button>
              )
            )}
          </div>
        ) : (
          <ul className="divide-y overflow-hidden rounded-xl border bg-card shadow-sm">
            {visibleItems.map(item => (
              <InventoryRow
                key={item.id}
                item={item}
                search={search}
                locationFilter={selectedLocation?.id}
                locationNames={locationNames}
                categoryNames={categoryNames}
                onEdit={() => setOverlay({ kind: 'edit-item', item })}
                onArchive={() => {
                  archiveItem.reset();
                  setOverlay({ kind: 'archive-item', item });
                }}
              />
            ))}
          </ul>
        )}
      </section>

      <InventoryLoans
        title="Weitere offene Ausleihen"
        loans={otherLoans}
        locations={locations}
      />

      {(overlay?.kind === 'settings' || overlay?.kind === 'new-location') && (
        <InventorySettings
          inventory={inventory}
          addLocation={overlay.kind === 'new-location'}
          onClose={closeOverlay}
        />
      )}
      {(overlay?.kind === 'new-item' || overlay?.kind === 'edit-item') && (
        <ItemEditor
          inventory={inventory}
          initialLocationId={selectedLocation?.id}
          item={overlay.kind === 'edit-item' ? overlay.item : undefined}
          onClose={closeOverlay}
        />
      )}
      {overlay?.kind === 'checkout' && (
        <CheckoutDialog
          inventory={inventory}
          initialLocationId={
            selectedLocation?.id ??
            locations.find(
              location => (availableByLocation.get(location.id) ?? 0) > 0,
            )?.id
          }
          onClose={closeOverlay}
        />
      )}
      {overlay?.kind === 'archive-item' && (
        <InventoryConfirmation
          title={`«${overlay.item.name}» archivieren?`}
          description="Der Gegenstand verschwindet mit seinem Bestand aus der Übersicht. Offene Ausleihen müssen zuerst zurückgegeben werden."
          label="Archivieren"
          destructive
          pending={archiveItem.isPending}
          error={archiveItem.error?.message}
          onClose={closeOverlay}
          onConfirm={() =>
            archiveItem.mutate({
              id: overlay.item.id,
              revision: overlay.item.revision,
            })
          }
        />
      )}
    </div>
  );
}

function LocationCard({
  name,
  selected,
  available,
  quantity,
  all = false,
  onClick,
}: {
  name: string;
  selected: boolean;
  available: number;
  quantity: number;
  all?: boolean;
  onClick: () => void;
}) {
  const Icon = all ? Boxes : MapPin;
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        'group flex min-h-18 min-w-0 items-start gap-3 rounded-xl border px-3.5 py-3 text-left outline-none hover:border-primary/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-safe:transition-colors',
        selected ? 'border-primary/55 bg-primary/8' : 'border-border bg-card',
      )}
      onClick={onClick}
    >
      <span
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-lg',
          selected
            ? 'bg-primary/14 text-primary'
            : 'bg-muted text-muted-foreground group-hover:text-primary',
        )}
      >
        <Icon className="size-4" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block text-sm font-semibold [overflow-wrap:anywhere]">
          {name}
        </span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {numberFormat.format(available)} von {numberFormat.format(quantity)}{' '}
          verfügbar
        </span>
      </span>
    </button>
  );
}

function InventoryRow({
  item,
  search,
  locationFilter,
  locationNames,
  categoryNames,
  onEdit,
  onArchive,
}: {
  item: InventoryItem;
  search: string;
  locationFilter?: number;
  locationNames: Map<number, string>;
  categoryNames: Map<number, string>;
  onEdit: () => void;
  onArchive: () => void;
}) {
  const stocks =
    locationFilter === undefined
      ? item.stock
      : item.stock.filter(stock => stock.locationId === locationFilter);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 px-3.5 py-3.5 sm:px-5 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto] md:items-start">
      <div className="min-w-0">
        <h3 className="font-semibold text-primary [overflow-wrap:anywhere]">
          <SearchHighlight text={item.name} query={search} />
        </h3>
        {item.notes && (
          <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">
            <SearchHighlight text={item.notes} query={search} />
          </p>
        )}
        {(item.condition || item.categoryIds.length > 0) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {item.condition && (
              <Badge
                variant="outline"
                className={conditionColors[item.condition]}
              >
                {INVENTORY_CONDITION_LABELS[item.condition]}
              </Badge>
            )}
            {item.categoryIds.map(
              id =>
                categoryNames.has(id) && (
                  <Badge
                    key={id}
                    variant="secondary"
                    className="max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  >
                    {categoryNames.get(id)}
                  </Badge>
                ),
            )}
          </div>
        )}
      </div>
      <div className="col-start-2 row-start-1 justify-self-end md:col-start-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Aktionen für ${item.name}`}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil /> Bearbeiten
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onArchive}>
              <Archive /> Archivieren
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ul
        aria-label={`Bestand von ${item.name}`}
        className="col-span-2 grid gap-1.5 md:col-span-1 md:col-start-2 md:row-start-1"
      >
        {stocks.map(stock => (
          <li
            key={stock.locationId}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-lg bg-muted/60 px-2.5 py-1.5 text-sm"
          >
            <span className="inline-flex min-w-0 items-baseline gap-1.5 [overflow-wrap:anywhere]">
              <MapPin
                aria-hidden="true"
                className="size-3.5 shrink-0 self-center text-muted-foreground"
              />{' '}
              {locationNames.get(stock.locationId)}
            </span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
              {numberFormat.format(stock.available)} von{' '}
              {numberFormat.format(stock.quantity)} verfügbar
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}
