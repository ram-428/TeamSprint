'use client';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/** The issue open in the side drawer, kept in the URL as `?selected=KEY`. Pass null to close it. */
export function useSelectedIssue(): [string | null, (key: string | null) => void] {
  const router = useRouter(); const path = usePathname(); const sp = useSearchParams();
  const select = (key: string | null) => {
    const p = new URLSearchParams(sp.toString());
    if (key) p.set('selected', key); else p.delete('selected');
    router.replace(`${path}?${p}`, { scroll: false });
  };
  return [sp.get('selected'), select];
}
