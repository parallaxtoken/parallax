import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default async function CrossChainBuyPage({
  searchParams,
}: {
  searchParams: Promise<{ ticker?: string }>;
}) {
  const { ticker } = await searchParams;
  const clean = ticker?.trim().toUpperCase();
  if (clean && /^[A-Z]{1,6}$/.test(clean)) {
    redirect(`/app/t/${clean}`);
  }
  redirect('/app');
}
