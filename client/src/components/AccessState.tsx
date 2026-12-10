import type { ReactNode } from 'react';
import { LockKeyhole, LogIn, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { getLoginUrl } from '@/const';

export function AccessState({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <section className="grid min-h-[min(70svh,58rem)] place-items-center py-8 sm:py-12">
      <Card className="relative isolate w-full max-w-xl overflow-hidden border-primary/20 py-0">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-40 bg-linear-to-b from-primary/12 to-transparent"
        >
          <div className="brand-pattern-sm size-full opacity-[0.1] [mask-image:linear-gradient(black,transparent)] dark:opacity-20" />
        </div>
        <CardContent className="flex flex-col items-center px-6 py-9 text-center sm:px-12 sm:py-12">
          <div className="mb-5 grid size-16 place-items-center rounded-2xl border border-primary/25 bg-card text-primary shadow-sm">
            <Icon className="size-7" aria-hidden="true" strokeWidth={1.75} />
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {title}
          </h1>
          <p className="mt-2.5 max-w-sm text-balance text-muted-foreground">
            {description}
          </p>
          {children && <div className="mt-6">{children}</div>}
        </CardContent>
      </Card>
    </section>
  );
}

export function SignInRequired({ description }: { description: string }) {
  return (
    <AccessState
      icon={LockKeyhole}
      title="Anmeldung erforderlich"
      description={description}
    >
      <Button asChild size="lg">
        <a href={getLoginUrl()}>
          <LogIn aria-hidden="true" /> Mit Google anmelden
        </a>
      </Button>
    </AccessState>
  );
}
