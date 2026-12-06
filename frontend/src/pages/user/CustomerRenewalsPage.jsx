import * as XLSX from 'xlsx';
import { formatLocalDate, getVehicleExpiryStatus } from '../../utils/dateUtils';
import { Loader2, Truck, RefreshCw, Download } from 'lucide-react';
import { useVehicles } from '../../hooks/useVehicles';

const CustomerRenewalsPage = () => {
  const { vehicles, loading: vehiclesLoading } = useVehicles();

  const formatDate = (dateStr) => {
    if (!dateStr) return '-';
    return formatLocalDate(dateStr);
  };

  const getPlanText = (vehicle, status) => {
    if (!vehicle.licence_expire_date && !vehicle.metadata?.plan_duration_months) {
      return '-';
    }
    return status.durationMonths >= 11
      ? '1 Year Plan'
      : `${status.durationMonths} Month Plan`;
  };

  const getPriceText = (vehicle) => {
    const renPrice = vehicle.metadata?.renewal_price !== undefined && vehicle.metadata?.renewal_price !== null
      ? parseFloat(vehicle.metadata.renewal_price)
      : null;
    const discPrice = vehicle.metadata?.discount_price !== undefined && vehicle.metadata?.discount_price !== null && vehicle.metadata?.discount_price !== ''
      ? parseFloat(vehicle.metadata.discount_price)
      : null;
    if (renPrice !== null && discPrice !== null && discPrice < renPrice) {
      return `₹${discPrice.toFixed(2)} (MRP ₹${renPrice.toFixed(2)})`;
    }
    return renPrice !== null ? `₹${renPrice.toFixed(2)}` : 'Default Plan';
  };

  const handleExportExcel = () => {
    if (!vehicles.length) return;
    const rows = vehicles.map((v, idx) => {
      const status = getVehicleExpiryStatus(v.licence_expire_date, v.licence_issued_date, v.metadata);
      return {
        '#': idx + 1,
        'Vehicle': v.name || '-',
        'IMEI / Device': v.imei || '-',
        'Issued Date': formatDate(v.licence_issued_date),
        'Expiry Date': formatDate(v.licence_expire_date),
        'Plan': getPlanText(v, status),
        'Renewal Price': getPriceText(v),
        'Status': status.text
      };
    });
    const worksheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'My Renewals');
    XLSX.writeFile(workbook, `My_Renewals_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const headers = ['#', 'Vehicle', 'IMEI / Device', 'Issued Date', 'Expiry Date', 'Plan', 'Renewal Price', 'Status'];

  return (
    <div className="pastel-page-bg" style={{ padding: '24px 28px', background: '#EEF5F8', height: '100%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', flexShrink: 0, flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, color: '#111827', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '10px', margin: 0 }}>
            <RefreshCw size={24} color="#f97316" />
            My Renewals
          </h1>
          <p style={{ fontSize: '13px', color: '#6B7280', marginTop: '4px', marginBottom: 0 }}>Manage and renew licenses for your vehicles.</p>
        </div>

        {vehicles.length > 0 && (
          <button
            type="button"
            onClick={handleExportExcel}
            style={{
              padding: '8px 16px',
              background: '#10B981',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: '0 2px 4px rgba(16, 185, 129, 0.2)'
            }}
          >
            <Download size={15} />
            Export Excel
          </button>
        )}
      </div>

      <div style={{ background: '#FFFFFF', borderRadius: '10px', border: '1px solid #CBD5E1', boxShadow: '0 2px 6px rgba(0,0,0,0.03)', display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden', minHeight: 0 }}>
        {vehiclesLoading ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1 }}>
            <Loader2 size={32} color="#f97316" className="animate-spin" />
          </div>
        ) : vehicles.length === 0 ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748B', fontSize: '14px' }}>No vehicles found in your account.</div>
        ) : (
          <div style={{ overflowX: 'auto', overflowY: 'auto', flex: 1 }}>
            <table
              className="pastel-table"
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                textAlign: 'left',
                whiteSpace: 'nowrap',
                fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif"
              }}
            >
              <thead style={{ position: 'sticky', top: 0, zIndex: 10 }}>
                <tr style={{ background: 'var(--brand-header, #1e1b4b)' }}>
                  {headers.map((h, i, arr) => (
                    <th
                      key={h}
                      style={{
                        padding: '9px 12px',
                        fontSize: '11.5px',
                        fontWeight: 800,
                        color: '#ffffff',
                        textTransform: 'uppercase',
                        letterSpacing: '0.03em',
                        borderRight: i < arr.length - 1 ? '1px solid rgba(255,255,255,0.2)' : 'none',
                        textAlign: h === '#' || h === 'Status' ? 'center' : 'left'
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {vehicles.map((v, index) => {
                  const status = getVehicleExpiryStatus(v.licence_expire_date, v.licence_issued_date, v.metadata);
                  const planText = getPlanText(v, status);
                  const planHighlightStyle = status.durationMonths >= 11
                    ? { background: '#E0E7FF', color: '#3730A3', border: '1px solid #A5B4FC' }
                    : status.durationMonths === 1
                      ? { background: '#E0F2FE', color: '#0369A1', border: '1px solid #7DD3FC' }
                      : { background: '#FFEDD5', color: '#C2410C', border: '1px solid #FDBA74' };
                  const renPrice = v.metadata?.renewal_price !== undefined && v.metadata?.renewal_price !== null
                    ? parseFloat(v.metadata.renewal_price)
                    : null;
                  const discPrice = v.metadata?.discount_price !== undefined && v.metadata?.discount_price !== null && v.metadata?.discount_price !== ''
                    ? parseFloat(v.metadata.discount_price)
                    : null;
                  const hasDiscount = renPrice !== null && discPrice !== null && discPrice < renPrice;

                  let bg = '#D1FAE5';
                  let color = '#059669';
                  let borderCol = '#A7F3D0';
                  if (status.type === 'expired') {
                    bg = '#FEE2E2';
                    color = '#DC2626';
                    borderCol = '#FECACA';
                  } else if (status.type === 'expiring') {
                    bg = '#FEF3C7';
                    color = '#D97706';
                    borderCol = '#FDE68A';
                  } else if (status.type === 'unknown') {
                    bg = '#F1F5F9';
                    color = '#475569';
                    borderCol = '#CBD5E1';
                  }

                  const rowBg = index % 2 === 0 ? '#FFFFFF' : '#F8FAFC';

                  return (
                    <tr
                      key={v.id}
                      style={{ background: rowBg, borderBottom: '1px solid #CBD5E1', height: '38px', transition: 'background 0.12s' }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#EFF6FF'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = rowBg; }}
                    >
                      <td style={{ padding: '7px 12px', fontSize: '12px', color: '#64748B', fontWeight: 600, textAlign: 'center', borderRight: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                        {index + 1}
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12.5px', color: '#0F172A', fontWeight: 700, borderRight: '1px solid #E2E8F0' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                          <Truck size={14} color="#64748B" />
                          <span>{v.name}</span>
                        </div>
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12.5px', color: '#334155', fontFamily: 'monospace', borderRight: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                        {v.imei || '-'}
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12.5px', color: '#334155', borderRight: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                        {formatDate(v.licence_issued_date)}
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12.5px', color: '#0F172A', fontWeight: 600, borderRight: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                        {formatDate(v.licence_expire_date)}
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12px', fontWeight: 700, borderRight: '1px solid #E2E8F0' }}>
                        {planText === '-' ? (
                          <span style={{ color: '#94A3B8' }}>-</span>
                        ) : (
                          <span style={{ ...planHighlightStyle, padding: '3px 10px', borderRadius: '5px', fontWeight: 800, fontSize: '11.5px', display: 'inline-block', boxShadow: '0 1px 2px rgba(0,0,0,0.04)' }}>
                            {planText}
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '7px 12px', fontSize: '12.5px', fontWeight: 700, color: '#059669', borderRight: '1px solid #E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                        {hasDiscount ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontSize: '11px', textDecoration: 'line-through', color: '#94A3B8' }}>
                              ₹{renPrice.toFixed(2)}
                            </span>
                            <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#059669' }}>
                              ₹{discPrice.toFixed(2)}
                            </span>
                            <span style={{ fontSize: '10.5px', color: '#059669', background: '#D1FAE5', padding: '1px 5px', borderRadius: '4px', fontWeight: 700 }}>
                              -₹{(renPrice - discPrice).toFixed(0)}
                            </span>
                          </div>
                        ) : renPrice !== null ? (
                          `₹${renPrice.toFixed(2)}`
                        ) : (
                          <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 500 }}>Default Plan</span>
                        )}
                      </td>
                      <td style={{ padding: '7px 12px', textAlign: 'center' }}>
                        <span style={{ padding: '3px 9px', borderRadius: '4px', fontSize: '11px', fontWeight: 800, background: bg, color, border: `1px solid ${borderCol}`, display: 'inline-block' }}>
                          {status.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <style dangerouslySetInnerHTML={{
        __html: `
        .animate-spin { animation: spin 1s linear infinite; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}} />
    </div>
  );
};

export default CustomerRenewalsPage;
