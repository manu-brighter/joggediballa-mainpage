import { useEffect, useRef } from 'react';
import { Camera, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InventoryFormError } from './dialogs';

export type PhotoChange =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'replace'; file: File; previewUrl: string };

export function ItemPhotoField({
  photoUrl,
  change,
  onChange,
  error,
  disabled,
}: {
  photoUrl?: string | null;
  change: PhotoChange;
  onChange: (change: PhotoChange) => void;
  error?: string;
  disabled: boolean;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const previewUrl = change.kind === 'replace' ? change.previewUrl : undefined;
  const shownPhoto = change.kind === 'remove' ? null : (previewUrl ?? photoUrl);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  return (
    <div className="space-y-2">
      <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3 py-2">
        {shownPhoto ? (
          <a
            href={shownPhoto}
            target="_blank"
            rel="noreferrer"
            aria-label="Foto öffnen"
            className="shrink-0 rounded-md focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={shownPhoto}
              alt=""
              className="size-9 rounded-md bg-muted object-cover"
            />
          </a>
        ) : (
          <Camera
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
        )}
        <div className="min-w-16 flex-1">
          <p className="text-sm font-medium">
            Foto{' '}
            {!shownPhoto && change.kind === 'keep' && (
              <span className="font-normal text-muted-foreground">
                optional
              </span>
            )}
          </p>
          {change.kind === 'replace' && (
            <p
              className="truncate text-xs text-muted-foreground"
              title={change.file.name}
            >
              {change.file.name}
            </p>
          )}
          {change.kind === 'remove' && (
            <p className="text-xs text-muted-foreground">
              Wird beim Speichern entfernt
            </p>
          )}
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          aria-label="Foto auswählen"
          hidden
          disabled={disabled}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file)
              onChange({
                kind: 'replace',
                file,
                previewUrl: URL.createObjectURL(file),
              });
          }}
        />
        {change.kind === 'remove' ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onChange({ kind: 'keep' })}
          >
            Rückgängig
          </Button>
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={shownPhoto ? 'Foto ersetzen' : 'Foto hinzufügen'}
              disabled={disabled}
              onClick={() => fileInput.current?.click()}
            >
              {shownPhoto ? 'Ersetzen' : 'Hinzufügen'}
            </Button>
            {shownPhoto && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={
                  previewUrl ? 'Fotoauswahl verwerfen' : 'Foto entfernen'
                }
                className="text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/20"
                disabled={disabled}
                onClick={() =>
                  onChange({ kind: previewUrl ? 'keep' : 'remove' })
                }
              >
                {previewUrl ? <X /> : <Trash2 />}
              </Button>
            )}
          </div>
        )}
      </div>
      <InventoryFormError message={error} />
    </div>
  );
}
