import type { ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function InventoryDialog({
  title,
  description,
  onClose,
  pending = false,
  wide = false,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  pending?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent
        {...(!description && { 'aria-describedby': undefined })}
        className={cn(
          'max-h-[calc(100dvh-2rem)] overflow-y-auto',
          wide && 'sm:max-w-2xl',
        )}
        showCloseButton={!pending}
        onEscapeKeyDown={event => {
          if (pending) event.preventDefault();
        }}
        onPointerDownOutside={event => {
          if (pending) event.preventDefault();
        }}
      >
        <DialogHeader className="pr-5">
          <DialogTitle className="[overflow-wrap:anywhere]">
            {title}
          </DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function InventoryConfirmation({
  title,
  description,
  label,
  pending,
  error,
  destructive = false,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  label: string;
  pending: boolean;
  error?: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={open => {
        if (!open && !pending) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="[overflow-wrap:anywhere]">
            {title}
          </AlertDialogTitle>
          <AlertDialogDescription className="[overflow-wrap:anywhere]">
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <InventoryFormError message={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Abbrechen</AlertDialogCancel>
          <Button
            disabled={pending}
            variant={destructive ? 'destructive' : 'default'}
            onClick={onConfirm}
          >
            {pending ? 'Wird gespeichert …' : label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function InventoryFormError({ message }: { message?: string }) {
  return message ? (
    <p
      role="alert"
      className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {message}
    </p>
  ) : null;
}
