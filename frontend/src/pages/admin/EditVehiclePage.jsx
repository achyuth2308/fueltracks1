import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import {
  Home, ChevronRight, Loader2, AlertTriangle, CheckCircle, Save, ArrowLeft, Fuel, Sliders,
  Sparkles, Image as ImageIcon, ClipboardPaste, Upload, FileText, CheckCircle2
} from 'lucide-react';
import * as vehicleApi from '../../api/vehicleApi';
import * as adminApi from '../../api/adminApi';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import { expandScientificNotation } from '../../utils/formatUtils';
import { getVehicleLicenseTier, LICENSE_TIER_PREFIXES } from '../../utils/licenseUtils';
import ComboboxInput from '../../components/ui/ComboboxInput';

// FuelTracks Design System Theme Tokens
const inputBaseStyle = {
  width: '100%',
  padding: '10px 14px',
  borderRadius: '10px',
  border: '1px solid #cbd5e1',
  fontSize: '13px',
  fontWeight: 600,
  outline: 'none',
  color: '#0f172a',
  background: '#ffffff',
  boxSizing: 'border-box',
  transition: 'border-color 0.15s, box-shadow 0.15s',
  fontFamily: 'inherit'
};

const labelStyle = {
  display: 'block',
  fontSize: '12.5px',
  fontWeight: 700,
  color: '#334155',
  marginBottom: '6px'
};

const InputField = ({ label, type = "text", value, onChange, disabled, placeholder, focused, onFocus, onBlur }) => (
  <div style={{ display: 'flex', flexDirection: 'column' }}>
    <label style={labelStyle}>{label}</label>
    <input
      type={type}
      value={value ?? ''}
      onChange={onChange}
      disabled={disabled}
      placeholder={placeholder}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{
        ...inputBaseStyle,
        background: disabled ? '#f1f5f9' : '#ffffff',
        borderColor: focused ? '#f97316' : '#cbd5e1',
        boxShadow: focused ? '0 0 0 3px rgba(249, 115, 22, 0.15)' : 'none',
        color: disabled ? '#64748b' : '#0f172a',
        cursor: disabled ? 'not-allowed' : 'text'
      }}
    />
  </div>
);

const SelectField = ({ label, value, onChange, options, placeholder = "-- Select --", disabled = false }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  // Normalize options to { value, label }
  const normalizedOptions = React.useMemo(() => {
    return (options || []).map(opt => {
      if (typeof opt === 'object' && opt !== null) {
        return { value: String(opt.value ?? ''), label: String(opt.label ?? opt.value ?? '') };
      }
      return { value: String(opt ?? ''), label: String(opt ?? '') };
    });
  }, [options]);

  // Current selected label
  const selected = normalizedOptions.find(opt => opt.value === String(value ?? ''));

  // Filter options by search term
  const filtered = normalizedOptions.filter(opt =>
    !search.trim() || opt.label.toLowerCase().includes(search.toLowerCase().trim())
  );

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutside);
      setSearch('');
      setTimeout(() => searchInputRef.current?.focus(), 40);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  return (
    <div ref={containerRef} style={{ display: 'flex', flexDirection: 'column', position: 'relative' }}>
      <label style={labelStyle}>{label}</label>

      {/* Trigger Button */}
      <div
        onClick={() => { if (!disabled) setIsOpen(!isOpen); }}
        style={{
          ...inputBaseStyle,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          cursor: disabled ? 'not-allowed' : 'pointer',
          userSelect: 'none',
          borderColor: isOpen ? '#f97316' : '#cbd5e1',
          boxShadow: isOpen ? '0 0 0 3px rgba(249, 115, 22, 0.15)' : 'none',
          background: disabled ? '#f1f5f9' : '#ffffff',
          opacity: disabled ? 0.85 : 1
        }}
      >
        <span style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: selected ? '#0f172a' : '#94a3b8',
          fontWeight: selected ? 600 : 500
        }}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronRight
          size={16}
          style={{
            transform: isOpen ? 'rotate(-90deg)' : 'rotate(90deg)',
            transition: 'transform 0.15s ease',
            color: '#64748b',
            flexShrink: 0,
            marginLeft: '8px'
          }}
        />
      </div>

      {/* Dropdown Menu with Search */}
      {isOpen && (
        <div style={{
          position: 'absolute',
          top: 'calc(100% + 4px)',
          left: 0,
          right: 0,
          background: '#ffffff',
          borderRadius: '10px',
          border: '1px solid #cbd5e1',
          boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.15), 0 8px 10px -6px rgba(15, 23, 42, 0.1)',
          zIndex: 9999,
          overflow: 'hidden',
          animation: 'fadeIn 0.12s ease-out'
        }}>
          {/* Search Box */}
          <div style={{ padding: '8px', borderBottom: '1px solid #f1f5f9', background: '#f8fafc' }}>
            <input
              ref={searchInputRef}
              type="text"
              placeholder={`Search ${label}...`}
              value={search}
              onChange={e => setSearch(e.target.value)}
              onClick={e => e.stopPropagation()}
              style={{
                width: '100%',
                padding: '7px 10px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '12.5px',
                outline: 'none',
                color: '#0f172a',
                background: '#ffffff',
                boxSizing: 'border-box'
              }}
            />
          </div>

          {/* Options List */}
          <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <div style={{ padding: '12px 14px', fontSize: '12px', color: '#94a3b8', textAlign: 'center' }}>
                No options matching "{search}"
              </div>
            ) : (
              filtered.map((opt, i) => {
                const isSelected = opt.value === String(value ?? '');
                return (
                  <div
                    key={i}
                    onClick={() => {
                      onChange({ target: { value: opt.value } });
                      setIsOpen(false);
                    }}
                    style={{
                      padding: '9px 14px',
                      fontSize: '13px',
                      fontWeight: isSelected ? 700 : 500,
                      color: isSelected ? '#ea580c' : '#1e293b',
                      background: isSelected ? '#fff7ed' : 'transparent',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      transition: 'background 0.1s'
                    }}
                    onMouseEnter={e => {
                      if (!isSelected) e.currentTarget.style.background = '#f8fafc';
                    }}
                    onMouseLeave={e => {
                      if (!isSelected) e.currentTarget.style.background = 'transparent';
                    }}
                  >
                    <span>{opt.label}</span>
                    {isSelected && (
                      <span style={{ color: '#f97316', fontSize: '13px', fontWeight: 800 }}>✓</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// FuelTracks Branded Pill Toggle
const PillToggle = ({ label, active, onChange, tooltip }) => {
  const isYes = active === 'YES' || active === true;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
        <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#334155' }}>{label}</span>
        <span
          title={tooltip || label}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '14px',
            height: '14px',
            borderRadius: '50%',
            background: '#ea580c',
            color: '#ffffff',
            fontSize: '9.5px',
            fontWeight: 800,
            cursor: 'help'
          }}
        >
          i
        </span>
      </div>
      <button
        type="button"
        onClick={() => onChange(isYes ? 'NO' : 'YES')}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexDirection: isYes ? 'row' : 'row-reverse',
          width: '76px',
          height: '30px',
          padding: '2px 4px',
          borderRadius: '9999px',
          border: isYes ? '1px solid #ea580c' : '1px solid #94a3b8',
          background: isYes ? '#f97316' : '#475569',
          color: '#ffffff',
          cursor: 'pointer',
          transition: 'all 0.18s ease',
          fontSize: '11px',
          fontWeight: 800,
          boxShadow: isYes ? '0 2px 6px rgba(249, 115, 22, 0.3)' : '0 1px 3px rgba(0,0,0,0.1)'
        }}
      >
        <span style={{
          width: '24px',
          height: '24px',
          borderRadius: '50%',
          background: '#ffffff',
          display: 'block',
          boxShadow: '0 1px 3px rgba(0,0,0,0.25)'
        }} />
        <span style={{ padding: '0 6px', letterSpacing: '0.04em' }}>
          {isYes ? 'YES' : 'NO'}
        </span>
      </button>
    </div>
  );
};

// Section Header matching FuelTracks Dark Navy + Orange Brand Theme
const SectionTitle = ({ title }) => (
  <div style={{
    margin: '32px 0 18px 0',
    borderBottom: '1px solid #e2e8f0',
    paddingBottom: '10px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px'
  }}>
    <div style={{ width: '4px', height: '18px', background: '#f97316', borderRadius: '2px' }} />
    <h3 style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', margin: 0, letterSpacing: '-0.01em' }}>
      {title}
    </h3>
  </div>
);

const VEHICLE_TYPES = [
  'Bus', 'Truck', 'Car', 'Van', 'Auto', 'Scooty', 'Motorcycle', 'Tractor',
  'JCB', 'Crane', 'Ambulance', 'Pickup', 'Borewell', 'Tanker', 'Tipper',
  'Fuel Dispenser / Bowser', 'Generator / DG Set', 'Bull'
];

const ASSET_CATEGORIES = [
  { value: 'moving', label: 'Moving Vehicle (Truck, Tipper, Bus, Car, Van)' },
  { value: 'machinery', label: 'Machinery (Borewell, JCB, Crane, Excavator, Rig)' },
  { value: 'dispenser', label: 'Fuel Dispenser / Bowser (Mobile Tanker)' },
  { value: 'generator', label: 'Generator / DG Set (Stationary Power Unit)' }
];

const MODE_OF_VEHICLE_OPTIONS = [
  'None',
  'Moving Vehicle',
  'Machinery',
  'Dispenser',
  'Diesel Generator(DG)'
];

const VEHICLE_MODELS = [
  'Mazda',
  'Tata Motors',
  'Ashok Leyland',
  'Eicher',
  'Mahindra & Mahindra',
  'BharatBenz',
  'Maruti Suzuki',
  'Hyundai',
  'Toyota',
  'Honda',
  'Force Motors',
  'Isuzu',
  'Volvo',
  'Scania',
  'Swaraj',
  'John Deere',
  'JCB',
  'Caterpillar',
  'Sonalika',
  'Escorts',
  'Other'
];

// Device types in ascending order based on port numbers (5000 -> 5014)
const DEVICE_TYPE_OPTIONS = [
  { value: 'BSTPL', label: 'BSTPL - BSTPL-17 (5000)' },
  { value: 'AIS140', label: 'TrackNow - AIS140 (5001)' },
  { value: 'CONCOX', label: 'CONCOX - V5/GT800 (5002)' },
  { value: 'AIS140 V2', label: 'VAMO - AIS140 V2 (5003)' },
  { value: 'VOLTY', label: 'VOLTY - AIS140 (5004)' },
  { value: 'FMB 920', label: 'Teltonika - FMB 920 (5005)' },
  { value: 'PT06', label: 'PT06 - Binary (5006)' },
  { value: 'EC08', label: 'EC08 - GT06 (5007)' },
  { value: 'PN02', label: 'PN02 - Binary (5008)' },
  { value: 'V5 4G', label: 'CONCOX - V5 4G (5009)' },
  { value: 'BSTPL-17IS', label: 'BSTPL - BSTPL-17IS (5010)' },
  { value: 'VOLTYFUEL', label: 'TranSync - NAV 140 (5011)' },
  { value: 'APMK', label: 'APM - APM (5012)' },
  { value: 'B20', label: 'B20 - OBD-II Diagnostics (5013)' },
  { value: 'PET_TRACKER', label: 'ZX303 - Pet Tracker (5014)' },
  { value: 'EC401', label: 'Atlanta - EC401 (5015)' },
];

const DEVICE_MODELS = DEVICE_TYPE_OPTIONS;

const resolveDeviceModel = (raw) => {
  if (!raw) return '';
  const upper = String(raw).trim().toUpperCase();
  if (upper.includes('EC401') || upper.includes('5015')) return 'EC401';
  if (upper.includes('PET_TRACKER') || upper.includes('PET TRACKER') || upper.includes('ZX303') || upper.includes('5014')) return 'PET_TRACKER';
  if (upper.includes('B20') || upper.includes('5013')) return 'B20';
  if (upper.includes('VOLTYFUEL') || upper.includes('TRANSYNC') || upper.includes('NAV 140') || upper.includes('5011')) return 'VOLTYFUEL';
  if (upper.includes('VOLTY') || upper.includes('5004')) return 'VOLTY';
  if (upper.includes('AIS140 V2') || upper.includes('VAMO') || upper.includes('5003')) return 'AIS140 V2';
  if (upper.includes('AIS140') || upper.includes('TRACKNOW') || upper.includes('5001')) return 'AIS140';
  if (upper.includes('BSTPL-17IS') || upper.includes('5010')) return 'BSTPL-17IS';
  if (upper.includes('BSTPL') || upper.includes('5000')) return 'BSTPL';
  if (upper.includes('CONCOX') || upper.includes('5002') || upper.includes('GT800')) return 'CONCOX';
  if (upper.includes('V5 4G') || upper.includes('5009')) return 'V5 4G';
  if (upper.includes('FMB') || upper.includes('TELTONIKA') || upper.includes('5005')) return 'FMB 920';
  if (upper.includes('PT06') || upper.includes('5006')) return 'PT06';
  if (upper.includes('PN02') || upper.includes('5008')) return 'PN02';
  if (upper.includes('EC08') || upper.includes('5007') || upper.includes('GT06')) return 'EC08';
  if (upper.includes('APMK') || upper.includes('APM') || upper.includes('5012')) return 'APMK';
  return String(raw).trim();
};

// Mapping of Device Model to Telemetry TCP Port
const DEVICE_MODEL_PORTS = {
  'BSTPL': '5000',
  'AIS140': '5001',
  'CONCOX': '5002',
  'AIS140 V2': '5003',
  'VOLTY': '5004',
  'FMB 920': '5005',
  'PT06': '5006',
  'EC08': '5007',
  'GT06N (9964)': '5007',
  'PN02': '5008',
  'V5 4G': '5009',
  'BSTPL-17IS': '5010',
  'VOLTYFUEL': '5011',
  'APMK': '5012',
  'APM': '5012',
  'B20': '5013',
  'PET_TRACKER': '5014',
  'EC401': '5015'
};

const getDevicePort = (model) => {
  if (!model) return '5007';
  const norm = String(model).trim().toUpperCase();
  if (DEVICE_MODEL_PORTS[norm]) return DEVICE_MODEL_PORTS[norm];
  // Sort keys by descending length so compound keys like 'VOLTYFUEL' match before 'VOLTY'
  const sortedKeys = Object.keys(DEVICE_MODEL_PORTS).sort((a, b) => b.length - a.length);
  const found = sortedKeys.find(key =>
    norm.includes(key.toUpperCase()) || key.toUpperCase().includes(norm)
  );
  return found ? DEVICE_MODEL_PORTS[found] : '5007';
};

const getDefaultServerIp = () => {
  // Always return the dedicated TCP socket relay IP for GPS trackers
  return '5.223.61.229';
};

const TELECOM_OPERATORS = ['AIRCEL', 'Airtel', 'Jio', 'Vodafone Idea (Vi)', 'BSNL', 'Other'];

const EditVehiclePage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEditing = Boolean(id);
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';
  const { socket, connected, joinVehicleRoom, leaveVehicleRoom } = useSocket();
  const initialOdoBaselineRef = useRef('0');
  const initialOdoSnapshotRef = useRef('0');
  const isOdoEditedRef = useRef(false);

  const handleGoBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/admin/vehicles');
    }
  };

  const [loading, setLoading] = useState(isEditing);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [orgs, setOrgs] = useState([]);
  const [users, setUsers] = useState([]);
  const [focusedField, setFocusedField] = useState(null);

  // RC Scanner States
  const [rcFrontFile, setRcFrontFile] = useState(null);
  const [rcBackFile, setRcBackFile] = useState(null);
  const [rcFrontPreview, setRcFrontPreview] = useState(null);
  const [rcBackPreview, setRcBackPreview] = useState(null);
  const [isScanningRc, setIsScanningRc] = useState(false);
  const [rcScanSuccess, setRcScanSuccess] = useState('');
  const [rcScanError, setRcScanError] = useState('');
  const [showRcBox, setShowRcBox] = useState(false);
  const [activePasteSlot, setActivePasteSlot] = useState('front');

  const handlePastedFile = (file, slot = null) => {
    if (!file || !file.type.startsWith('image/')) {
      setRcScanError('Only image files (JPG, PNG, WebP) can be pasted.');
      setTimeout(() => setRcScanError(''), 3500);
      return;
    }
    const targetSlot = slot || (rcFrontFile && !rcBackFile ? 'back' : 'front');
    if (targetSlot === 'front') {
      setRcFrontFile(file);
      setRcFrontPreview(URL.createObjectURL(file));
      setRcScanSuccess('RC Front photo pasted from clipboard!');
    } else {
      setRcBackFile(file);
      setRcBackPreview(URL.createObjectURL(file));
      setRcScanSuccess('RC Back photo pasted from clipboard!');
    }
    setRcScanError('');
    setTimeout(() => setRcScanSuccess(''), 3500);
  };

  const handlePasteFromClipboard = async (targetSlot = 'front') => {
    try {
      if (navigator.clipboard && navigator.clipboard.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          for (const type of item.types) {
            if (type.startsWith('image/')) {
              const blob = await item.getType(type);
              const ext = type.split('/')[1] || 'png';
              const file = new File([blob], `rc_${targetSlot}_${Date.now()}.${ext}`, { type });
              handlePastedFile(file, targetSlot);
              return;
            }
          }
        }
        setRcScanError('No image found in clipboard. Copy an image first, then paste.');
        setTimeout(() => setRcScanError(''), 4000);
      } else {
        setRcScanError('Press Ctrl+V on your keyboard to paste the image.');
        setTimeout(() => setRcScanError(''), 4000);
      }
    } catch (err) {
      console.warn('Clipboard read error:', err);
      setRcScanError('Clipboard access blocked. Please press Ctrl+V to paste directly.');
      setTimeout(() => setRcScanError(''), 4000);
    }
  };

  // Global Ctrl+V listener while RC Scanner box is open
  useEffect(() => {
    if (!showRcBox) return;
    const onWindowPaste = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            handlePastedFile(file, activePasteSlot);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [showRcBox, activePasteSlot, rcFrontFile, rcBackFile]);

  const handleScanRc = async () => {
    if (!rcFrontFile && !rcBackFile) {
      setRcScanError('Please choose at least one RC image (Front or Back).');
      return;
    }
    setIsScanningRc(true);
    setRcScanError('');
    setRcScanSuccess('');

    try {
      const fd = new FormData();
      if (rcFrontFile) fd.append('rcFront', rcFrontFile);
      if (rcBackFile) fd.append('rcBack', rcBackFile);

      const res = await vehicleApi.scanRcDocument(fd);
      if (res && res.success && res.data) {
        const rc = res.data;
        setForm(prev => {
          const newPlate = rc.registrationNo || prev.plate;
          const updatedMeta = {
            ...prev.metadata,
            vehicleId: newPlate,
            registrationNo: newPlate,
            chassisNo: rc.chassisNo || prev.metadata.chassisNo,
            engineNo: rc.engineNo || prev.metadata.engineNo,
            ownerName: rc.ownerName || prev.metadata.ownerName,
            driverName: rc.ownerName || prev.metadata.driverName,
            ownerAddress: rc.ownerAddress || prev.metadata.ownerAddress,
            vehicleModel: rc.vehicleMakeModel || prev.metadata.vehicleModel,
            rcFrontUrl: rc.rcFrontUrl || prev.metadata.rcFrontUrl,
            rcBackUrl: rc.rcBackUrl || prev.metadata.rcBackUrl,
          };
          if (rc.fuelType) updatedMeta.fuelType = rc.fuelType;

          return {
            ...prev,
            plate: newPlate,
            driverName: rc.ownerName || prev.driverName,
            licenceIssuedDate: rc.registrationDate || prev.licenceIssuedDate,
            licenceExpireDate: rc.fitnessUpto || prev.licenceExpireDate,
            metadata: updatedMeta
          };
        });

        if (rc.rcFrontUrl) setRcFrontPreview(rc.rcFrontUrl);
        if (rc.rcBackUrl) setRcBackPreview(rc.rcBackUrl);

        setRcScanSuccess(`RC Scanned Successfully! Auto-filled Plate: ${rc.registrationNo || 'N/A'}, Chassis: ${rc.chassisNo || 'N/A'}, Engine: ${rc.engineNo || 'N/A'}`);
      } else {
        setRcScanError(res?.error || 'Failed to scan RC details.');
      }
    } catch (err) {
      setRcScanError(err.response?.data?.error || err.message || 'Error occurred during OCR scan.');
    } finally {
      setIsScanningRc(false);
    }
  };

  const getTodayStr = () => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${dd}`;
  };

  const calculateLicenceExpiryDate = (issuedDateStr) => {
    if (!issuedDateStr) return '';
    let parts;
    if (typeof issuedDateStr === 'string' && issuedDateStr.includes('-')) {
      parts = issuedDateStr.split('T')[0].split('-');
    }
    if (!parts || parts.length !== 3) {
      const parsed = new Date(issuedDateStr);
      if (isNaN(parsed.getTime())) return '';
      parts = [parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate()];
    }
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const d = parseInt(parts[2], 10);
    const dt = new Date(y, m, d);
    dt.setFullYear(dt.getFullYear() + 1);
    dt.setDate(dt.getDate() - 1);
    const outY = dt.getFullYear();
    const outM = String(dt.getMonth() + 1).padStart(2, '0');
    const outD = String(dt.getDate()).padStart(2, '0');
    return `${outY}-${outM}-${outD}`;
  };

  // Form State containing ONLY the requested fields
  const [form, setForm] = useState({
    imei: '',
    name: '',
    plate: '',
    model: 'Bus',
    serverName: '',
    gpsSimNo: '',
    deviceVersion: 'VOLTY',
    timezone: 'IST',
    apn: '',
    licenceIssuedDate: getTodayStr(),
    licenceExpireDate: calculateLicenceExpiryDate(getTodayStr()),
    orgId: '',
    driverName: '',
    driverPhone: '',
    metadata: {
      vehicleId: '',
      registrationNo: '',
      vehicleTypeSelect: 'Bus',
      vehicleCategory: 'moving',
      vehicleModel: 'Mazda',
      deviceModel: 'VOLTY',
      iccid: '',
      sim2: '',
      telecomOperator: 'AIRCEL',
      installationDate: '',
      onboardDate: '',
      licenceId: '',
      licenceNo: '',
      licenceType: '',
      // Fuel Sensor Details
      fuelMode: 'Auto Calibrate',
      sensorCount: '1',
      numberOfTank: '1',
      fuelType: 'Analog',
      modeOfVehicle: 'None',
      tankSize: '0',
      speedSource: '',
      fluctuations: 'YES',
      fuelBatteryVolt: 'NO',
      // Configuration Details
      deviceOdo: 'NO',
      odoManipulation: 'NO',
      assetTrack: 'NO',
      safetyPark: 'NO',
      rigMode: 'NO',
      acToggle: 'NO',
      secondaryEngine: 'Digital Input 2',
      engineOnStatus: 'Ignition',
      vehicleVoltage: '',
      odometerReading: '0',
      odometerSnapshot: '0',
      overSpeedLimit: '60',
      expectedMileage: '0',
      enableDebugs: 'Disable',
      countryTimezone: '',
      ipAddress: getDefaultServerIp(),
      portNo: getDevicePort('GT06N (9964)'),
      lowBattery: '20',
      externalDevice: 'NO',
      // Driver Details
      driverName: '',
      driverPhone: '',
      ownerName: '',
      ownerAddress: '',
      rcFrontUrl: '',
      rcBackUrl: '',
      // Other Details
      madeIn: 'India',
      mfgDate: '',
      chassisNo: '',
      engineNo: '',
      alternateVehicleName: '',
      description: '',
      serviceEngineer: '',
      salesman: '',
      supportPerson: '',
      ticketId: '',
      sensorNo: ''
    }
  });

  useEffect(() => {
    adminApi.getOrgs?.().then(res => setOrgs(res.data || [])).catch(console.error);
    adminApi.getUsers?.().then(res => {
      const list = Array.isArray(res) ? res : (res?.data || []);
      setUsers(list);
    }).catch(console.error);

    if (isEditing) {
      vehicleApi.getVehicleById(id)
        .then(res => {
          const v = res.data;
          const meta = v.metadata || {};
          const serverPort = v.server_port || v.port || (v.server_name && String(v.server_name).includes(':') ? String(v.server_name).split(':').pop() : '') || meta.portNo || '';
          const currentDeviceModel = resolveDeviceModel(serverPort)
            || resolveDeviceModel(v.device_type)
            || resolveDeviceModel(meta.deviceModel)
            || resolveDeviceModel(v.device_version)
            || 'VOLTY';
          let dynamicIp = meta.ipAddress;
          if (!dynamicIp || dynamicIp.includes('fueltracks.in')) {
            dynamicIp = getDefaultServerIp();
          }
          let dynamicPort = meta.portNo;
          if (!dynamicPort || (currentDeviceModel.toUpperCase().includes('VOLTYFUEL') && dynamicPort === '5004')) {
            dynamicPort = getDevicePort(currentDeviceModel);
          }

          setForm({
            imei: v.imei || '',
            name: v.name || '',
            plate: v.plate || meta.registrationNo || meta.vehicleId || '',
            model: v.model || meta.vehicleTypeSelect || 'Bus',
            serverName: v.server_name || meta.serverName || '',
            gpsSimNo: expandScientificNotation(v.gps_sim_no || meta.sim1 || meta.simNo || ''),
            deviceVersion: currentDeviceModel,
            timezone: v.timezone || meta.timezone || 'IST',
            apn: v.apn || '',
            orgId: v.org_id || '',
            driverName: v.driver_name || meta.driverName || meta.ownerName || '',
            driverPhone: v.driver_phone || meta.driverPhone || meta.ownerPhone || '',
            licenceIssuedDate: v.licence_issued_date
              ? new Date(v.licence_issued_date).toISOString().split('T')[0]
              : (meta.licenceIssuedDate ? new Date(meta.licenceIssuedDate).toISOString().split('T')[0] : ''),
            licenceExpireDate: v.licence_expire_date
              ? new Date(v.licence_expire_date).toISOString().split('T')[0]
              : (meta.licenceExpireDate ? new Date(meta.licenceExpireDate).toISOString().split('T')[0] : ''),
            metadata: {
              ...meta,
              vehicleId: meta.vehicleId || v.plate || '',
              registrationNo: meta.registrationNo || v.plate || '',
              vehicleTypeSelect: meta.vehicleTypeSelect || v.model || 'Bus',
              vehicleCategory: meta.vehicleCategory || (
                (meta.modeOfVehicle === 'Dispenser' || v.model?.toLowerCase().includes('dispenser') || v.name?.toLowerCase().includes('dispenser') || v.name?.toLowerCase().includes('fkpcm') || v.name?.toLowerCase().includes('bowser')) ? 'dispenser' :
                (meta.modeOfVehicle === 'Diesel Generator(DG)' || meta.modeOfVehicle === 'Stationary' || v.model?.toLowerCase().includes('generator') || v.model?.toLowerCase().includes('dg set') || v.name?.toLowerCase().includes('generator') || v.name?.toLowerCase().includes('genset')) ? 'generator' :
                (meta.modeOfVehicle === 'Machinery' || v.model?.toLowerCase().includes('borewell') || v.model?.toLowerCase().includes('jcb') || v.model?.toLowerCase().includes('crane') || v.model?.toLowerCase().includes('machinery') || v.name?.toLowerCase().includes('borewell') || v.name?.toLowerCase().includes('jcb') || v.name?.toLowerCase().includes('crane')) ? 'machinery' : 'moving'
              ),
              vehicleModel: meta.vehicleModel || v.make || 'Mazda',
              deviceModel: currentDeviceModel,
              chassisNo: meta.chassisNo || meta.vin || '',
              engineNo: meta.engineNo || meta.engine_number || '',
              ownerName: meta.ownerName || meta.customerName || v.driver_name || '',
              ownerAddress: meta.ownerAddress || meta.address || '',
              rcFrontUrl: meta.rcFrontUrl || '',
              rcBackUrl: meta.rcBackUrl || '',
              iccid: expandScientificNotation(meta.iccid || ''),
              sim2: expandScientificNotation(meta.sim2 || meta.gpsSimNo2 || meta.simNo2 || ''),
              telecomOperator: meta.telecomOperator || 'AIRCEL',
              installationDate: meta.installationDate || meta.installedDate || (v.licence_issued_date ? new Date(v.licence_issued_date).toISOString().split('T')[0] : (meta.licenceIssuedDate ? new Date(meta.licenceIssuedDate).toISOString().split('T')[0] : '')),
              onboardDate: meta.onboardDate || meta.onboardingDate || (v.created_at ? new Date(v.created_at).toISOString().split('T')[0] : ''),
              licenceId: v.licenceId || v.licence_id || meta.licenceId || meta.licenceNo || '',
              licenceType: (() => {
                const licIdVal = v.licenceId || v.licence_id || meta.licenceId || meta.licenceNo || '';
                const tier = getVehicleLicenseTier({ ...v, licenceId: licIdVal, metadata: meta });
                return tier && tier !== 'Other' ? tier : '';
              })(),
              // Fuel Sensor Details
              fuelMode: meta.fuelMode || 'Auto Calibrate',
              sensorCount: meta.sensorCount || '1',
              numberOfTank: meta.numberOfTank || '1',
              fuelType: meta.fuelType || meta.fuelCalibration?.fuelType || 'LLS Fuel 1(Serial)',
              modeOfVehicle: meta.modeOfVehicle === 'Moving' ? 'Moving Vehicle' :
                             meta.modeOfVehicle === 'Stationary' ? 'Diesel Generator(DG)' :
                             (meta.modeOfVehicle || (
                               meta.vehicleCategory === 'dispenser' ? 'Dispenser' :
                               meta.vehicleCategory === 'generator' ? 'Diesel Generator(DG)' :
                               meta.vehicleCategory === 'machinery' ? 'Machinery' : 'Moving Vehicle'
                             )),
              tankSize: meta.tankSize !== undefined ? String(meta.tankSize) : '0',
              speedSource: meta.speedSource || '',
              fluctuations: meta.fluctuations || 'YES',
              fuelBatteryVolt: meta.fuelBatteryVolt || 'NO',
              // Configuration Details
              deviceOdo: meta.deviceOdo || 'NO',
              odoManipulation: meta.odoManipulation || 'NO',
              assetTrack: meta.assetTrack || 'NO',
              safetyPark: meta.safetyPark || 'NO',
              rigMode: meta.rigMode || 'NO',
              acToggle: meta.acToggle || 'NO',
              secondaryEngine: meta.secondaryEngine || 'Digital Input 2',
              engineOnStatus: meta.engineOnStatus || meta.engineOn || 'Ignition',
              vehicleVoltage: meta.vehicleVoltage || meta.batteryVoltage || '',
              odometerReading: (() => {
                const storedBase = meta.odometerReading || meta.odoDistance || '0';
                const storedSnap = meta.odometerSnapshot || '0';
                initialOdoBaselineRef.current = storedBase;
                initialOdoSnapshotRef.current = storedSnap;
                isOdoEditedRef.current = false;
                const liveOdo = Number(v.current_odometer);
                if (Number.isFinite(liveOdo) && liveOdo > 0) {
                  return String(Math.round(liveOdo));
                }
                return storedBase;
              })(),
              odometerSnapshot: meta.odometerSnapshot || '0',
              overSpeedLimit: meta.overSpeedLimit || '60',
              expectedMileage: meta.expectedMileage || '0',
              enableDebugs: meta.enableDebugs || 'Disable',
              countryTimezone: meta.countryTimezone || '',
              ipAddress: dynamicIp,
              portNo: dynamicPort,
              lowBattery: meta.lowBattery || '20',
              externalDevice: meta.externalDevice || 'NO',
              // Driver Details
              driverName: meta.driverName || v.driver_name || '',
              driverPhone: meta.driverPhone || v.driver_phone || '',
              // Other Details
              madeIn: meta.madeIn || 'India',
              mfgDate: meta.mfgDate ? new Date(meta.mfgDate).toISOString().split('T')[0] : (meta.mfgDate || ''),
              chassisNo: meta.chassisNo || '',
              alternateVehicleName: meta.alternateVehicleName || '',
              description: meta.description || meta.remarks || '',
              serviceEngineer: (meta.serviceEngineer && meta.serviceEngineer !== 'Service Engineer') ? meta.serviceEngineer : '',
              salesman: (meta.salesman && meta.salesman !== 'Salesman') ? meta.salesman : '',
              supportPerson: meta.supportPerson || '',
              ticketId: meta.ticketId || '',
              sensorNo: meta.sensorNo || ''
            }
          });
          setLoading(false);
        })
        .catch(() => {
          setError('Failed to load vehicle details.');
          setLoading(false);
        });
    }
  }, [id, isEditing]);

  // Keep displayed Odometer Reading synced live with incoming packets while page is open (unless admin edits it)
  useEffect(() => {
    if (!isEditing || !socket || !connected || !id) return;
    joinVehicleRoom(id);
    const handleLiveOdo = (data) => {
      if (data?.vehicleId !== id || isOdoEditedRef.current) return;
      if (data.odometer !== undefined && data.odometer !== null && !Number.isNaN(Number(data.odometer))) {
        const nextOdo = String(Math.round(Number(data.odometer)));
        setForm(prev => (
          prev.metadata.odometerReading === nextOdo
            ? prev
            : { ...prev, metadata: { ...prev.metadata, odometerReading: nextOdo } }
        ));
      }
    };
    socket.on('location:update', handleLiveOdo);
    socket.on('fleet:update', handleLiveOdo);
    return () => {
      socket.off('location:update', handleLiveOdo);
      socket.off('fleet:update', handleLiveOdo);
      leaveVehicleRoom(id);
    };
  }, [isEditing, socket, connected, id, joinVehicleRoom, leaveVehicleRoom]);

  const updateField = (field, value) => setForm(prev => ({ ...prev, [field]: value }));
  const updateMeta = (field, value) => setForm(prev => ({ ...prev, metadata: { ...prev.metadata, [field]: value } }));

  const handleSave = async () => {
    if (!form.name || form.name.trim() === '') {
      setError('Vehicle Name is mandatory.');
      setShowErrorModal(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    setError('');
    setSuccess('');
    try {
      const payload = {
        imei: form.imei,
        name: form.name,
        plate: form.plate || form.metadata.vehicleId || form.metadata.registrationNo,
        model: form.model || form.metadata.vehicleTypeSelect,
        orgId: form.orgId,
        serverName: form.serverName,
        gpsSimNo: form.gpsSimNo,
        deviceVersion: form.deviceVersion,
        timezone: form.timezone,
        apn: form.apn,
        licenceIssuedDate: form.licenceIssuedDate,
        licenceExpireDate: form.licenceExpireDate,
        driverName: form.metadata.driverName || form.driverName,
        driverPhone: form.metadata.driverPhone || form.driverPhone,
        ...(isSuperAdmin ? {
          licenceType: form.metadata.licenceType || undefined,
          licenceId: form.metadata.licenceId || undefined,
        } : {}),
        metadata: {
          ...form.metadata,
          vehicleCategory: form.metadata.vehicleCategory || 'moving',
          vehicleId: form.metadata.vehicleId || form.plate,
          registrationNo: form.plate || form.metadata.registrationNo,
          vehicleTypeSelect: form.model || form.metadata.vehicleTypeSelect,
          vehicleModel: form.metadata.vehicleModel,
          deviceModel: form.deviceVersion,
          sim1: form.gpsSimNo,
          sim2: form.metadata.sim2 || '',
          gpsSimNo2: form.metadata.sim2 || '',
          licenceId: form.metadata.licenceId,
          licenceType: form.metadata.licenceType,
          licenceIssuedDate: form.licenceIssuedDate,
          licenceExpireDate: form.licenceExpireDate,
          driverName: form.metadata.driverName || form.driverName,
          driverPhone: form.metadata.driverPhone || form.driverPhone,
          ...(isEditing && !isOdoEditedRef.current
            ? {
                odometerReading: initialOdoBaselineRef.current,
                odometerSnapshot: initialOdoSnapshotRef.current,
              }
            : {
                odometerReading: form.metadata.odometerReading,
                ...(isEditing ? { odometerEdited: true } : {}),
              })
        }
      };

      if (isEditing) {
        await vehicleApi.updateVehicle(id, payload);
        setSuccess('Vehicle updated successfully!');
        setShowSuccessModal(true);
        setTimeout(() => {
          handleGoBack();
        }, 1500);
      } else {
        await vehicleApi.createVehicle(payload);
        setSuccess('Vehicle registered successfully!');
        setShowSuccessModal(true);
        setTimeout(() => {
          handleGoBack();
        }, 1500);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save vehicle');
      setShowErrorModal(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', minHeight: '400px', background: '#EEF5F8' }}>
        <Loader2 size={36} className="animate-spin" color="#f97316" style={{ marginBottom: '12px' }} />
        <span style={{ fontSize: '14px', color: '#64748b', fontWeight: 600 }}>Loading Vehicle Details...</span>
      </div>
    );
  }

  const currentVehicleId = form.metadata.vehicleId || form.plate || form.name || 'Vehicle';

  return (
    <div style={{ background: '#EEF5F8', minHeight: '100%', padding: '20px 28px 60px 28px', boxSizing: 'border-box' }}>

      {/* Top Header & Breadcrumbs matching FuelTracks UI theme */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '20px', marginBottom: '20px', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
          <h1 style={{ fontSize: '22px', fontWeight: 900, color: '#0f172a', margin: 0, letterSpacing: '-0.02em' }}>
            Edit Vehicle
          </h1>

          {/* Breadcrumbs */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#64748b', fontSize: '13px', fontWeight: 600 }}>
            <Home size={15} style={{ color: '#64748b' }} />
            <ChevronRight size={13} style={{ color: '#94a3b8' }} />
            <span
              onClick={handleGoBack}
              style={{ cursor: 'pointer', transition: 'color 0.15s' }}
              onMouseEnter={e => e.currentTarget.style.color = '#ea580c'}
              onMouseLeave={e => e.currentTarget.style.color = '#64748b'}
            >
              Vehicle list
            </span>
            <ChevronRight size={13} style={{ color: '#94a3b8' }} />
            <span>Vehicle Edit</span>
            <ChevronRight size={13} style={{ color: '#94a3b8' }} />
            <span style={{ color: '#ea580c', fontWeight: 800 }}>{currentVehicleId}</span>
          </div>
        </div>

        {/* Action Button: Scan RC Document */}
        <button
          type="button"
          onClick={() => setShowRcBox(true)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '9px 16px',
            borderRadius: '10px',
            background: '#fff7ed',
            color: '#c2410c',
            border: '1px solid #fed7aa',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all 0.15s ease',
            boxShadow: '0 1px 2px rgba(0,0,0,0.04)'
          }}
          onMouseEnter={e => { e.currentTarget.style.background = '#ffedd5'; }}
          onMouseLeave={e => { e.currentTarget.style.background = '#fff7ed'; }}
        >
          <Sparkles size={16} color="#ea580c" />
          <span>Scan RC Document</span>
        </button>
      </div>

      {/* Modal Dialog for RC Document Scanner */}
      {showRcBox && (
        <div style={{
          position: 'fixed',
          inset: 0,
          zIndex: 10000,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '16px',
          background: 'rgba(15, 23, 42, 0.6)',
          backdropFilter: 'blur(4px)'
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: '16px',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            width: '100%',
            maxWidth: '560px',
            overflow: 'hidden',
            border: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column'
          }}>
            {/* Modal Header */}
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid #f1f5f9',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: '#fff7ed',
                  border: '1px solid #fed7aa',
                  color: '#ea580c',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Sparkles size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                    Scan Vehicle RC Card
                  </h3>
                  <p style={{ margin: 0, fontSize: '12px', color: '#64748b' }}>
                    Upload Front & Back photos to auto-populate vehicle fields
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowRcBox(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#94a3b8',
                  cursor: 'pointer',
                  padding: '6px',
                  borderRadius: '6px',
                  fontSize: '16px'
                }}
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
                {/* Front Side */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>RC Front Photo</span>
                    <button
                      type="button"
                      onClick={() => handlePasteFromClipboard('front')}
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        color: '#475569',
                        background: '#f1f5f9',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title="Paste image into Front slot (or press Ctrl+V)"
                    >
                      <ClipboardPaste size={12} />
                      Paste
                    </button>
                  </div>
                  <input
                    id="edit-rc-front"
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={e => {
                      const f = e.target.files[0];
                      if (f) {
                        setRcFrontFile(f);
                        setRcFrontPreview(URL.createObjectURL(f));
                      }
                    }}
                  />
                  {rcFrontPreview ? (
                    <label
                      htmlFor="edit-rc-front"
                      tabIndex={0}
                      onFocus={() => setActivePasteSlot('front')}
                      onPaste={(e) => {
                        const file = Array.from(e.clipboardData?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) {
                          e.preventDefault();
                          handlePastedFile(file, 'front');
                        }
                      }}
                      style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: '140px',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        background: '#f8fafc',
                        overflow: 'hidden',
                        cursor: 'pointer'
                      }}
                    >
                      <img src={rcFrontPreview} alt="RC Front" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                    </label>
                  ) : (
                    <label
                      htmlFor="edit-rc-front"
                      tabIndex={0}
                      onFocus={() => setActivePasteSlot('front')}
                      onPaste={(e) => {
                        const file = Array.from(e.clipboardData?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) {
                          e.preventDefault();
                          handlePastedFile(file, 'front');
                        }
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const file = Array.from(e.dataTransfer?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) handlePastedFile(file, 'front');
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: '140px',
                        borderRadius: '12px',
                        border: '2px dashed #cbd5e1',
                        background: '#f8fafc',
                        cursor: 'pointer',
                        padding: '12px',
                        textAlign: 'center'
                      }}
                    >
                      <ImageIcon size={22} color="#94a3b8" style={{ marginBottom: '4px' }} />
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>Upload or Paste RC</span>
                      <span style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>Browse, drag &amp; drop, or Ctrl+V</span>
                    </label>
                  )}
                </div>

                {/* Back Side */}
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>RC Back Photo (Optional)</span>
                    <button
                      type="button"
                      onClick={() => handlePasteFromClipboard('back')}
                      style={{
                        fontSize: '11px',
                        fontWeight: 600,
                        color: '#475569',
                        background: '#f1f5f9',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        padding: '2px 8px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                      title="Paste image into Back slot (or press Ctrl+V)"
                    >
                      <ClipboardPaste size={12} />
                      Paste
                    </button>
                  </div>
                  <input
                    id="edit-rc-back"
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={e => {
                      const f = e.target.files[0];
                      if (f) {
                        setRcBackFile(f);
                        setRcBackPreview(URL.createObjectURL(f));
                      }
                    }}
                  />
                  {rcBackPreview ? (
                    <label
                      htmlFor="edit-rc-back"
                      tabIndex={0}
                      onFocus={() => setActivePasteSlot('back')}
                      onPaste={(e) => {
                        const file = Array.from(e.clipboardData?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) {
                          e.preventDefault();
                          handlePastedFile(file, 'back');
                        }
                      }}
                      style={{
                        position: 'relative',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: '140px',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        background: '#f8fafc',
                        overflow: 'hidden',
                        cursor: 'pointer'
                      }}
                    >
                      <img src={rcBackPreview} alt="RC Back" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                    </label>
                  ) : (
                    <label
                      htmlFor="edit-rc-back"
                      tabIndex={0}
                      onFocus={() => setActivePasteSlot('back')}
                      onPaste={(e) => {
                        const file = Array.from(e.clipboardData?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) {
                          e.preventDefault();
                          handlePastedFile(file, 'back');
                        }
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const file = Array.from(e.dataTransfer?.files || []).find(f => f.type.startsWith('image/'));
                        if (file) handlePastedFile(file, 'back');
                      }}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        height: '140px',
                        borderRadius: '12px',
                        border: '2px dashed #cbd5e1',
                        background: '#f8fafc',
                        cursor: 'pointer',
                        padding: '12px',
                        textAlign: 'center'
                      }}
                    >
                      <ImageIcon size={22} color="#94a3b8" style={{ marginBottom: '4px' }} />
                      <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>Upload or Paste Back</span>
                      <span style={{ fontSize: '10.5px', color: '#94a3b8', marginTop: '2px' }}>Browse, drag &amp; drop, or Ctrl+V</span>
                    </label>
                  )}
                </div>
              </div>

              {/* Status Notifications */}
              {rcScanError && (
                <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: '12px', fontWeight: 600 }}>
                  {rcScanError}
                </div>
              )}
              {rcScanSuccess && (
                <div style={{ padding: '10px 14px', borderRadius: '8px', background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#047857', fontSize: '12px', fontWeight: 700 }}>
                  {rcScanSuccess}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div style={{
              padding: '14px 20px',
              borderTop: '1px solid #f1f5f9',
              background: '#f8fafc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <button
                type="button"
                onClick={() => setShowRcBox(false)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#64748b',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await handleScanRc();
                  setTimeout(() => setShowRcBox(false), 900);
                }}
                disabled={isScanningRc || (!rcFrontFile && !rcBackFile)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '9px 18px',
                  borderRadius: '10px',
                  background: isScanningRc ? '#94a3b8' : '#ea580c',
                  color: '#ffffff',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: isScanningRc ? 'not-allowed' : 'pointer',
                  opacity: (!rcFrontFile && !rcBackFile) ? 0.6 : 1
                }}
              >
                {isScanningRc ? (
                  <>
                    <Loader2 size={15} className="animate-spin" />
                    <span>Extracting Details via OCR...</span>
                  </>
                ) : (
                  <>
                    <Sparkles size={15} />
                    <span>Extract & Auto-Fill</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Status Alerts */}
      {error && (
        <div style={{ padding: '14px 18px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', display: 'flex', alignItems: 'center', gap: '10px', color: '#dc2626', marginBottom: '20px', fontSize: '13px', fontWeight: 700, boxShadow: '0 2px 4px rgba(220,38,38,0.06)' }}>
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div style={{ padding: '14px 18px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', display: 'flex', alignItems: 'center', gap: '10px', color: '#059669', marginBottom: '20px', fontSize: '13px', fontWeight: 700, boxShadow: '0 2px 4px rgba(5,150,105,0.06)' }}>
          <CheckCircle size={18} />
          <span>{success}</span>
        </div>
      )}

      {/* Main White Card Container */}
      <div style={{
        background: '#ffffff',
        borderRadius: '16px',
        border: '1px solid #e2e8f0',
        padding: '28px 36px',
        boxShadow: '0 4px 6px rgba(0,0,0,0.02)'
      }}>

        {/* ============================================================ */}
        {/* SECTION 1: Vehicle Information                                */}
        {/* ============================================================ */}
        <SectionTitle title="Vehicle Information" />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', columnGap: '32px', rowGap: '16px' }}>
          {/* Row 1 */}
          <InputField
            label="Vehicle ID"
            value={form.metadata.vehicleId ?? form.plate ?? ''}
            onChange={e => updateMeta('vehicleId', e.target.value)}
            disabled={true}
            placeholder="Vehicle ID"
            focused={focusedField === 'vehicleId'}
            onFocus={() => setFocusedField('vehicleId')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Vehicle Name"
            value={form.name}
            onChange={e => updateField('name', e.target.value)}
            placeholder="Vehicle Name"
            focused={focusedField === 'name'}
            onFocus={() => setFocusedField('name')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 2 */}
          <InputField
            label="Vehicle Registration Number"
            value={form.plate}
            onChange={e => { updateField('plate', e.target.value); updateMeta('registrationNo', e.target.value); }}
            placeholder="e.g. MH12AB1234"
            focused={focusedField === 'plate'}
            onFocus={() => setFocusedField('plate')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Vehicle Type"
            value={form.model || form.metadata.vehicleTypeSelect}
            onChange={e => {
              const val = e.target.value;
              updateField('model', val);
              updateMeta('vehicleTypeSelect', val);
              if (val.toLowerCase().includes('dispenser') || val.toLowerCase().includes('bowser')) {
                updateMeta('vehicleCategory', 'dispenser');
                updateMeta('modeOfVehicle', 'Dispenser');
              } else if (val.toLowerCase().includes('generator') || val.toLowerCase().includes('dg')) {
                updateMeta('vehicleCategory', 'generator');
                updateMeta('modeOfVehicle', 'Diesel Generator(DG)');
              } else if (val.toLowerCase().includes('borewell') || val.toLowerCase().includes('jcb') || val.toLowerCase().includes('crane')) {
                updateMeta('vehicleCategory', 'machinery');
                updateMeta('modeOfVehicle', 'Machinery');
              }
            }}
            options={VEHICLE_TYPES}
            focused={focusedField === 'vType'}
            onFocus={() => setFocusedField('vType')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Fuel / Asset Profile"
            value={form.metadata.vehicleCategory || 'moving'}
            onChange={e => {
              const val = e.target.value;
              updateMeta('vehicleCategory', val);
              if (val === 'moving') updateMeta('modeOfVehicle', 'Moving Vehicle');
              else if (val === 'machinery') updateMeta('modeOfVehicle', 'Machinery');
              else if (val === 'dispenser') updateMeta('modeOfVehicle', 'Dispenser');
              else if (val === 'generator') updateMeta('modeOfVehicle', 'Diesel Generator(DG)');
            }}
            options={ASSET_CATEGORIES}
            focused={focusedField === 'vCat'}
            onFocus={() => setFocusedField('vCat')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 3 */}
          <SelectField
            label="Device Type"
            value={(form.deviceVersion || form.metadata.deviceModel) === 'GPS Tracker' ? '' : (form.deviceVersion || form.metadata.deviceModel)}
            onChange={e => {
              const newModel = e.target.value;
              const newPort = getDevicePort(newModel);
              setForm(prev => ({
                ...prev,
                deviceVersion: newModel,
                metadata: {
                  ...prev.metadata,
                  deviceModel: newModel,
                  portNo: newPort,
                  ipAddress: (!prev.metadata.ipAddress || prev.metadata.ipAddress.includes('fueltracks.in')) ? getDefaultServerIp() : prev.metadata.ipAddress
                }
              }));
            }}
            options={
              (form.deviceVersion || form.metadata.deviceModel) &&
              (form.deviceVersion || form.metadata.deviceModel) !== 'GPS Tracker' &&
              !DEVICE_MODELS.some(opt => opt.value === (form.deviceVersion || form.metadata.deviceModel))
                ? [{ value: (form.deviceVersion || form.metadata.deviceModel), label: (form.deviceVersion || form.metadata.deviceModel) }, ...DEVICE_MODELS]
                : DEVICE_MODELS
            }
            focused={focusedField === 'dModel'}
            onFocus={() => setFocusedField('dModel')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Vehicle Model"
            value={form.metadata.vehicleModel}
            onChange={e => updateMeta('vehicleModel', e.target.value)}
            options={
              form.metadata.vehicleModel && !VEHICLE_MODELS.includes(form.metadata.vehicleModel)
                ? [form.metadata.vehicleModel, ...VEHICLE_MODELS]
                : VEHICLE_MODELS
            }
            placeholder="-- Select Vehicle Model --"
            focused={focusedField === 'vModel'}
            onFocus={() => setFocusedField('vModel')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 4 */}
          <InputField
            label="Device Id / IMEI No"
            value={form.imei}
            disabled={true}
            placeholder="IMEI Number"
          />
          <InputField
            label="GPS Sim ICCID"
            value={form.metadata.iccid}
            onChange={e => updateMeta('iccid', e.target.value)}
            placeholder="ICCID"
            focused={focusedField === 'iccid'}
            onFocus={() => setFocusedField('iccid')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 5: GPS SIM 1 and GPS SIM 2 directly together */}
          <InputField
            label="GPS Sim Number 1"
            value={form.gpsSimNo}
            onChange={e => { updateField('gpsSimNo', e.target.value); updateMeta('sim1', e.target.value); }}
            placeholder="Sim Number"
            focused={focusedField === 'sim1'}
            onFocus={() => setFocusedField('sim1')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="GPS Sim Number 2"
            value={form.metadata.sim2 || ''}
            onChange={e => { updateMeta('sim2', e.target.value); updateMeta('gpsSimNo2', e.target.value); }}
            placeholder="Second SIM number"
            focused={focusedField === 'sim2'}
            onFocus={() => setFocusedField('sim2')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Telecom Operator Name"
            value={form.metadata.telecomOperator}
            onChange={e => updateMeta('telecomOperator', e.target.value)}
            options={TELECOM_OPERATORS}
            focused={focusedField === 'operator'}
            onFocus={() => setFocusedField('operator')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 6 */}
          <InputField
            label="Installation Date"
            type="date"
            value={form.metadata.installationDate}
            onChange={e => {
              const newDate = e.target.value;
              const newExpiry = calculateLicenceExpiryDate(newDate);
              setForm(prev => ({
                ...prev,
                licenceIssuedDate: newDate,
                licenceExpireDate: newExpiry,
                metadata: {
                  ...prev.metadata,
                  installationDate: newDate,
                  installedDate: newDate,
                  licenceIssuedDate: newDate,
                  licenceExpireDate: newExpiry
                }
              }));
            }}
            focused={focusedField === 'instDate'}
            onFocus={() => setFocusedField('instDate')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Organization Name"
            value={form.orgId}
            onChange={e => updateField('orgId', e.target.value)}
            options={orgs.map(o => ({ value: o.id, label: o.name }))}
            placeholder="DEFAULT"
            focused={focusedField === 'orgId'}
            onFocus={() => setFocusedField('orgId')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 7 */}
          <InputField
            label="Onboard Date"
            type="date"
            value={form.metadata.onboardDate}
            onChange={e => updateMeta('onboardDate', e.target.value)}
            focused={focusedField === 'onboardDate'}
            onFocus={() => setFocusedField('onboardDate')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Licence Expiration Date"
            type="date"
            value={form.licenceExpireDate}
            onChange={e => { updateField('licenceExpireDate', e.target.value); updateMeta('licenceExpireDate', e.target.value); }}
            focused={focusedField === 'licExp'}
            onFocus={() => setFocusedField('licExp')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 8 */}
          <InputField
            label="Licence Issued Date"
            type="date"
            value={form.licenceIssuedDate}
            onChange={e => {
              const newIssued = e.target.value;
              const newExpiry = calculateLicenceExpiryDate(newIssued);
              setForm(prev => ({
                ...prev,
                licenceIssuedDate: newIssued,
                licenceExpireDate: newExpiry,
                metadata: {
                  ...prev.metadata,
                  installationDate: newIssued,
                  installedDate: newIssued,
                  licenceIssuedDate: newIssued,
                  licenceExpireDate: newExpiry
                }
              }));
            }}
            focused={focusedField === 'licIss'}
            onFocus={() => setFocusedField('licIss')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label={isSuperAdmin ? 'Licence Type' : 'Licence Type (Super Admin Only)'}
            value={form.metadata.licenceType || (getVehicleLicenseTier(form) !== 'Other' ? getVehicleLicenseTier(form) : '')}
            disabled={!isSuperAdmin}
            options={[
              { value: 'Standard', label: 'Standard (BC)' },
              { value: 'Standard Pro', label: 'Standard Pro / Starter (ST)' },
              { value: 'Advanced', label: 'Advanced (AD)' },
              { value: 'Premium', label: 'Premium (EN)' },
            ]}
            placeholder="-- Select Licence Type --"
            onChange={e => {
              if (!isSuperAdmin) return;
              const val = e?.target?.value ?? e;
              if (!val || typeof val !== 'string') return;
              const nextPrefix = LICENSE_TIER_PREFIXES[val] || 'ST';
              setForm(prev => {
                const curId = String(prev.metadata.licenceId || '').trim();
                let nextId = curId;
                const match = curId.match(/^(BC|ST|AD|EN|PR)(.+)$/i);
                if (match && match[2]) {
                  nextId = `${nextPrefix}${match[2].toUpperCase()}`;
                } else if (curId && !/^(BC|ST|AD|EN|PR)$/i.test(curId)) {
                  nextId = `${nextPrefix}${curId.toUpperCase()}`;
                } else {
                  nextId = `${nextPrefix}${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
                }
                return {
                  ...prev,
                  metadata: {
                    ...prev.metadata,
                    licenceType: val,
                    licenceId: nextId,
                    licenceNo: nextId,
                  }
                };
              });
            }}
          />
          <InputField
            label="Licence"
            value={form.metadata.licenceId}
            disabled={!isSuperAdmin}
            onChange={e => {
              if (!isSuperAdmin) return;
              updateMeta('licenceId', e.target.value);
            }}
            placeholder="Licence ID"
            focused={focusedField === 'lic'}
            onFocus={() => setFocusedField('lic')}
            onBlur={() => setFocusedField(null)}
          />
        </div>

        {/* ============================================================ */}
        {/* SECTION 2: Fuel Sensor Details                               */}
        {/* ============================================================ */}
        <SectionTitle title="Fuel Sensor Details" />
        {(() => {
          const tier = getVehicleLicenseTier(form);
          const sensorEnabled = tier === 'Advanced' || tier === 'Premium';
          if (sensorEnabled) return null;
          return (
            <div style={{
              marginBottom: '12px',
              padding: '10px 14px',
              borderRadius: '8px',
              background: '#FFFBEB',
              border: '1px solid #FDE68A',
              color: '#92400E',
              fontSize: '12px',
              fontWeight: 600,
            }}>
              Physical fuel sensor is not included in the {tier} license tier. Upgrade to Advanced or Premium to configure fuel sensor settings.
            </div>
          );
        })()}

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          columnGap: '32px',
          rowGap: '16px',
          ...((() => {
            const tier = getVehicleLicenseTier(form);
            return tier === 'Advanced' || tier === 'Premium'
              ? {}
              : { opacity: 0.5, pointerEvents: 'none', userSelect: 'none' };
          })()),
        }}>
          {/* Row 1 */}
          <SelectField
            label="Fuel Mode"
            value={form.metadata.fuelMode}
            onChange={e => updateMeta('fuelMode', e.target.value)}
            options={['Auto Calibrate', 'Manual', 'Direct Fuel', 'None']}
            focused={focusedField === 'fuelMode'}
            onFocus={() => setFocusedField('fuelMode')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Sensor Count"
            type="number"
            value={form.metadata.sensorCount}
            onChange={e => updateMeta('sensorCount', e.target.value)}
            placeholder="1"
            focused={focusedField === 'sensorCount'}
            onFocus={() => setFocusedField('sensorCount')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 2 */}
          <InputField
            label="Number of Tank"
            type="number"
            value={form.metadata.numberOfTank}
            onChange={e => updateMeta('numberOfTank', e.target.value)}
            placeholder="1"
            focused={focusedField === 'numTank'}
            onFocus={() => setFocusedField('numTank')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Fuel Type"
            value={form.metadata.fuelType}
            onChange={e => updateMeta('fuelType', e.target.value)}
            options={['LLS Fuel 1(Serial)', 'LLS Fuel 2', 'LLS Fuel 3', 'Jointech', 'Technoton', 'BSTPL', 'BLE Fuel Level 1', 'BLE Fuel Level 2', 'Analog', 'Analog 2', 'CAN-Bus / OBD-II', 'Digital', 'Frequency', 'None', 'Diesel', 'Petrol', 'CNG']}
            focused={focusedField === 'fType'}
            onFocus={() => setFocusedField('fType')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 3 */}
          <SelectField
            label="Mode of Vehicle"
            value={form.metadata.modeOfVehicle || 'None'}
            onChange={e => {
              const val = e.target.value;
              updateMeta('modeOfVehicle', val);
              if (val === 'Moving Vehicle' || val === 'Moving') {
                updateMeta('vehicleCategory', 'moving');
              } else if (val === 'Machinery') {
                updateMeta('vehicleCategory', 'machinery');
              } else if (val === 'Dispenser') {
                updateMeta('vehicleCategory', 'dispenser');
              } else if (val === 'Diesel Generator(DG)' || val === 'Stationary') {
                updateMeta('vehicleCategory', 'generator');
              }
            }}
            options={MODE_OF_VEHICLE_OPTIONS}
            focused={focusedField === 'modeVeh'}
            onFocus={() => setFocusedField('modeVeh')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Tank Size"
            type="number"
            value={form.metadata.tankSize}
            onChange={e => updateMeta('tankSize', e.target.value)}
            placeholder="0"
            focused={focusedField === 'tankSize'}
            onFocus={() => setFocusedField('tankSize')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 4: Speed on Left, Toggles on Right */}
          <SelectField
            label="Speed"
            value={form.metadata.speedSource}
            onChange={e => updateMeta('speedSource', e.target.value)}
            options={['GPS Speed', 'CAN Speed', 'Sensor Speed', 'Pulse Speed']}
            placeholder="-- Select --"
            focused={focusedField === 'speed'}
            onFocus={() => setFocusedField('speed')}
            onBlur={() => setFocusedField(null)}
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: '32px', paddingTop: '2px' }}>
            <PillToggle
              label="Fluctuations"
              active={form.metadata.fluctuations}
              onChange={val => updateMeta('fluctuations', val)}
              tooltip="Enable fuel level fluctuations filtering"
            />
            <PillToggle
              label="Fuel Battery Volt"
              active={form.metadata.fuelBatteryVolt}
              onChange={val => updateMeta('fuelBatteryVolt', val)}
              tooltip="Enable fuel sensor battery voltage readings"
            />
          </div>
        </div>

        {/* ============================================================ */}
        {/* SECTION 3: Configuration Details                             */}
        {/* ============================================================ */}
        <SectionTitle title="Configuration Details" />

        {/* Top Toggles Row */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '28px', marginBottom: '20px', alignItems: 'center' }}>
          <PillToggle
            label="Device Odo"
            active={form.metadata.deviceOdo}
            onChange={val => updateMeta('deviceOdo', val)}
            tooltip="Use device odometer packets"
          />
          <PillToggle
            label="Odo Manipulation"
            active={form.metadata.odoManipulation}
            onChange={val => updateMeta('odoManipulation', val)}
            tooltip="Enable odometer manipulation / adjustment"
          />
          <PillToggle
            label="Asset Tracker ..."
            active={form.metadata.assetTrack}
            onChange={val => updateMeta('assetTrack', val)}
            tooltip="Enable portable asset tracking mode"
          />
          <PillToggle
            label="Safety Parking ..."
            active={form.metadata.safetyPark}
            onChange={val => updateMeta('safetyPark', val)}
            tooltip="Activate safety parking alerts"
          />
          <PillToggle
            label="Rig Mode"
            active={form.metadata.rigMode}
            onChange={val => updateMeta('rigMode', val)}
            tooltip="Enable drilling rig / machinery mode"
          />
          <PillToggle
            label="AC"
            active={form.metadata.acToggle}
            onChange={val => updateMeta('acToggle', val)}
            tooltip="Monitor air conditioner on/off state"
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', columnGap: '32px', rowGap: '16px' }}>
          {/* Row 1 */}
          <SelectField
            label="Secondary Engine (AC)"
            value={form.metadata.secondaryEngine}
            onChange={e => updateMeta('secondaryEngine', e.target.value)}
            options={['Digital Input 2', 'Digital Input 1', 'Analog Input', 'Disabled']}
            focused={focusedField === 'secEngine'}
            onFocus={() => setFocusedField('secEngine')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Engine ON"
            value={form.metadata.engineOnStatus}
            onChange={e => updateMeta('engineOnStatus', e.target.value)}
            options={['Ignition', 'Voltage', 'Voltage+Ignition', 'Digital Input 1', 'Digital Input 2']}
            focused={focusedField === 'engineOn'}
            onFocus={() => setFocusedField('engineOn')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 2 */}
          <InputField
            label="Vehicle Battery Voltage"
            value={form.metadata.vehicleVoltage}
            onChange={e => updateMeta('vehicleVoltage', e.target.value)}
            placeholder="Vehicle Battery Voltage"
            focused={focusedField === 'vVolt'}
            onFocus={() => setFocusedField('vVolt')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Odometer Reading"
            type="number"
            value={form.metadata.odometerReading}
            onChange={e => {
              isOdoEditedRef.current = true;
              updateMeta('odometerReading', e.target.value);
            }}
            placeholder="0"
            focused={focusedField === 'odoRead'}
            onFocus={() => setFocusedField('odoRead')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 3 */}
          <InputField
            label="OverSpeed Limit"
            type="number"
            value={form.metadata.overSpeedLimit}
            onChange={e => updateMeta('overSpeedLimit', e.target.value)}
            placeholder="60"
            focused={focusedField === 'osLimit'}
            onFocus={() => setFocusedField('osLimit')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Expected Mileage"
            type="number"
            value={form.metadata.expectedMileage}
            onChange={e => updateMeta('expectedMileage', e.target.value)}
            placeholder="0"
            focused={focusedField === 'expMileage'}
            onFocus={() => setFocusedField('expMileage')}
            onBlur={() => setFocusedField(null)}
          />

          <InputField
            label="Idle Duration Alert (mins)"
            type="number"
            value={form.metadata.idleDurationAlert || ''}
            onChange={e => updateMeta('idleDurationAlert', e.target.value)}
            placeholder="60 mins"
            focused={focusedField === 'idleDurAlert'}
            onFocus={() => setFocusedField('idleDurAlert')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Parking Duration Alert (mins)"
            type="number"
            value={form.metadata.parkingDurationAlert || ''}
            onChange={e => updateMeta('parkingDurationAlert', e.target.value)}
            placeholder="60 mins"
            focused={focusedField === 'parkDurAlert'}
            onFocus={() => setFocusedField('parkDurAlert')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 4 */}
          <SelectField
            label="Enable Debugs"
            value={form.metadata.enableDebugs}
            onChange={e => updateMeta('enableDebugs', e.target.value)}
            options={['Disable', 'Enable']}
            focused={focusedField === 'dbg'}
            onFocus={() => setFocusedField('dbg')}
            onBlur={() => setFocusedField(null)}
          />
          <SelectField
            label="Country Timezone"
            value={form.metadata.countryTimezone}
            onChange={e => updateMeta('countryTimezone', e.target.value)}
            options={['India Standard Time (IST)', 'UTC (+00:00)', 'Asia/Kolkata', 'Asia/Dubai', 'US/Eastern']}
            placeholder="-- Select Timezone --"
            focused={focusedField === 'cTz'}
            onFocus={() => setFocusedField('cTz')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 5 */}
          <SelectField
            label="Timezone"
            value={form.timezone}
            onChange={e => updateField('timezone', e.target.value)}
            options={['TIMEZONE', 'IST', 'UTC', 'Asia/Kolkata']}
            placeholder="TIMEZONE"
            focused={focusedField === 'tz'}
            onFocus={() => setFocusedField('tz')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="IP Address"
            value={form.metadata.ipAddress}
            disabled={true}
            placeholder="Auto-fetched IP Address"
          />

          {/* Row 6 */}
          <InputField
            label="Communicating Port No"
            value={form.metadata.portNo}
            disabled={true}
            placeholder="Auto-fetched Port No"
          />
          <InputField
            label="Low Battery Percentage"
            type="number"
            value={form.metadata.lowBattery}
            onChange={e => updateMeta('lowBattery', e.target.value)}
            placeholder="20"
            focused={focusedField === 'lowBat'}
            onFocus={() => setFocusedField('lowBat')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 7 */}
          <SelectField
            label="External Device"
            value={form.metadata.externalDevice}
            onChange={e => updateMeta('externalDevice', e.target.value)}
            options={['NO', 'YES']}
            placeholder="NO"
            focused={focusedField === 'extDev'}
            onFocus={() => setFocusedField('extDev')}
            onBlur={() => setFocusedField(null)}
          />
          <div />
        </div>

        {/* ============================================================ */}
        {/* SECTION 4: Driver Details                                    */}
        {/* ============================================================ */}
        <SectionTitle title="Driver Details" />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', columnGap: '32px', rowGap: '16px' }}>
          <InputField
            label="Driver Name"
            value={form.metadata.driverName}
            onChange={e => { updateMeta('driverName', e.target.value); updateField('driverName', e.target.value); }}
            placeholder="Driver Name"
            focused={focusedField === 'dName'}
            onFocus={() => setFocusedField('dName')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Driver Mobile No"
            value={form.metadata.driverPhone}
            onChange={e => { updateMeta('driverPhone', e.target.value); updateField('driverPhone', e.target.value); }}
            placeholder="Driver Mobile No"
            focused={focusedField === 'dPhone'}
            onFocus={() => setFocusedField('dPhone')}
            onBlur={() => setFocusedField(null)}
          />
        </div>

        {/* ============================================================ */}
        {/* SECTION 5: Other Details                                     */}
        {/* ============================================================ */}
        <SectionTitle title="Other Details" />

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', columnGap: '32px', rowGap: '16px' }}>
          {/* Row 1 */}
          <InputField
            label="Made In"
            value={form.metadata.madeIn}
            onChange={e => updateMeta('madeIn', e.target.value)}
            placeholder="India"
            focused={focusedField === 'madeIn'}
            onFocus={() => setFocusedField('madeIn')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Manufacturing date"
            type="date"
            value={form.metadata.mfgDate}
            onChange={e => updateMeta('mfgDate', e.target.value)}
            focused={focusedField === 'mfgDate'}
            onFocus={() => setFocusedField('mfgDate')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 2 */}
          <InputField
            label="Chassis Number"
            value={form.metadata.chassisNo}
            onChange={e => updateMeta('chassisNo', e.target.value)}
            placeholder="Chassis Number"
            focused={focusedField === 'chassis'}
            onFocus={() => setFocusedField('chassis')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Engine Number"
            value={form.metadata.engineNo}
            onChange={e => updateMeta('engineNo', e.target.value)}
            placeholder="Engine Number"
            focused={focusedField === 'engine'}
            onFocus={() => setFocusedField('engine')}
            onBlur={() => setFocusedField(null)}
          />
          <InputField
            label="Alternate Vehicle Name"
            value={form.metadata.alternateVehicleName}
            onChange={e => updateMeta('alternateVehicleName', e.target.value)}
            placeholder="Alternate Vehicle Name"
            focused={focusedField === 'altName'}
            onFocus={() => setFocusedField('altName')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 3 */}
          <InputField
            label="Description / Remarks"
            value={form.metadata.description}
            onChange={e => updateMeta('description', e.target.value)}
            placeholder="Description / Remarks"
            focused={focusedField === 'desc'}
            onFocus={() => setFocusedField('desc')}
            onBlur={() => setFocusedField(null)}
          />
          <ComboboxInput
            label="Service Engineer"
            labelStyle={labelStyle}
            value={form.metadata.serviceEngineer || ''}
            onChange={val => updateMeta('serviceEngineer', val)}
            options={users.map(u => ({
              value: u.name || u.email,
              label: u.name || u.email,
              sublabel: u.name && u.email ? u.email : undefined
            }))}
            placeholder="-- Select or type Engineer --"
            focused={focusedField === 'eng'}
            onFocus={() => setFocusedField('eng')}
            onBlur={() => setFocusedField(null)}
            inputStyle={{
              padding: '10px 14px',
              borderRadius: '10px',
              fontSize: '13px',
              fontWeight: 600,
              height: '42px',
              borderColor: focusedField === 'eng' ? '#f97316' : '#cbd5e1'
            }}
          />

          {/* Row 4 */}
          <ComboboxInput
            label="Salesman"
            labelStyle={labelStyle}
            value={form.metadata.salesman || ''}
            onChange={val => updateMeta('salesman', val)}
            options={users.map(u => ({
              value: u.name || u.email,
              label: u.name || u.email,
              sublabel: u.name && u.email ? u.email : undefined
            }))}
            placeholder="-- Select or type Salesman --"
            focused={focusedField === 'sales'}
            onFocus={() => setFocusedField('sales')}
            onBlur={() => setFocusedField(null)}
            inputStyle={{
              padding: '10px 14px',
              borderRadius: '10px',
              fontSize: '13px',
              fontWeight: 600,
              height: '42px',
              borderColor: focusedField === 'sales' ? '#f97316' : '#cbd5e1'
            }}
          />
          <InputField
            label="Support Person"
            value={form.metadata.supportPerson}
            onChange={e => updateMeta('supportPerson', e.target.value)}
            placeholder="Support Person"
            focused={focusedField === 'supp'}
            onFocus={() => setFocusedField('supp')}
            onBlur={() => setFocusedField(null)}
          />

          {/* Row 5 */}
          <InputField
            label="Ticket Id"
            value={form.metadata.ticketId}
            onChange={e => updateMeta('ticketId', e.target.value)}
            placeholder="Ticket Id"
            focused={focusedField === 'ticketId'}
            onFocus={() => setFocusedField('ticketId')}
            onBlur={() => setFocusedField(null)}
          />
          <div style={(() => {
            const tier = getVehicleLicenseTier(form);
            return tier === 'Advanced' || tier === 'Premium'
              ? {}
              : { opacity: 0.5, pointerEvents: 'none', userSelect: 'none' };
          })()}>
            <InputField
              label="Sensor No"
              value={form.metadata.sensorNo}
              onChange={e => updateMeta('sensorNo', e.target.value)}
              placeholder="Sensor No"
              focused={focusedField === 'sensorNo'}
              onFocus={() => setFocusedField('sensorNo')}
              onBlur={() => setFocusedField(null)}
            />
          </div>
        </div>

        {/* ============================================================ */}
        {/* Bottom Action Buttons (FuelTracks Brand Colors)              */}
        {/* ============================================================ */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: '14px', marginTop: '40px', paddingTop: '20px', borderTop: '1px solid #f1f5f9' }}>
          {/* Back Button */}
          <button
            type="button"
            onClick={handleGoBack}
            style={{
              padding: '10px 24px',
              borderRadius: '10px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              color: '#334155',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              transition: 'all 0.15s ease',
              boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
            }}
            onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; e.currentTarget.style.color = '#0f172a'; }}
            onMouseLeave={e => { e.currentTarget.style.background = '#ffffff'; e.currentTarget.style.color = '#334155'; }}
          >
            <ArrowLeft size={15} />
            <span>Back</span>
          </button>

          {/* Update Button (FuelTracks Primary Orange) */}
          <button
            type="button"
            onClick={handleSave}
            disabled={submitting}
            style={{
              padding: '10px 32px',
              borderRadius: '10px',
              background: '#f97316',
              border: 'none',
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 800,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              cursor: submitting ? 'not-allowed' : 'pointer',
              transition: 'all 0.15s ease',
              boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)',
              opacity: submitting ? 0.75 : 1
            }}
            onMouseEnter={e => { if (!submitting) e.currentTarget.style.background = '#ea580c'; }}
            onMouseLeave={e => { if (!submitting) e.currentTarget.style.background = '#f97316'; }}
          >
            {submitting ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
            <span>{submitting ? (isEditing ? 'Updating...' : 'Saving...') : (isEditing ? 'Update' : 'Save')}</span>
          </button>

          {/* Fuel Calibration Button (FuelTracks Dark Navy) */}
          {(() => {
            const tier = getVehicleLicenseTier(form);
            const sensorEnabled = tier === 'Advanced' || tier === 'Premium';
            return (
              <button
                type="button"
                disabled={!sensorEnabled}
                title={sensorEnabled ? 'Configure Fuel Calibration' : `Fuel Calibration is only available on Advanced & Premium licenses (${tier})`}
                onClick={() => {
                  if (!sensorEnabled) return;
                  if (id) {
                    navigate(`/admin/vehicles/calibrate/${id}`);
                  } else {
                    alert('Please register the vehicle first before configuring fuel calibration.');
                  }
                }}
                style={{
                  padding: '10px 24px',
                  borderRadius: '10px',
                  background: sensorEnabled ? '#1e1b4b' : '#94a3b8',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '13px',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: sensorEnabled ? 'pointer' : 'not-allowed',
                  transition: 'all 0.15s ease',
                  boxShadow: sensorEnabled ? '0 4px 12px rgba(30, 27, 75, 0.2)' : 'none',
                  opacity: sensorEnabled ? 1 : 0.65,
                }}
                onMouseEnter={e => { if (sensorEnabled) e.currentTarget.style.background = '#0f172a'; }}
                onMouseLeave={e => { if (sensorEnabled) e.currentTarget.style.background = '#1e1b4b'; }}
              >
                <Fuel size={15} color={sensorEnabled ? '#f97316' : '#e2e8f0'} />
                <span>Fuel Calibration</span>
              </button>
            );
          })()}
        </div>

      </div>

      {/* Success Modal Popup */}
      {showSuccessModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: '20px',
            padding: '36px 32px',
            maxWidth: '420px',
            width: '90%',
            textAlign: 'center',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center'
          }}>
            <div style={{
              width: '68px',
              height: '68px',
              borderRadius: '50%',
              background: '#ecfdf5',
              border: '4px solid #d1fae5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '18px',
              color: '#059669'
            }}>
              <CheckCircle2 size={36} strokeWidth={2.5} />
            </div>

            <h3 style={{
              fontSize: '20px',
              fontWeight: 800,
              color: '#0f172a',
              margin: '0 0 8px 0'
            }}>
              {isEditing ? 'Vehicle Updated Successfully!' : 'Vehicle Registered Successfully!'}
            </h3>

            <p style={{
              fontSize: '13.5px',
              color: '#64748b',
              lineHeight: 1.5,
              margin: '0 0 24px 0'
            }}>
              {isEditing
                ? 'All vehicle details have been saved successfully. Closing and returning to the vehicles list...'
                : 'Vehicle registration completed. Closing and returning to the vehicles list...'}
            </p>

            <button
              type="button"
              onClick={handleGoBack}
              style={{
                width: '100%',
                padding: '12px 24px',
                background: '#f97316',
                color: '#ffffff',
                border: 'none',
                borderRadius: '10px',
                fontSize: '14px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)',
                transition: 'background 0.15s ease'
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#ea580c'; }}
              onMouseLeave={e => { e.currentTarget.style.background = '#f97316'; }}
            >
              OK
            </button>
          </div>
        </div>
      )}

      {/* Error Modal Popup */}
      {showErrorModal && error && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999
        }}>
          <div style={{
            background: '#ffffff',
            borderRadius: '20px',
            padding: '36px 32px',
            maxWidth: '420px',
            width: '90%',
            textAlign: 'center',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center'
          }}>
            <div style={{
              width: '68px',
              height: '68px',
              borderRadius: '50%',
              background: '#fef2f2',
              border: '4px solid #fee2e2',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: '18px',
              color: '#dc2626'
            }}>
              <AlertTriangle size={36} strokeWidth={2.5} />
            </div>

            <h3 style={{
              fontSize: '20px',
              fontWeight: 800,
              color: '#0f172a',
              margin: '0 0 8px 0'
            }}>
              Update Failed
            </h3>

            <p style={{
              fontSize: '13.5px',
              color: '#64748b',
              lineHeight: 1.5,
              margin: '0 0 24px 0'
            }}>
              {error}
            </p>

            <button
              type="button"
              onClick={() => setShowErrorModal(false)}
              style={{
                width: '100%',
                padding: '12px 24px',
                background: '#dc2626',
                color: '#ffffff',
                border: 'none',
                borderRadius: '10px',
                fontSize: '14px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(220, 38, 38, 0.3)',
                transition: 'background 0.15s ease'
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#b91c1c'; }}
              onMouseLeave={e => { e.currentTarget.style.background = '#dc2626'; }}
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default EditVehiclePage;
