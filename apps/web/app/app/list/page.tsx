import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

export default function ListStockPage() {
  redirect('/app/stellar-coming-soon');
}
