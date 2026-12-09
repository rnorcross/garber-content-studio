import { redirect } from 'next/navigation';

// The body shop overview now lives in the studio-wide Overview.
export default function BodyShopOverview() {
  redirect('/overview');
}
