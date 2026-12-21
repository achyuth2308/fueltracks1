import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

const fmtMoney = (n) =>
  `Rs. ${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const fmtDate = (d) => {
  if (!d) return '-';
  const s = String(d).slice(0, 10);
  const parts = s.split('-');
  if (parts.length !== 3) return s;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
};

const safeFile = (val, fallback) =>
  String(val || fallback)
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');

/**
 * Generates an A4 Lorry Receipt (LR / Bilty) PDF from a Trips Register record.
 */
export function generateLrBiltyPdf(trip, options = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const companyName = options.companyName || 'FUELTRACKS LOGISTICS';
  const companySub = options.companySub || 'Fleet Operations & Freight Dispatch';

  // Header band
  doc.setFillColor(15, 23, 42);
  doc.rect(14, 12, 182, 20, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(companyName, 18, 21);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(companySub, 18, 27);

  doc.setFontSize(11);
  doc.setFont('helvetica', 'bold');
  doc.text('LORRY RECEIPT (LR / BILTY)', 192, 20, { align: 'right' });
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`LR / Trip No: ${trip.trip_code || '-'}`, 192, 26, { align: 'right' });

  doc.setTextColor(15, 23, 42);

  // Metadata & Route Table
  autoTable(doc, {
    startY: 36,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [['Consignment & Dispatch Details', 'Vehicle & Route Details']],
    body: [
      [
        `LR / Trip Code: ${trip.trip_code || '-'}\nDate: ${fmtDate(trip.trip_date)}\nParty / Consignor: ${trip.party_name || '-'}\nPayment Basis: ${trip.payment_type || 'To be billed'}\nPOD Status: ${trip.pod_status || 'Pending'}`,
        `Vehicle No: ${trip.vehicle_number || '-'}\nDriver: ${trip.driver_name || '-'}\nFrom: ${trip.from_location || '-'}\nTo: ${trip.to_location || '-'} (${Number(trip.distance_km || 0)} km)`,
      ],
    ],
  });

  const freight = Number(trip.freight_amount || 0);
  const advance = Number(trip.advance_amount || 0);
  const toCollect = trip.to_collect != null ? Number(trip.to_collect) : Math.max(0, freight - advance);

  // Goods & Freight Breakup
  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 6,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['Description / Material', 'Ref / E-Way Bill', 'Weight (MT)', 'Freight', 'Advance', 'Balance']],
    body: [
      [
        trip.custom_field_1 || 'General Goods / Freight',
        trip.custom_field_2 || '-',
        `${Number(trip.load_tonnes || 0).toFixed(2)}`,
        fmtMoney(freight),
        fmtMoney(advance),
        fmtMoney(toCollect),
      ],
    ],
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const finalY = doc.lastAutoTable.finalY + 10;

  // Terms & POD Signatory block
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Terms & Conditions:', 14, finalY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text('1. Goods carried at owner/consignor risk unless insured separately.', 14, finalY + 5);
  doc.text('2. Any shortage/damage must be noted on the POD at the time of delivery.', 14, finalY + 10);

  doc.setTextColor(15, 23, 42);
  doc.rect(14, finalY + 18, 86, 26);
  doc.rect(110, finalY + 18, 86, 26);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Receiver / Consignee POD Signature', 18, finalY + 24);
  doc.setFont('helvetica', 'normal');
  doc.text('Date & Stamp:', 18, finalY + 40);

  doc.setFont('helvetica', 'bold');
  doc.text(`For ${companyName}`, 114, finalY + 24);
  doc.setFont('helvetica', 'normal');
  doc.text('Authorized Signatory / Driver', 114, finalY + 40);

  doc.save(`LR_${safeFile(trip.trip_code, 'Bilty')}.pdf`);
}

/**
 * Generates an A4 GST Freight Tax Invoice PDF from a Party Ledger bill record.
 */
export function generateFreightInvoicePdf(bill, party = null, settings = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const companyName = settings.company_name || 'Your Transport Company';
  const companyGstin = settings.company_gstin || '-';
  const companyAddress = settings.company_address || '-';

  // Header
  doc.setFillColor(30, 27, 75);
  doc.rect(14, 12, 182, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(companyName, 18, 21);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`GSTIN: ${companyGstin}`, 18, 27);
  doc.text(String(companyAddress).slice(0, 75), 18, 32);

  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text('FREIGHT TAX INVOICE', 192, 21, { align: 'right' });
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(`Bill No: ${bill.bill_no || '-'}`, 192, 28, { align: 'right' });
  doc.text(`Date: ${fmtDate(bill.bill_date)}`, 192, 33, { align: 'right' });

  doc.setTextColor(15, 23, 42);

  const gstPct = Number(bill.gst_pct || 0);
  const freightAmt = Number(bill.freight_amount || 0);
  const otherAmt = Number(bill.other_amount || 0);
  const taxable = freightAmt + otherAmt;
  const gstAmt = (taxable * gstPct) / 100;
  const totalAmt = Number(bill.bill_total ?? taxable + gstAmt);
  const receivedTds = Number(bill.received_tds || 0);
  const balance = Number(bill.balance ?? Math.max(0, totalAmt - receivedTds));

  // Bill To & Invoice Meta
  autoTable(doc, {
    startY: 40,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold' },
    head: [['Bill To (Party)', 'Invoice Summary']],
    body: [
      [
        `Name: ${party?.name || bill.party_name || '-'}\nGSTIN: ${party?.gstin || '-'}\nPAN: ${party?.pan || '-'}\nPhone: ${party?.phone || '-'}\nAddress: ${party?.address || '-'}`,
        `Invoice No: ${bill.bill_no || '-'}\nBill Date: ${fmtDate(bill.bill_date)}\nDue Date: ${fmtDate(bill.due_date)}\nTax Mode: ${gstPct === 0 ? 'RCM / Exempt (0%)' : `Forward Charge (${gstPct}% GST)`}\nStatus: ${bill.status || 'Open'}`,
      ],
    ],
  });

  // Billing Line Items
  const lineRows = [
    ['1', `Freight Charges (LR / Trips: ${bill.trips_lr || '-'})`, fmtMoney(freightAmt)],
  ];
  if (otherAmt > 0) {
    lineRows.push(['2', 'Loading / Detention / Other Charges', fmtMoney(otherAmt)]);
  }

  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 6,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 27, 75], textColor: [255, 255, 255], fontStyle: 'bold' },
    head: [['#', 'Particulars', 'Amount']],
    body: lineRows,
    columnStyles: {
      0: { cellWidth: 14, halign: 'center' },
      2: { cellWidth: 46, halign: 'right', fontStyle: 'bold' },
    },
  });

  // Totals Summary Table
  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 4,
    theme: 'plain',
    styles: { fontSize: 9, cellPadding: 2, textColor: [15, 23, 42] },
    margin: { left: 112 },
    body: [
      ['Taxable Value', fmtMoney(taxable)],
      [`GST (${gstPct}%)`, fmtMoney(gstAmt)],
      ['Invoice Total', fmtMoney(totalAmt)],
      ['Received + TDS', fmtMoney(receivedTds)],
      ['Balance Due', fmtMoney(balance)],
    ],
    columnStyles: {
      0: { fontStyle: 'bold' },
      1: { halign: 'right', fontStyle: 'bold' },
    },
  });

  const y = doc.lastAutoTable.finalY + 10;
  doc.setFontSize(8.5);
  if (settings.bank_details) {
    doc.setFont('helvetica', 'bold');
    doc.text('Bank Details for NEFT / RTGS:', 14, y);
    doc.setFont('helvetica', 'normal');
    doc.text(String(settings.bank_details), 14, y + 5, { maxWidth: 110 });
  }
  if (bill.notes) {
    doc.setFont('helvetica', 'bold');
    doc.text('Notes:', 14, y + 14);
    doc.setFont('helvetica', 'normal');
    doc.text(String(bill.notes), 14, y + 19, { maxWidth: 110 });
  }

  doc.setFont('helvetica', 'bold');
  doc.text(`For ${companyName}`, 192, y + 6, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text('Authorized Signatory', 192, y + 24, { align: 'right' });

  doc.save(`Invoice_${safeFile(bill.bill_no, 'FreightBill')}.pdf`);
}
