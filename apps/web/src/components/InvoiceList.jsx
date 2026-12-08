import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Download, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const money = (n, currency) =>
  `${currency === 'INR' ? '₹' : '$'}${Number(n).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Paid purchases with a downloadable PDF invoice each. Rendered on Billing; hides itself
// until the user has at least one paid purchase.
export default function InvoiceList() {
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    let live = true;
    api.get('/payments/invoices')
      .then(({ data }) => live && setItems(Array.isArray(data?.items) ? data.items : []))
      .catch(() => live && setItems([]));
    return () => { live = false; };
  }, []);

  const download = async (inv) => {
    setBusy(inv.id);
    try {
      const res = await api.get(`/payments/invoices/${inv.id}/pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `IEMA-invoice-${String(inv.invoice_no || inv.id).replaceAll('/', '-')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      toast.error('Could not download the invoice. Please try again.');
    } finally { setBusy(null); }
  };

  if (!items || items.length === 0) return null;

  return (
    <section className="mt-10" data-testid="billing-invoices">
      <h2 className="font-display text-2xl font-medium">Invoices</h2>
      <p className="text-sm text-muted-foreground mt-1">A receipt for every payment. Download any time.</p>
      <ul className="mt-4 rounded-xl border border-border divide-y divide-border bg-card">
        {items.map((inv) => (
          <li key={inv.id} className="flex items-center gap-3 px-4 py-3" data-testid="billing-invoice-row">
            <FileText className="h-4 w-4 text-muted-foreground flex-shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium truncate">{inv.item} <span className="text-muted-foreground font-normal">· {inv.detail}</span></div>
              <div className="text-xs text-muted-foreground truncate">{inv.invoice_no} · {inv.date} · {inv.payment_method}</div>
            </div>
            <div className="text-sm font-medium tabular-nums whitespace-nowrap">{money(inv.total, inv.currency)}</div>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => download(inv)} disabled={busy === inv.id}
              aria-label={`Download invoice ${inv.invoice_no}`}>
              {busy === inv.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">PDF</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
