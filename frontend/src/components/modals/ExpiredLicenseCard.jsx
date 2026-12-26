import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ShieldAlert, PhoneCall, X } from 'lucide-react';
import { formatLocalDate } from '../../utils/dateUtils';

const SALES_CONTACT_PHONE = '7337433356';

/**
 * Wide horizontal banner card centered in the workspace when a user clicks an expired vehicle.
 */
const ExpiredLicenseCard = ({
  vehicle,
  onClose,
  isSidebarCollapsed = false,
}) => {
  const isMobile = typeof window !== 'undefined' && window.innerWidth <= 768;
  const desktopLeft = isSidebarCollapsed ? '24px' : '312px';

  return (
    <AnimatePresence>
      {vehicle && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: isMobile ? '12px' : desktopLeft,
            right: isMobile ? '12px' : '24px',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="expired-license-horizontal-card"
            style={{
              width: '100%',
              maxWidth: '920px',
              background: '#FFFFFF',
              borderRadius: '14px',
              border: '1.5px solid #FCA5A5',
              borderLeft: '6px solid #DC2626',
              boxShadow: '0 24px 48px -12px rgba(15, 23, 42, 0.28), 0 10px 20px -6px rgba(220, 38, 38, 0.2)',
              overflow: 'hidden',
              pointerEvents: 'auto',
            }}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 sm:px-6 sm:py-5 bg-gradient-to-r from-red-50/90 via-white to-white">
              {/* Left: Alert Icon + Primary Expiry Message */}
              <div className="flex items-start sm:items-center gap-4 min-w-0 flex-1">
                <div
                  style={{
                    width: '48px',
                    height: '48px',
                    borderRadius: '12px',
                    background: '#FEE2E2',
                    border: '1px solid #FECACA',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <ShieldAlert size={26} color="#DC2626" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <span
                      style={{
                        background: '#DC2626',
                        color: '#FFFFFF',
                        fontSize: '10px',
                        fontWeight: 800,
                        letterSpacing: '0.06em',
                        textTransform: 'uppercase',
                        padding: '3px 9px',
                        borderRadius: '999px',
                      }}
                    >
                      Licence Expired
                    </span>
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 800,
                        color: '#0F172A',
                        background: '#F1F5F9',
                        border: '1px solid #E2E8F0',
                        padding: '2px 10px',
                        borderRadius: '999px',
                      }}
                    >
                      {vehicle.plate || vehicle.name}
                      {vehicle.name && vehicle.plate && vehicle.name !== vehicle.plate ? ` • ${vehicle.name}` : ''}
                    </span>
                    {vehicle.licence_expire_date && (
                      <span style={{ fontSize: '12px', color: '#64748B', fontWeight: 600 }}>
                        Expiry Date:{' '}
                        <strong style={{ color: '#DC2626' }}>
                          {formatLocalDate(vehicle.licence_expire_date)}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div
                    style={{
                      fontSize: '16px',
                      fontWeight: 800,
                      color: '#991B1B',
                      lineHeight: 1.35,
                    }}
                  >
                    Licence has expired. Please renew by contacting the sales team at{' '}
                    <a
                      href={`tel:${SALES_CONTACT_PHONE}`}
                      style={{ color: '#DC2626', textDecoration: 'underline' }}
                    >
                      {SALES_CONTACT_PHONE}
                    </a>
                    .
                  </div>
                </div>
              </div>

              {/* Right: Sales Contact Phone + Close Action */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 shrink-0">
                <a
                  href={`tel:${SALES_CONTACT_PHONE}`}
                  className="flex items-center gap-2"
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    background: '#FEF2F2',
                    border: '1px solid #FECACA',
                    color: '#B91C1C',
                    fontSize: '13px',
                    fontWeight: 800,
                    textDecoration: 'none',
                  }}
                >
                  <PhoneCall size={15} />
                  <span>{SALES_CONTACT_PHONE}</span>
                </a>

                <button
                  onClick={onClose}
                  style={{
                    padding: '8px 18px',
                    background: '#0F172A',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '8px',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <X size={15} />
                  <span>Close</span>
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

export default ExpiredLicenseCard;
