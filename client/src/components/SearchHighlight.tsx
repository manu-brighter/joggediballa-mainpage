import { cn } from '@/lib/utils';

export function normalizeSearchValue(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('de-CH');
}

export function SearchHighlight({
  text,
  query,
  highlightClassName = 'bg-primary/20 ring-primary/30 dark:bg-primary/30',
}: {
  text: string;
  query: string;
  highlightClassName?: string;
}) {
  const normalizedQuery = normalizeSearchValue(query.trim());
  if (!normalizedQuery) return text;

  const value = text.normalize('NFC');
  const matchIndex = normalizeSearchValue(value).indexOf(normalizedQuery);
  if (matchIndex === -1) return text;
  const matchEnd = matchIndex + normalizedQuery.length;

  return (
    <>
      {value.slice(0, matchIndex)}
      <mark
        className={cn(
          'rounded-sm px-0.5 text-inherit ring-1',
          highlightClassName,
        )}
      >
        {value.slice(matchIndex, matchEnd)}
      </mark>
      {value.slice(matchEnd)}
    </>
  );
}
